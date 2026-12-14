import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import type { Collector } from "../collector.js";
import { arr, forEachLine, obj, parseJson, pool, str, time, walk, type Json } from "../fsutil.js";
import { analyze, countPatchLines, isAgentSent, isInjected, projectName } from "../text.js";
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

const STAMP = /"timestamp"\s*:\s*(?:"([^"]*)"|(\d+(?:\.\d+)?))/g;

const stamped = (text: string, inWindow: (ts: number) => boolean): boolean => [...text.matchAll(STAMP)].some((m) => inWindow(m[1] !== undefined ? time(m[1]) : time(Number(m[2]))));

async function touchesWindow(file: string, inWindow: (ts: number) => boolean): Promise<boolean> {
  const input = createReadStream(file, { encoding: "utf8" });
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) if (stamped(line, inWindow)) return true;
    return false;
  } catch {
    return false;
  } finally {
    rl.close();
    input.destroy();
  }
}

interface Rollout {
  id: string;
  file: string;
  source: Source;
  prompts: number;
  tokens: number;
  records: number;
  messages: Parameters<Collector["message"]>[1][];
  usage: Parameters<Collector["addUsage"]>[1][];
  tools: { ts: number; shell: boolean }[];
  edits: { ts: number; added: number; removed: number }[];
}

async function readRollout(file: string, source: Source, inWindow: (ts: number) => boolean): Promise<Rollout | null> {
  let id: string | undefined;
  let session = basename(file);
  let proj: string | null = null;
  let model = "gpt";
  let byAgent = false;
  let prev: Totals = { input: 0, cached: 0, output: 0 };
  const seq: Turn[] = [];
  const r: Rollout = { id: file, file, source, prompts: 0, tokens: 0, records: 0, messages: [], usage: [], tools: [], edits: [] };
  try {
    await forEachLine(file, (line) => {
      const o = obj(parseJson(line));
      const p = obj(o?.payload);
      if (!o || !p) return;
      const ts = time(o.timestamp);
      const within = inWindow(ts);
      if (within) r.records++;
      if (o.type === "session_meta") {
        id ??= str(p.id);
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
          const info = obj(p.info);
          const raw = totals(info?.total_token_usage);
          if (!raw) return;
          // Codex writes token_count again with unchanged totals when only rate limits change; that is not a new call.
          const repeat = raw.input === prev.input && raw.output === prev.output && (raw.cached ?? prev.cached) === prev.cached;
          if (raw.input < prev.input || raw.output < prev.output || (raw.cached !== null && raw.cached < prev.cached)) prev = { input: 0, cached: 0, output: 0 };
          const now: Totals = { input: raw.input, output: raw.output, cached: raw.cached ?? prev.cached };
          // last_token_usage is the call itself. Running totals can dip and climb again within one session, so their
          // difference is only a fallback for rollouts written before last_token_usage existed.
          const last = totals(info?.last_token_usage);
          const used: Totals = repeat
            ? { input: 0, cached: 0, output: 0 }
            : last
              ? { input: last.input, cached: last.cached ?? 0, output: last.output }
              : { input: now.input - prev.input, cached: Math.max(0, now.cached - prev.cached), output: now.output - prev.output };
          const cacheRead = Math.min(used.input, used.cached);
          if (within) r.usage.push({ ts, model, input: used.input - cacheRead, cacheRead, cacheWrite: 0, output: used.output });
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
      if (!within) return;
      if (p.type === "message" && p.role === "assistant") {
        r.messages.push({ ts, session, role: "assistant", byAgent, text: "", counts: analyze(contentText(p.content, "output_text"), "assistant"), model, project: proj });
      }
      if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
        r.tools.push({ ts, shell: SHELL.has(str(p.name) ?? "local_shell") });
        const input = str(p.input) ?? str(p.arguments) ?? "";
        const at = input.indexOf("*** Begin Patch");
        if (at >= 0) {
          const end = input.indexOf("*** End Patch", at);
          r.edits.push({ ts, ...countPatchLines(input.slice(at, end < 0 ? undefined : end)) });
        }
      }
    });
  } catch {
    return null;
  }
  if (r.records === 0) return null;
  for (const u of prompts(seq)) {
    if (!inWindow(u.ts)) continue;
    r.messages.push({ ts: u.ts, session, role: "user", byAgent: byAgent || isAgentSent(u.text), text: "", counts: analyze(u.text, "user"), project: proj });
    r.prompts++;
  }
  r.id = id ?? file;
  r.tokens = r.usage.reduce((n, u) => n + u.input + u.output + u.cacheRead + u.cacheWrite, 0);
  return r;
}

