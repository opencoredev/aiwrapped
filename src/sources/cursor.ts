import type { Collector } from "../collector.js";
import { num, obj, str, time, arr, type Json } from "../fsutil.js";
import type { Source } from "../types.js";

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
    if (b) bubbles.set(bid, reconcile(bubbles.get(bid), b));
  }
  return [...bubbles.values()].filter((b) => (b.type === 1 && (str(b.text) ?? "").trim() !== "") || b.type === 2);
}

const composerId = (data: Json, key: string): string => str(data.composerId) ?? key.slice("composerData:".length);

export interface CursorCopies { owner: Map<string, string>; holders: Map<string, string[]> }

export async function pickCursorCopies(paths: string[], window: { start: number; end: number }): Promise<CursorCopies> {
  const best = new Map<string, { path: string; inWindow: number; bubbles: number; bytes: number }>();
  const within = (ts: number) => Number.isFinite(ts) && ts >= window.start && ts < window.end;
  const holders = new Map<string, string[]>();
  for (const path of paths) {
    const db = await open(path);
    if (!db) continue;
    try {
      const rows = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").all() as Row[];
      const bubble = db.prepare("SELECT value FROM cursorDiskKV WHERE key = ?");
      for (const row of rows) {
        const data = decode(row.value);
        if (!data) continue;
        const id = composerId(data, row.key);
        const usable = usableBubbles(data, id, bubble);
        const created = time(data.createdAt);
        const inWindow = usable.filter((b) => within(Number.isFinite(time(b.createdAt)) ? time(b.createdAt) : created)).length;
        const bytes = usable.reduce((n, b) => n + JSON.stringify(b).length, 0);
        if (inWindow > 0) holders.set(id, [...(holders.get(id) ?? []), path]);
        const cur = best.get(id);
        const better = !cur || inWindow > cur.inWindow || (inWindow === cur.inWindow && (usable.length > cur.bubbles || (usable.length === cur.bubbles && bytes > cur.bytes)));
        if (better) best.set(id, { path, inWindow, bubbles: usable.length, bytes });
      }
    } catch {
      continue;
    } finally {
      db.close();
    }
  }
  return { owner: new Map([...best].map(([id, b]) => [id, b.path])), holders };
}

export async function readCursor(source: Source, c: Collector, onFile: () => void, copies?: CursorCopies, onActive?: (paths: string[]) => void): Promise<void> {
  const db = await open(source.path);
  if (!db) return;
  try {
    const rows = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").all() as Row[];
    const bubble = db.prepare("SELECT value FROM cursorDiskKV WHERE key = ?");
    for (const row of rows) {
      onFile();
      const data = decode(row.value);
      if (!data) continue;
      const id = composerId(data, row.key);
      if (copies && copies.owner.get(id) !== source.path) continue;
      const created = time(data.createdAt);
      const fallbackModel = str(obj(data.modelConfig)?.modelName) ?? "cursor";
      let active = false;
      for (const b of usableBubbles(data, id, bubble)) {
        const ts = Number.isFinite(time(b.createdAt)) ? time(b.createdAt) : created;
        const role = b.type === 1 ? "user" : "assistant";
        if (c.inWindow(ts)) active = true;
        const model = str(obj(b.modelInfo)?.modelName) ?? fallbackModel;
        c.message(source, { ts, session: id, role, byAgent: false, text: str(b.text) ?? "", model: role === "assistant" ? model : null });
        const tc = obj(b.tokenCount);
        if (role === "assistant" && tc) c.addUsage(source, { ts, model, input: num(tc.inputTokens), output: num(tc.outputTokens), cacheRead: 0, cacheWrite: 0 });
      }
      if (active) onActive?.(copies?.holders.get(id) ?? [source.path]);
    }
  } catch {
    return;
  } finally {
    db.close();
  }
}
