import { execFile } from "node:child_process";
import { closeSync, openSync, rmSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildCards, roastSquare, totalCard } from "./cards/cards.js";
import { Clock } from "./clock.js";
import { viewer } from "./html.js";
import { toPng } from "./render.js";
import { shareText } from "./share.js";
import type { Wrapped } from "./stats.js";
import { makeVideo, type VideoResult } from "./video.js";

export const tty = process.stderr.isTTY;
export const orange = (s: string) => (tty ? "\x1b[38;2;255;77;23m" + s + "\x1b[0m" : s);
export const dim = (s: string) => (tty ? "\x1b[2m" + s + "\x1b[0m" : s);
export const log = (s = "") => process.stderr.write(s + "\n");

function openPath(p: string): void {
  const [cmd, args] = process.platform === "darwin" ? ["open", [p]] : process.platform === "win32" ? ["explorer.exe", [p]] : ["xdg-open", [p]];
  execFile(cmd, args, (err) => {
    if (err && process.platform !== "win32") log(dim("couldn't open it automatically: " + err.message));
  });
}

export const MANIFEST = ".aiwrapped-files.json";
export const FORMAT = "aiwrapped/1";

export const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

const MANIFEST_FORMAT = "aiwrapped-files/1";
const OWNED_NAME = /^(\d\d-[\w-]+\.png|share\.txt|wrapped\.json|index\.html|wrapped\.mp4)$/;
const digest = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

async function regularFile(path: string): Promise<Buffer | null | "foreign"> {
  let st;
  try {
    st = await lstat(path);
  } catch (e) {
    if (isObj(e) && e.code === "ENOENT") return null;
    return "foreign";
  }
  if (st.isSymbolicLink() || !st.isFile()) return "foreign";
  return readFile(path).catch(() => "foreign" as const);
}

type Owned = Map<string, string[]>;

const refuse = (out: string, what: string) => new Error(out + " already has " + what + ". pick an empty folder with --out.");

async function readManifest(out: string): Promise<Owned> {
  const raw = await regularFile(join(out, MANIFEST));
  const owned: Owned = new Map();
  if (raw === null) return owned;
  if (raw === "foreign") throw refuse(out, "a " + MANIFEST + " aiwrapped can't read");
  let v: unknown;
  try {
    v = JSON.parse(raw.toString("utf8"));
  } catch {
    throw refuse(out, "a " + MANIFEST + " aiwrapped can't read");
  }
  if (!isObj(v) || v.format !== MANIFEST_FORMAT || !isObj(v.files)) throw refuse(out, "a " + MANIFEST + " from another version of aiwrapped");
  for (const [name, value] of Object.entries(v.files)) {
    const hashes = typeof value === "string" ? [value] : value;
    if (!OWNED_NAME.test(name) || !Array.isArray(hashes) || hashes.length === 0 || !hashes.every((h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h))) throw refuse(out, "a " + MANIFEST + " aiwrapped didn't write");
    owned.set(name, hashes as string[]);
  }
  return owned;
}

async function stillOurs(out: string, f: string, owned: Owned): Promise<boolean> {
  const cur = await regularFile(join(out, f));
  return cur === null || (cur !== "foreign" && (owned.get(f) ?? []).includes(digest(cur)));
}

async function claimOutput(out: string, files: string[]): Promise<Owned> {
  const owned = await readManifest(out);
  const foreign: string[] = [];
  for (const f of new Set([...files, ...owned.keys()])) if (!(await stillOurs(out, f, owned))) foreign.push(f);
  if (foreign.length > 0) throw refuse(out, "files aiwrapped didn't make, or that changed since (" + foreign.slice(0, 3).join(", ") + (foreign.length > 3 ? ", ..." : "") + ")");
  return owned;
}

const manifestJson = (files: Owned) => JSON.stringify({ format: MANIFEST_FORMAT, files: Object.fromEntries(files) });

async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  const tmp = join(dirname(path), ".aiwrapped-" + randomUUID() + ".tmp");
  try {
    await writeFile(tmp, data, { flag: "wx" });
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}

export interface WriteOptions {
  roast: boolean;
  hideProjects: boolean;
  now: number;
  open: boolean;
  /** Cut wrapped.mp4 with ffmpeg when it's installed. */
  video: boolean;
  /** The ffmpeg binary; tests point this at a missing path. */
  ffmpeg?: string;
}

export interface Written { html: string; video: VideoResult | null }

const VIDEO_TIP = "open index.html to watch the animated story or export video";

