import { createHash } from "node:crypto";
import type { Collector } from "../collector.js";
import { num, obj, str, time, arr, type Json } from "../fsutil.js";
import { analyze } from "../text.js";
import type { Source, TextCounts } from "../types.js";

interface Row { key: string; value: string | Uint8Array | null }

type Db = { prepare(sql: string): { all(...a: unknown[]): unknown[]; get(...a: unknown[]): unknown }; close(): void };

async function open(path: string): Promise<Db | null> {
  const emit = process.emitWarning;
  process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
    if (String(w).includes("SQLite")) return;
    (emit as (...a: unknown[]) => void).call(process, w, ...rest);
  }) as typeof process.emitWarning;
  try {
    const sqlite = await import("node:sqlite");
    return new sqlite.DatabaseSync(path, { readOnly: true }) as unknown as Db;
  } catch {
    return null;
  } finally {
    process.emitWarning = emit;
  }
}

const decode = (v: unknown): Json | undefined => {
  if (typeof v === "string") return obj(safe(v));
  if (v instanceof Uint8Array) return obj(safe(Buffer.from(v).toString("utf8")));
  return undefined;
};
const safe = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};

const counter = (b: Json, key: string): number => num(obj(b.tokenCount)?.[key]);

function reconcile(inline: Json | undefined, row: Json): Json {
  if (!inline) return row;
  const a = str(inline.text) ?? "";
  const b = str(row.text) ?? "";
  return {
    ...inline,
    ...row,
    text: b.length >= a.length ? b : a,
    tokenCount: { inputTokens: counter(row, "inputTokens") || counter(inline, "inputTokens"), outputTokens: counter(row, "outputTokens") || counter(inline, "outputTokens") },
    modelInfo: str(obj(row.modelInfo)?.modelName) ? row.modelInfo : (inline.modelInfo ?? row.modelInfo),
    createdAt: Number.isFinite(time(row.createdAt)) ? row.createdAt : inline.createdAt,
    type: row.type === 1 || row.type === 2 ? row.type : inline.type,
  };
}

export type CursorProbe = { ok: true; chats: number } | { ok: false; reason: string };

export async function probeCursor(path: string): Promise<CursorProbe> {
  const db = await open(path);
  if (!db) return { ok: false, reason: "couldn't open it (needs Node 22.13+ with node:sqlite, and the file must be readable)" };
  try {
    const hasTable = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cursorDiskKV'").get();
    if (!hasTable) return { ok: false, reason: "it has no cursorDiskKV table, so this Cursor version isn't supported yet" };
    const row = obj(db.prepare("SELECT count(*) AS n FROM cursorDiskKV WHERE key LIKE 'composerData:%'").get());
    return { ok: true, chats: num(row?.n) };
  } catch (e) {
    return { ok: false, reason: /locked|busy/i.test(String(e)) ? "it's locked. quit Cursor and try again" : "it couldn't be read: " + String(e) };
  } finally {
    db.close();
  }
}

function usableBubbles(data: Json, id: string, bubble: { get(...a: unknown[]): unknown }): Json[] {
  const bubbles = new Map<string, Json>();
  arr(data.conversation).forEach((b, i) => {
    const o = obj(b);
    if (o) bubbles.set(str(o.bubbleId) ?? "inline:" + i, o);
  });
  for (const h of arr(data.fullConversationHeadersOnly)) {
    const bid = str(obj(h)?.bubbleId);
    if (!bid) continue;
    const b = decode(obj(bubble.get("bubbleId:" + id + ":" + bid))?.value);
    if (b) bubbles.set(bid, { ...reconcile(bubbles.get(bid), b), bubbleId: bid });
  }
  return [...bubbles.values()].filter((b) => (b.type === 1 && (str(b.text) ?? "").trim() !== "") || b.type === 2);
}

interface Bubble { source: Source; id: string | undefined; key: string; role: "user" | "assistant"; ts: number; length: number; counts: TextCounts; input: number; output: number; model: string; named: boolean }

type Entry = Omit<Bubble, "source" | "id" | "key"> & { holders: Set<Source> };

export type CursorChats = Map<string, Bubble[]>;

export const cursorChats = (): CursorChats => new Map();

