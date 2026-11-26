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
    if (b) bubbles.set(bid, { ...reconcile(bubbles.get(bid), b), bubbleId: bid });
  }
  return [...bubbles.values()].filter((b) => (b.type === 1 && (str(b.text) ?? "").trim() !== "") || b.type === 2);
}

interface Entry { id: string | undefined; bubble: Json; holders: Set<Source> }

interface Chat { created: number; model: string | undefined; entries: Entry[]; byId: Map<string, Entry>; byContent: Map<string, Entry> }

export type CursorChats = Map<string, Chat>;

export const cursorChats = (): CursorChats => new Map();

const timed = (b: Json): boolean => Number.isFinite(time(b.createdAt));

function absorb(chat: Chat, bubbles: Json[], source: Source): void {
  const seen = new Map<string, number>();
  let at = 0;
  for (const b of bubbles) {
    const id = str(b.bubbleId);
    const base = `${String(b.type)}|${time(b.createdAt)}|${str(b.text) ?? ""}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const content = base + "#" + n;
    const twin = chat.byContent.get(content);
    let entry = (id ? chat.byId.get(id) : undefined) ?? (twin && (!id || !twin.id) ? twin : undefined);
    if (entry) entry.bubble = reconcile(entry.bubble, b);
    else {
      while (at < chat.entries.length && !timed(chat.entries[at]!.bubble)) at++;
      entry = { id, bubble: b, holders: new Set() };
      chat.entries.splice(at, 0, entry);
      chat.byContent.set(content, entry);
    }
    if (id) {
      entry.id = id;
      chat.byId.set(id, entry);
    }
    entry.holders.add(source);
    at = chat.entries.indexOf(entry) + 1;
  }
}

export function flushCursorChats(chats: CursorChats, c: Collector): void {
  for (const [id, chat] of chats) {
    let last = chat.created;
    const dated = chat.entries.map((e) => {
      if (timed(e.bubble)) last = time(e.bubble.createdAt);
      return { bubble: e.bubble, holders: e.holders, ts: last };
    });
    const holders = [...new Set(dated.filter((e) => c.inWindow(e.ts)).flatMap((e) => [...e.holders]))].sort((a, b) => (a.id < b.id ? -1 : 1));
    const source = holders[0];
    if (!source) continue;
    for (const h of holders) c.present.add(h.id);
    for (const { bubble: b, ts } of dated) {
      const role = b.type === 1 ? "user" : "assistant";
      const model = str(obj(b.modelInfo)?.modelName) ?? chat.model ?? "cursor";
      c.message(source, { ts, session: id, role, byAgent: false, text: str(b.text) ?? "", model: role === "assistant" ? model : null });
      const tc = obj(b.tokenCount);
      if (role === "assistant" && tc) c.addUsage(source, { ts, model, input: num(tc.inputTokens), output: num(tc.outputTokens), cacheRead: 0, cacheWrite: 0 });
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
      const chat = chats.get(id) ?? { created: NaN, model: undefined, entries: [], byId: new Map(), byContent: new Map() };
      chats.set(id, chat);
      if (!Number.isFinite(chat.created)) chat.created = time(data.createdAt);
      chat.model ??= str(obj(data.modelConfig)?.modelName);
      absorb(chat, usableBubbles(data, id, bubble), source);
    }
  } catch {
  } finally {
    db.close();
  }
  if (!shared) flushCursorChats(chats, c);
}
