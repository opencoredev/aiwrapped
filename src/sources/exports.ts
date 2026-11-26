import { readFile, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import type { Collector } from "../collector.js";
import { arr, obj, str, time, type Json } from "../fsutil.js";
import type { Source, ToolKind } from "../types.js";

export interface ExportBundle {
  tool: ToolKind;
  account: string | null;
  conversations: unknown[];
}

const CONV = /(^|\/)conversations(-\d+)?\.json$/;
const ACCOUNT = /(^|\/)(user|users)\.json$/;

async function readEntries(path: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const s = await stat(path);
  if (s.isDirectory()) {
    for (const name of await readdir(path)) {
      if (CONV.test(name) || ACCOUNT.test(name)) out.set(name, await readFile(join(path, name), "utf8"));
    }
    return out;
  }
  if (path.toLowerCase().endsWith(".zip")) {
    const files = unzipSync(new Uint8Array(await readFile(path)), { filter: (f) => CONV.test(f.name) || ACCOUNT.test(f.name) });
    for (const [name, data] of Object.entries(files)) out.set(name, strFromU8(data));
    return out;
  }
  out.set(basename(path), await readFile(path, "utf8"));
  return out;
}

function accountOf(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = JSON.parse(raw) as unknown;
  const first = Array.isArray(v) ? obj(v[0]) : obj(v);
  return str(first?.email) ?? str(first?.email_address) ?? null;
}

export async function loadExport(path: string): Promise<ExportBundle> {
  const entries = await readEntries(path);
  const conversations: unknown[] = [];
  let account: string | null = null;
  for (const [name, raw] of entries) {
    if (ACCOUNT.test(name)) {
      try {
        account = accountOf(raw);
      } catch {}
      continue;
    }
    const v = JSON.parse(raw) as unknown;
    conversations.push(...arr(Array.isArray(v) ? v : obj(v)?.conversations));
  }
  const sample = obj(conversations[0]);
  if (!sample) throw new Error("No conversations found in " + path + ". Point at the export .zip or its conversations.json.");
  if ("mapping" in sample) return { tool: "chatgpt", account, conversations };
  if ("chat_messages" in sample) return { tool: "claude-ai", account, conversations };
  throw new Error("Couldn't tell what kind of export " + path + " is. Supported: ChatGPT and Claude.ai data exports.");
}

function chatgptText(content: Json | undefined): string | null {
  const type = str(content?.content_type);
  if (type !== "text" && type !== "multimodal_text") return null;
  return arr(content?.parts).filter((p): p is string => typeof p === "string").join("\n");
}

export function readExport(source: Source, bundle: ExportBundle, c: Collector, onFile: () => void): void {
  for (const raw of bundle.conversations) {
    onFile();
    const conv = obj(raw);
    if (!conv) continue;
    if (bundle.tool === "chatgpt") {
      const session = str(conv.conversation_id) ?? str(conv.id) ?? String(conv.create_time);
      for (const node of Object.values(obj(conv.mapping) ?? {})) {
        const m = obj(obj(node)?.message);
        if (!m || obj(m.metadata)?.is_visually_hidden_from_conversation === true) continue;
        const role = str(obj(m.author)?.role);
        if (role !== "user" && role !== "assistant") continue;
        const text = chatgptText(obj(m.content));
        if (text === null || (role === "user" && text.trim() === "")) continue;
        const ts = time(m.create_time ?? conv.create_time);
        const model = role === "assistant" ? str(obj(m.metadata)?.model_slug) ?? "chatgpt" : null;
        c.message(source, { ts, session, role, byAgent: false, text, model });
      }
      continue;
    }
    const session = str(conv.uuid) ?? str(conv.created_at) ?? "";
    for (const mm of arr(conv.chat_messages)) {
      const m = obj(mm);
      if (!m) continue;
      const role = m.sender === "human" ? "user" : m.sender === "assistant" ? "assistant" : null;
      if (!role) continue;
      const blocks = arr(m.content).map((b) => obj(b)).filter((b): b is Json => b?.type === "text").map((b) => str(b.text) ?? "");
      const text = blocks.length > 0 ? blocks.join("\n") : str(m.text) ?? "";
      if (role === "user" && text.trim() === "") continue;
      c.message(source, { ts: time(m.created_at), session, role, byAgent: false, text, model: role === "assistant" ? str(conv.model) ?? "claude" : null });
    }
  }
}