function fold(e: Entry | undefined, b: Bubble): Entry {
  if (!e) return { role: b.role, ts: b.ts, length: b.length, counts: b.counts, input: b.input, output: b.output, model: b.model, named: b.named, holders: new Set([b.source]) };
  e.ts = Math.max(e.ts, b.ts);
  if (b.length > e.length) {
    e.length = b.length;
    e.counts = b.counts;
  }
  e.input = Math.max(e.input, b.input);
  e.output = Math.max(e.output, b.output);
  if (b.named && !e.named) {
    e.model = b.model;
    e.named = true;
  }
  e.holders.add(b.source);
  return e;
}

function merge(bubbles: Bubble[]): Set<Entry> {
  const out = new Set<Entry>();
  const byId = new Map<string, Entry>();
  const byKey = new Map<string, Set<Entry>>();
  const used = new Map<Source, Set<Entry>>();
  const keep = (b: Bubble, e: Entry) => {
    out.add(e);
    byKey.set(b.key, (byKey.get(b.key) ?? new Set()).add(e));
    used.set(b.source, (used.get(b.source) ?? new Set()).add(e));
  };
  for (const b of bubbles) {
    if (!b.id) continue;
    const e = fold(byId.get(b.id), b);
    byId.set(b.id, e);
    keep(b, e);
  }
  const anonymous = bubbles.filter((b) => !b.id).sort((a, b) => (a.source.path < b.source.path ? -1 : a.source.path > b.source.path ? 1 : 0));
  for (const b of anonymous) {
    const taken = used.get(b.source);
    const twin = [...(byKey.get(b.key) ?? [])].find((e) => !taken?.has(e));
    keep(b, fold(twin, b));
  }
  return out;
}

export function flushCursorChats(chats: CursorChats, c: Collector): void {
  for (const [id, bubbles] of chats) {
    const entries = merge(bubbles);
    const holders = [...new Set(bubbles.map((b) => b.source))].sort((a, b) => (a.id < b.id ? -1 : 1));
    const source = holders[0];
    if (!source) continue;
    for (const h of holders) c.present.add(h.id);
    for (const e of entries) {
      const model = e.role === "assistant" ? e.model : null;
      c.message(source, { ts: e.ts, session: id, role: e.role, byAgent: false, text: "", counts: e.counts, model });
      if (model) c.addUsage(source, { ts: e.ts, model, input: e.input, output: e.output, cacheRead: 0, cacheWrite: 0 });
    }
  }
}

export async function readCursor(source: Source, c: Collector, onFile: () => void, shared?: CursorChats): Promise<void> {
  const chats = shared ?? cursorChats();
  const db = await open(source.path);
  if (!db) return;
  try {
    const rows = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").all() as Row[];
    const bubble = db.prepare("SELECT value FROM cursorDiskKV WHERE key = ?");
    for (const row of rows) {
      onFile();
      const data = decode(row.value);
      if (!data) continue;
      const id = str(data.composerId) ?? row.key.slice("composerData:".length);
      const config = str(obj(data.modelConfig)?.modelName);
      const kept = chats.get(id) ?? [];
      let last = time(data.createdAt);
      for (const b of usableBubbles(data, id, bubble)) {
        if (Number.isFinite(time(b.createdAt))) last = time(b.createdAt);
        if (!c.inWindow(last)) continue;
        const text = str(b.text) ?? "";
        const role = b.type === 1 ? "user" : "assistant";
        const named = str(obj(b.modelInfo)?.modelName);
        const tc = role === "assistant" ? obj(b.tokenCount) : undefined;
        kept.push({
          source,
          id: str(b.bubbleId),
          key: `${role}|${time(b.createdAt)}|${createHash("sha256").update(text).digest("base64")}`,
          role,
          ts: last,
          length: text.length,
          counts: analyze(text, role),
          input: num(tc?.inputTokens),
          output: num(tc?.outputTokens),
          model: named ?? config ?? "cursor",
          named: named !== undefined,
        });
      }
      if (kept.length > 0) chats.set(id, kept);
    }
  } catch {
  } finally {
    db.close();
  }
  if (!shared) flushCursorChats(chats, c);
}