const SAMPLE_BYTES = 64 * 1024;

async function readAt(file: string, position: number, length: number): Promise<Buffer | null> {
  try {
    const handle = await open(file, "r");
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buf, 0, length, position);
      return buf.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

const digest = (b: Buffer): string => createHash("sha256").update(b).digest("base64");

function sessionOf(head: Buffer): string | undefined {
  const nl = head.indexOf(10);
  const o = obj(parseJson(head.subarray(0, nl < 0 ? head.length : nl).toString("utf8")));
  return o?.type === "session_meta" ? str(obj(o.payload)?.id) : undefined;
}

interface Candidate { file: string; source: Source; size: number; head: string }

export type CodexCopies = Map<string, Candidate[]>;

export const codexCopies = (): CodexCopies => new Map();

const LOCAL_TIME_SLACK_MS = 14 * 3_600_000;

function startedAt(file: string): number {
  const m = /^rollout-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)/.exec(basename(file));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : NaN;
}

const rank = (r: Rollout): number[] => [r.prompts, r.tokens, r.messages.length - r.prompts, r.tools.length, r.edits.reduce((n, e) => n + e.added + e.removed, 0), r.records];

function better(a: Rollout, b: Rollout): boolean {
  const x = rank(a);
  const y = rank(b);
  const i = x.findIndex((v, k) => v !== y[k]);
  return i < 0 ? a.file < b.file : x[i]! > y[i]!;
}

export async function readCodex(source: Source, c: Collector, onFile: () => void, shared?: CodexCopies): Promise<void> {
  const copies = shared ?? codexCopies();
  await pool(await codexFiles(source.path), 6, async (file) => {
    onFile();
    if (startedAt(file) - LOCAL_TIME_SLACK_MS >= c.window.end) return;
    const s = await stat(file).catch(() => null);
    if (!s || s.mtimeMs < c.window.start) return;
    const head = await readAt(file, 0, Math.min(SAMPLE_BYTES, s.size));
    if (!head) return;
    const key = sessionOf(head) ?? file;
    copies.set(key, [...(copies.get(key) ?? []), { file, source, size: s.size, head: digest(head) }]);
  });
  if (!shared) await flushCodex(copies, c);
}

async function covers(ref: Candidate, copy: Candidate, tail: Buffer): Promise<boolean> {
  if (copy.size > SAMPLE_BYTES && copy.head !== ref.head) return false;
  const same = await readAt(ref.file, copy.size - tail.length, tail.length);
  return same !== null && same.equals(tail);
}

export async function flushCodex(copies: CodexCopies, c: Collector): Promise<void> {
  const inWindow = (ts: number) => c.inWindow(ts);
  const sessions = new Map<string, { best: Rollout; active: Set<string> }>();
  const credit = (r: Rollout, source: Source) => {
    const cur = sessions.get(r.id) ?? { best: r, active: new Set<string>() };
    cur.active.add(source.id);
    if (better(r, cur.best)) cur.best = r;
    sessions.set(r.id, cur);
  };
  await pool([...copies.values()], 6, async (group) => {
    const parsed: { copy: Candidate; rollout: Rollout }[] = [];
    for (const copy of [...group].sort((x, y) => y.size - x.size || (x.file < y.file ? -1 : 1))) {
      if (parsed.length > 0) {
        const tail = await readAt(copy.file, Math.max(0, copy.size - SAMPLE_BYTES), Math.min(SAMPLE_BYTES, copy.size));
        if (!tail) continue;
        let ref: Rollout | undefined;
        for (const p of parsed) if (!ref && (await covers(p.copy, copy, tail))) ref = p.rollout;
        if (ref) {
          if (stamped(tail.toString("utf8"), inWindow)) credit(ref, copy.source);
          continue;
        }
      }
      const r = (await touchesWindow(copy.file, inWindow)) ? await readRollout(copy.file, copy.source, inWindow) : null;
      if (!r) continue;
      parsed.push({ copy, rollout: r });
      credit(r, copy.source);
    }
  });
  for (const { best, active } of sessions.values()) {
    for (const id of active) c.present.add(id);
    for (const m of best.messages) c.message(best.source, m);
    for (const u of best.usage) c.addUsage(best.source, u);
    for (const t of best.tools) c.tool(best.source, t.ts, t.shell);
    for (const e of best.edits) c.edit(best.source, e.ts, e.added, e.removed);
  }
}
