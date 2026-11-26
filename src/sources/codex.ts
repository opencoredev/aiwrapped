import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import type { Collector } from "../collector.js";
import { arr, forEachLine, obj, parseJson, pool, str, time, walk, type Json } from "../fsutil.js";
import { countPatchLines, isAgentSent, isInjected, projectName } from "../text.js";
import type { Source } from "../types.js";

export async function codexFiles(dir: string): Promise<string[]> {
  const match = (n: string) => n.startsWith("rollout-") && n.endsWith(".jsonl");
  return [...(await walk(join(dir, "sessions"), match)), ...(await walk(join(dir, "archived_sessions"), match))];
}

function contentText(content: unknown, kind: string): string {
  return arr(content)
    .map((b) => obj(b))
    .filter((b): b is Json => b?.type === kind)
    .map((b) => str(b.text) ?? "")
    .filter((t) => !isInjected(t))
    .join("\n");
}

const SHELL = new Set(["shell", "exec_command", "local_shell", "container.exec", "unified_exec"]);

interface Totals { input: number; cached: number; output: number }

const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

function totals(v: unknown): { input: number; output: number; cached: number | null } | null {
  const t = obj(v);
  const input = count(t?.input_tokens);
  const output = count(t?.output_tokens);
  if (input === null || output === null) return null;
  return { input, output, cached: count(t?.cached_input_tokens) };
}

const MIRROR_MS = 10_000;

type Turn = { kind: "event" | "item"; ts: number; text: string } | { kind: "boundary" };

function prompts(seq: Turn[]): { ts: number; text: string }[] {
  const out: { ts: number; text: string }[] = [];
  let segment: { kind: "event" | "item"; ts: number; text: string }[] = [];
  const flush = () => {
    const groups = new Map<string, number[]>();
    segment.forEach((r, k) => {
      if (!Number.isFinite(r.ts)) return;
      const key = r.text.trim();
      groups.set(key, [...(groups.get(key) ?? []), k]);
    });
    const mirrored = new Set<number>();
    for (const ks of groups.values()) {
      const byTime = (x: number, y: number) => segment[x]!.ts - segment[y]!.ts || x - y;
      const items = ks.filter((k) => segment[k]!.kind === "item").sort(byTime);
      const events = ks.filter((k) => segment[k]!.kind === "event").sort(byTime);
      type Cell = { pairs: number; skew: number; move: "item" | "event" | "pair" | null };
      const dp: Cell[][] = Array.from({ length: items.length + 1 }, () => Array.from({ length: events.length + 1 }, (): Cell => ({ pairs: 0, skew: 0, move: null })));
      const better = (x: Cell, y: Cell) => x.pairs > y.pairs || (x.pairs === y.pairs && x.skew < y.skew);
      for (let i = 0; i <= items.length; i++) {
        for (let j = 0; j <= events.length; j++) {
          if (i === 0 && j === 0) continue;
          let best: Cell | null = null;
          if (i > 0) best = { ...dp[i - 1]![j]!, move: "item" };
          if (j > 0 && (!best || better(dp[i]![j - 1]!, best))) best = { ...dp[i]![j - 1]!, move: "event" };
          if (i > 0 && j > 0) {
            const dt = Math.abs(segment[items[i - 1]!]!.ts - segment[events[j - 1]!]!.ts);
            const prev = dp[i - 1]![j - 1]!;
            const pair: Cell = { pairs: prev.pairs + 1, skew: prev.skew + dt, move: "pair" };
            if (dt <= MIRROR_MS && (!best || better(pair, best))) best = pair;
          }
          dp[i]![j] = best!;
        }
      }
      for (let i = items.length, j = events.length; i > 0 || j > 0; ) {
        const move = dp[i]![j]!.move;
        if (move === "pair") mirrored.add(items[i - 1]!);
        if (move === "pair" || move === "item") i--;
        if (move === "pair" || move === "event") j--;
      }
    }
    segment.forEach((r, k) => {
      if (!mirrored.has(k)) out.push({ ts: r.ts, text: r.text });
    });
    segment = [];
  };
  for (const t of seq) {
    if (t.kind === "boundary") flush();
    else segment.push(t);
  }
  flush();
  return out;
}

const QUIET_EVENTS = new Set(["user_message", "token_count", "task_started", "thread_settings_applied", "turn_context", "world_state"]);

export async function hasActivityIn(file: string, inWindow: (ts: number) => boolean): Promise<boolean> {
  const input = createReadStream(file, { encoding: "utf8" });
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const o = obj(parseJson(line));
      if (o && obj(o.payload) && inWindow(time(o.timestamp))) return true;
    }
  } finally {
    rl.close();
    input.destroy();
  }
  return false;
}

async function sessionId(file: string): Promise<string> {
  const input = createReadStream(file, { encoding: "utf8" });
  const rl = createInterface({ input, crlfDelay: Infinity });
  let seen = 0;
  try {
    for await (const line of rl) {
      const o = obj(parseJson(line));
      if (o?.type === "session_meta") return str(obj(o.payload)?.id) ?? file;
      if (++seen > 20) break;
    }
  } finally {
    rl.close();
    input.destroy();
  }
  return file;
}