export async function writeOut(w: Wrapped, out: string, o: WriteOptions): Promise<Written> {
  await mkdir(out, { recursive: true });
  const today = new Clock(w.timeZone).dayOf(w.year, o.now);
  const cards = buildCards(w, { ...o, today });
  log(orange("rendering") + " " + cards.length + " cards");
  const slides = cards.map((c, i) => {
    const file = String(i + 1).padStart(2, "0") + "-" + c.slug + ".png";
    return { file, title: c.title, png: toPng(c.svg), svg: c.svg };
  });
  const squares = [totalCard(w), o.roast ? roastSquare(w) : null]
    .filter((s) => s !== null)
    .map((s) => ({ file: "00-" + s.slug + ".png", title: s.title, png: toPng(s.svg), svg: s.svg }));
  let video: VideoResult | null = null;
  if (o.video) {
    log(orange("cutting") + " wrapped.mp4");
    video = await makeVideo(slides, { bin: o.ffmpeg });
  }
  const html = join(out, "index.html");
  const post = shareText(w);
  const outputs: [string, string | Uint8Array][] = [
    ...[...squares, ...slides].map((s): [string, Uint8Array] => [s.file, s.png]),
    ["share.txt", post],
    ["wrapped.json", JSON.stringify({ format: FORMAT, ...w, renderedAt: o.now, options: { roast: o.roast, hideProjects: o.hideProjects } }, null, 2)],
    ["index.html", viewer(w, slides, squares)],
    ...(video?.kind === "made" ? [["wrapped.mp4", video.mp4] as [string, Uint8Array]] : []),
  ];
  const lock = join(out, ".aiwrapped.lock");
  let locked = false;
  const release = (signal: NodeJS.Signals) => {
    if (locked) rmSync(lock, { force: true });
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", release);
  process.on("SIGTERM", release);
  try {
    closeSync(openSync(lock, "wx"));
    locked = true;
  } catch (e) {
    process.off("SIGINT", release);
    process.off("SIGTERM", release);
    if (isObj(e) && e.code === "EEXIST") throw new Error("another aiwrapped run is writing to " + out + ". wait for it, or delete " + lock + " if none is running.");
    throw new Error("couldn't write to " + out + ": " + (e instanceof Error ? e.message : String(e)));
  }
  try {
    const owned = await claimOutput(out, outputs.map(([f]) => f));
    const next: Owned = new Map(outputs.map(([f, data]) => [f, [digest(data)]]));
    const journal: Owned = new Map(owned);
    for (const [f, [h]] of next) journal.set(f, [...new Set([...(owned.get(f) ?? []), h!])]);
    await writeAtomic(join(out, MANIFEST), manifestJson(journal));
    const changed = () => new Error(out + " changed while aiwrapped was writing. run it again, or pick an empty folder with --out.");
    for (const [f, data] of outputs) {
      if (!(await stillOurs(out, f, journal))) throw changed();
      await writeAtomic(join(out, f), data);
    }
    for (const old of owned.keys()) {
      if (next.has(old)) continue;
      if (!(await stillOurs(out, old, journal))) throw changed();
      await rm(join(out, old), { force: true });
    }
    const current = await regularFile(join(out, MANIFEST));
    if (current === null || current === "foreign" || current.toString("utf8") !== manifestJson(journal)) throw changed();
    await writeAtomic(join(out, MANIFEST), manifestJson(next));
  } finally {
    rmSync(lock, { force: true });
    locked = false;
    process.off("SIGINT", release);
    process.off("SIGTERM", release);
    await new Promise((r) => setTimeout(r, 25));
  }
  log();
  log(orange("done.") + " " + slides.length + " cards + " + squares.length + (squares.length === 1 ? " square" : " squares") + " in " + out);
  log();
  log(dim("ready to post (also in share.txt):"));
  log(post.trimEnd());
  log();
  log(dim("open ") + html);
  if (video?.kind === "made") log(dim("video ") + join(out, "wrapped.mp4") + dim(" (" + Math.round(video.seconds) + "s, " + video.beats + " cards)"));
  else if (video?.reason === "no-ffmpeg") log(dim("no ffmpeg, so no wrapped.mp4: " + VIDEO_TIP));
  else if (video) log(dim("couldn't cut wrapped.mp4 (" + video.detail + "): " + VIDEO_TIP));
  else log(dim(VIDEO_TIP));
  if (o.open) openPath(html);
  return { html, video };
}
