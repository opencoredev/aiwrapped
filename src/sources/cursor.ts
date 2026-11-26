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

export async function cursorComposerCount(path: string): Promise<number> {
  const db = await open(path);
  if (!db) return 0;
  try {
    const row = obj(db.prepare("SELECT count(*) AS n FROM cursorDiskKV WHERE key LIKE 'composerData:%'").get());
    return num(row?.n);
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

export async function readCursor(source: Source, c: Collector, onFile: () => void): Promise<void> {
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
      const created = time(data.createdAt);
      const fallbackModel = str(obj(data.modelConfig)?.modelName) ?? "cursor";
      const bubbles: Json[] = [];
      for (const h of arr(data.fullConversationHeadersOnly)) {
        const bid = str(obj(h)?.bubbleId);
        if (!bid) continue;
        const b = decode(obj(bubble.get("bubbleId:" + id + ":" + bid))?.value);
        if (b) bubbles.push(b);
      }
      for (const b of arr(data.conversation)) {
        const o = obj(b);
        if (o) bubbles.push(o);
      }
      for (const b of bubbles) {
        const ts = Number.isFinite(time(b.createdAt)) ? time(b.createdAt) : created;
        const text = str(b.text) ?? "";
        const role = b.type === 1 ? "user" : b.type === 2 ? "assistant" : null;
        if (!role || (role === "user" && text.trim() === "")) continue;
        const model = str(obj(b.modelInfo)?.modelName) ?? fallbackModel;
        c.message(source, { ts, session: id, role, byAgent: false, text, model: role === "assistant" ? model : null });
        const tc = obj(b.tokenCount);
        if (role === "assistant" && tc) c.addUsage(source, { ts, model, input: num(tc.inputTokens), output: num(tc.outputTokens), cacheRead: 0, cacheWrite: 0 });
      }
    }
  } catch {
    return;
  } finally {
    db.close();
  }
}