export interface CodexCopies { keep: Set<string>; holders: Map<string, string[]> }

export async function pickCodexCopies(files: string[]): Promise<CodexCopies> {
  const best = new Map<string, { file: string; size: number }>();
  const byId = new Map<string, string[]>();
  await pool(files, 8, async (file) => {
    const s = await stat(file).catch(() => null);
    if (!s) return;
    const id = await sessionId(file);
    byId.set(id, [...(byId.get(id) ?? []), file]);
    const cur = best.get(id);
    if (!cur || s.size > cur.size || (s.size === cur.size && file < cur.file)) best.set(id, { file, size: s.size });
  });
  return { keep: new Set([...best.values()].map((b) => b.file)), holders: new Map([...best].map(([id, b]) => [b.file, byId.get(id) ?? [b.file]])) };
}

export async function recentCodexFiles(dir: string, since: number): Promise<string[]> {
  const out: string[] = [];
  for (const f of await codexFiles(dir)) {
    const s = await stat(f).catch(() => null);
    if (s && s.mtimeMs >= since) out.push(f);
  }
  return out;
}

export async function readCodex(source: Source, c: Collector, onFile: () => void, copies?: CodexCopies, onActive?: (files: string[]) => void): Promise<void> {
  const all = await codexFiles(source.path);
  const picked = copies ?? (await pickCodexCopies(await recentCodexFiles(source.path, c.window.start)));
  const keep = picked.keep;
  const files = all.filter((f) => keep.has(f));
  for (let i = files.length; i < all.length; i++) onFile();
  await pool(files, 6, async (file) => {
    onFile();
    let session = basename(file);
    let proj: string | null = null;
    let model = "gpt";
    let byAgent = false;
    let prev: Totals = { input: 0, cached: 0, output: 0 };
    const seq: Turn[] = [];
    let active = false;
    await forEachLine(file, (line) => {
      const o = obj(parseJson(line));
      const p = obj(o?.payload);
      if (!o || !p) return;
      const ts = time(o.timestamp);
      if (c.inWindow(ts)) active = true;
      if (o.type === "session_meta") {
        session = str(p.id) ?? session;
        proj = projectName(str(p.cwd)) ?? proj;
        byAgent = p.thread_source === "subagent" || obj(p.source)?.subagent !== undefined;
        return;
      }
      if (o.type === "turn_context") {
        model = str(p.model) ?? model;
        return;
      }
      if (o.type === "event_msg") {
        if (typeof p.type === "string" && !QUIET_EVENTS.has(p.type)) seq.push({ kind: "boundary" });
        if (p.type === "thread_settings_applied") model = str(obj(p.thread_settings)?.model) ?? model;
        if (p.type === "user_message") {
          const text = str(p.message) ?? "";
          if (!isInjected(text)) seq.push({ kind: "event", ts, text });
        }
        if (p.type === "token_count") {
          const raw = totals(obj(p.info)?.total_token_usage);
          if (!raw) return;
          if (raw.input < prev.input || raw.output < prev.output || (raw.cached !== null && raw.cached < prev.cached)) prev = { input: 0, cached: 0, output: 0 };
          const now: Totals = { input: raw.input, output: raw.output, cached: raw.cached ?? prev.cached };
          const dIn = now.input - prev.input;
          const dCached = Math.min(dIn, Math.max(0, now.cached - prev.cached));
          c.addUsage(source, { ts, model, input: dIn - dCached, cacheRead: dCached, cacheWrite: 0, output: now.output - prev.output });
          prev = now;
        }
        return;
      }
      if (o.type !== "response_item") return;
      if (p.type !== "message" || p.role !== "user") seq.push({ kind: "boundary" });
      if (p.type === "message" && p.role === "user") {
        const text = contentText(p.content, "input_text");
        if (text.trim()) seq.push({ kind: "item", ts, text });
      }
      if (p.type === "message" && p.role === "assistant") {
        c.message(source, { ts, session, role: "assistant", byAgent, text: contentText(p.content, "output_text"), model, project: proj });
      }
      if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
        const name = str(p.name) ?? "local_shell";
        c.tool(source, ts, SHELL.has(name));
        const input = str(p.input) ?? str(p.arguments) ?? "";
        const at = input.indexOf("*** Begin Patch");
        if (at >= 0) {
          const end = input.indexOf("*** End Patch", at);
          const { added, removed } = countPatchLines(input.slice(at, end < 0 ? undefined : end));
          c.edit(source, ts, added, removed);
        }
      }
    });
    for (const u of prompts(seq)) c.message(source, { ts: u.ts, session, role: "user", byAgent: byAgent || isAgentSent(u.text), text: u.text, project: proj });
    if (!active || !onActive) return;
    const live: string[] = [];
    for (const f of picked.holders.get(file) ?? [file]) if (f === file || (await hasActivityIn(f, (ts) => c.inWindow(ts)))) live.push(f);
    onActive(live);
  });
}
