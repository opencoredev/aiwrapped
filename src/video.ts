import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The cards the video plays, in order: the punchiest beat of each chapter. */
export const VIDEO_BEATS = ["cover", "receipts", "punched", "prompts", "peak-hour", "models", "vibes", "class", "roast", "spec-sheet"] as const;

export interface VideoFrame { file: string; png: Uint8Array }

export type VideoResult =
  | { kind: "made"; mp4: Buffer; seconds: number; beats: number }
  | { kind: "skipped"; reason: "no-ffmpeg" | "failed"; detail: string };

const SIZE = { w: 1080, h: 1920 } as const;
const FPS = 30;
/** Crossfade between beats, seconds. Short enough to read as a cut with the edge taken off. */
const XFADE = 0.2;
const TARGET = 18;
const FIRST = 2.2;
const LAST = 3;
/** The longest a middle beat holds; about two seconds is enough to read one card's point. */
const MAX_BEAT = 2.1;
const MAX_HOLD = 4.5;
const BG = "0x0A0A0B";

const slugOf = (file: string): string => file.replace(/^\d\d-/, "").replace(/\.png$/, "");

/** The beat cards in VIDEO_BEATS order, or the first story cards when too few of them exist. */
export function pickBeats<T extends { file: string }>(frames: readonly T[]): T[] {
  const picked = VIDEO_BEATS.map((b) => frames.find((f) => slugOf(f.file) === b)).filter((f): f is T => f !== undefined);
  return picked.length >= 4 ? picked : frames.filter((f) => !f.file.startsWith("00-")).slice(0, VIDEO_BEATS.length);
}

/** Seconds each beat stays on screen, crossfades included, so the whole cut lands near 18s. */
export function beatDurations(n: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [3];
  if (n === 2) return [FIRST, LAST];
  const budget = TARGET + (n - 1) * XFADE;
  const mid = Math.min(MAX_BEAT, (budget - FIRST - LAST) / (n - 2));
  // With few cards the middle beats stay snappy and the end card holds longer instead, up to a point.
  const last = Math.min(MAX_HOLD, Math.max(LAST, budget - FIRST - mid * (n - 2)));
  return Array.from({ length: n }, (_, i) => (i === 0 ? FIRST : i === n - 1 ? last : mid));
}

type Ran = { ok: true; stdout: string } | { ok: false; missing: boolean; message: string };

function run(bin: string, args: readonly string[], timeout: number): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve({ ok: true, stdout });
      const code = (err as NodeJS.ErrnoException).code;
      resolve({ ok: false, missing: code === "ENOENT" || code === "EACCES", message: (stderr || err.message).trim().split("\n").slice(-3).join(" ") });
    });
  });
}

export async function hasFfmpeg(bin = "ffmpeg"): Promise<boolean> {
  return (await run(bin, ["-version"], 10_000)).ok;
}

/** The ffmpeg arguments for one cut: each PNG held for its beat, letterboxed onto the dark card color, crossfaded. */
export function ffmpegArgs(paths: readonly string[], durations: readonly number[], out: string): string[] {
  const inputs = paths.flatMap((p, i) => ["-loop", "1", "-framerate", String(FPS), "-t", (durations[i] ?? 2).toFixed(3), "-i", p]);
  const prep = paths
    .map((_, i) => `[${i}:v]scale=${SIZE.w}:${SIZE.h}:force_original_aspect_ratio=decrease,pad=${SIZE.w}:${SIZE.h}:(ow-iw)/2:(oh-ih)/2:color=${BG},setsar=1,fps=${FPS},format=yuv420p[v${i}]`)
    .join(";");
  let chain = "";
  let prev = "v0";
  let offset = 0;
  for (let i = 1; i < paths.length; i++) {
    offset += (durations[i - 1] ?? 0) - XFADE;
    const next = i === paths.length - 1 ? "out" : "x" + i;
    chain += `;[${prev}][v${i}]xfade=transition=fade:duration=${XFADE}:offset=${offset.toFixed(3)}[${next}]`;
    prev = next;
  }
  const final = paths.length === 1 ? "v0" : "out";
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    ...inputs,
    "-filter_complex", prep + chain,
    "-map", `[${final}]`,
    "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-movflags", "+faststart", "-map_metadata", "-1",
    "-f", "mp4", out,
  ];
}

/** Total length of the cut in seconds. */
export const cutLength = (durations: readonly number[]): number => durations.reduce((a, b) => a + b, 0) - XFADE * Math.max(0, durations.length - 1);

/**
 * Cuts the rendered cards into a vertical 1080x1920 H.264 video. Never throws: a missing ffmpeg or a
 * failed encode comes back as `skipped`, so the cards still ship without it.
 */
export async function makeVideo(frames: readonly VideoFrame[], o: { bin?: string } = {}): Promise<VideoResult> {
  const bin = o.bin ?? "ffmpeg";
  if (!(await hasFfmpeg(bin))) return { kind: "skipped", reason: "no-ffmpeg", detail: "ffmpeg isn't on PATH" };
  const beats = pickBeats(frames);
  if (beats.length === 0) return { kind: "skipped", reason: "failed", detail: "no cards to cut" };
  const durations = beatDurations(beats.length);
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "aiwrapped-video-"));
    const paths = await Promise.all(
      beats.map(async (b, i) => {
        const p = join(dir!, String(i).padStart(2, "0") + ".png");
        await writeFile(p, b.png);
        return p;
      }),
    );
    const out = join(dir, "wrapped.mp4");
    const r = await run(bin, ffmpegArgs(paths, durations, out), 300_000);
    if (!r.ok) return { kind: "skipped", reason: r.missing ? "no-ffmpeg" : "failed", detail: r.message };
    const mp4 = await readFile(out);
    if (mp4.length === 0) return { kind: "skipped", reason: "failed", detail: "ffmpeg wrote an empty file" };
    return { kind: "made", mp4, seconds: cutLength(durations), beats: beats.length };
  } catch (e) {
    return { kind: "skipped", reason: "failed", detail: e instanceof Error ? e.message : String(e) };
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
