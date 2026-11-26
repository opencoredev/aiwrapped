import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Collector } from "../collector.js";
import { arr, forEachLine, num, obj, parseJson, pool, str, time, walk, type Json } from "../fsutil.js";
import { isAgentSent, isInjected, lineCount, projectName } from "../text.js";
import { analyze } from "../text.js";
import type { Source, TextCounts } from "../types.js";

export const claudeCodeFiles = (dir: string): Promise<string[]> => walk(join(dir, "projects"), (n) => n.endsWith(".jsonl"));

const ROLE_LINE = /"type"\s*:\s*"(user|assistant)"/;

function userText(content: unknown): string | null {
  if (typeof content === "string") return isInjected(content) ? null : content;
  const parts: string[] = [];
  for (const b of arr(content)) {
    const block = obj(b);
    const t = block?.type === "text" ? str(block.text) : undefined;
    if (t !== undefined && !isInjected(t)) parts.push(t);
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

interface Reply { source: Source; ts: number; session: string; byAgent: boolean; model: string; project: string | null; usage: Json | null; text: Set<string>; counts: TextCounts }

const usageTotal = (u: Json) => num(u.input_tokens) + num(u.output_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens);

export type ClaudeReplies = Map<string, Reply>;

export async function readClaudeCode(source: Source, c: Collector, onFile: () => void, shared?: ClaudeReplies): Promise<void> {
  const files = await claudeCodeFiles(source.path);
  const replies: ClaudeReplies = shared ?? new Map();
  await pool(files, 6, async (file) => {
    const s = await stat(file).catch(() => null);
    onFile();
    if (!s || s.mtimeMs < c.window.start) return;
    await forEachLine(file, (line) => {
      if (!ROLE_LINE.test(line)) return;
      const o = obj(parseJson(line));
      const msg = obj(o?.message);
      if (!o || !msg) return;
      const ts = time(o.timestamp);
      if (!c.inWindow(ts)) return;
      const uuid = str(o.uuid);
      const session = str(o.sessionId) ?? file;
      const project = projectName(str(o.cwd));
      const sidechain = o.isSidechain === true;
      if (o.type === "user") {
        if (o.isMeta === true || o.isCompactSummary === true) return;
        if (uuid && !c.once("cc:" + uuid)) return;
        const text = userText(msg.content);
        if (text === null) return;
        c.message(source, { ts, session, role: "user", byAgent: sidechain || isAgentSent(text), text, project });
        return;
      }
      if (o.type !== "assistant") return;
      const model = str(msg.model);
      if (!model || model === "<synthetic>") return;
      const id = str(msg.id) ?? uuid ?? file + ts;
      const reply = replies.get(id) ?? { source, ts, session, byAgent: sidechain, model, project, usage: null, text: new Set<string>(), counts: analyze("", "assistant") };
      if (ts < reply.ts) reply.ts = ts;
      if (source.id < reply.source.id) reply.source = source;
      const usage = obj(msg.usage);
      if (usage && (!reply.usage || usageTotal(usage) >= usageTotal(reply.usage))) reply.usage = usage;
      for (const b of arr(msg.content)) {
        const block = obj(b);
        if (!block) continue;
        if (block.type === "text") {
          const t = str(block.text) ?? "";
          const key = t.length + ":" + t.slice(0, 48) + t.slice(-16);
          if (t && !reply.text.has(key)) {
            reply.text.add(key);
            const k = analyze(t, "assistant");
            reply.counts = { ...reply.counts, words: reply.counts.words + k.words, absolutelyRight: reply.counts.absolutelyRight + k.absolutelyRight, apologies: reply.counts.apologies + k.apologies };
          }
        }
        if (block.type !== "tool_use") continue;
        const toolId = str(block.id);
        if (toolId && !c.once("cct:" + toolId)) continue;
        const name = str(block.name) ?? "";
        const input = obj(block.input) ?? {};
        c.tool(reply.source, ts, name === "Bash");
        if (name === "Write") c.edit(reply.source, ts, lineCount(input.content), 0);
        if (name === "Edit") c.edit(reply.source, ts, lineCount(input.new_string), lineCount(input.old_string));
        if (name === "MultiEdit") {
          for (const e of arr(input.edits)) {
            const edit = obj(e) ?? {};
            c.edit(reply.source, ts, lineCount(edit.new_string), lineCount(edit.old_string));
          }
        }
      }
      replies.set(id, reply);
    });
  });
  if (!shared) flushClaudeReplies(replies, c);
}

export function flushClaudeReplies(replies: ClaudeReplies, c: Collector): void {
  for (const [id, r] of [...replies.entries()].sort((a, b) => a[1].ts - b[1].ts || a[0].localeCompare(b[0]))) {
    if (!c.once("ccm:" + id)) continue;
    c.message(r.source, { ts: r.ts, session: r.session, role: "assistant", byAgent: r.byAgent, text: "", counts: r.counts, model: r.model, project: r.project });
    if (r.usage) c.addUsage(r.source, { ts: r.ts, model: r.model, input: num(r.usage.input_tokens), output: num(r.usage.output_tokens), cacheRead: num(r.usage.cache_read_input_tokens), cacheWrite: num(r.usage.cache_creation_input_tokens) });
  }
}
