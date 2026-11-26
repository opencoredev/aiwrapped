import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Collector } from "../collector.js";
import { arr, forEachLine, num, obj, parseJson, pool, str, time, walk } from "../fsutil.js";
import { isAgentSent, isInjected, lineCount } from "../text.js";
import type { Source } from "../types.js";

export const claudeCodeFiles = (dir: string): Promise<string[]> => walk(join(dir, "projects"), (n) => n.endsWith(".jsonl"));

function userText(content: unknown): string | null {
  if (typeof content === "string") return content;
  const parts: string[] = [];
  for (const b of arr(content)) {
    const block = obj(b);
    if (block?.type === "text") parts.push(str(block.text) ?? "");
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

const project = (cwd: string | undefined): string | null => (cwd ? basename(cwd) || null : null);

export async function readClaudeCode(source: Source, c: Collector, onFile: () => void): Promise<void> {
  const files = await claudeCodeFiles(source.path);
  await pool(files, 6, async (file) => {
    const s = await stat(file).catch(() => null);
    onFile();
    if (!s || s.mtimeMs < c.window.start) return;
    await forEachLine(file, (line) => {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return;
      const o = obj(parseJson(line));
      const msg = obj(o?.message);
      if (!o || !msg) return;
      const ts = time(o.timestamp);
      if (!c.inWindow(ts)) return;
      const uuid = str(o.uuid);
      if (uuid && !c.once("cc:" + uuid)) return;
      const session = str(o.sessionId) ?? file;
      const proj = project(str(o.cwd));
      const sidechain = o.isSidechain === true;
      if (o.type === "user") {
        if (o.isMeta === true || o.isCompactSummary === true) return;
        const text = userText(msg.content);
        if (text === null || isInjected(text)) return;
        c.message(source, { ts, session, role: "user", byAgent: sidechain || isAgentSent(text), text, project: proj });
        return;
      }
      if (o.type !== "assistant") return;
      const model = str(msg.model) ?? null;
      if (model === "<synthetic>") return;
      let text = "";
      for (const b of arr(msg.content)) {
        const block = obj(b);
        if (!block) continue;
        if (block.type === "text") text += str(block.text) ?? "";
        if (block.type !== "tool_use") continue;
        const name = str(block.name) ?? "";
        const input = obj(block.input) ?? {};
        c.tool(source, ts, name === "Bash");
        if (name === "Write") c.edit(source, ts, lineCount(input.content), 0);
        if (name === "Edit") c.edit(source, ts, lineCount(input.new_string), lineCount(input.old_string));
        if (name === "MultiEdit") {
          for (const e of arr(input.edits)) {
            const edit = obj(e) ?? {};
            c.edit(source, ts, lineCount(edit.new_string), lineCount(edit.old_string));
          }
        }
      }
      const id = str(msg.id);
      const first = id ? c.once("ccm:" + source.id + ":" + id) : true;
      c.message(source, { ts, session, role: "assistant", byAgent: sidechain, text, model, project: proj, counted: first });
      const usage = obj(msg.usage);
      if (first && usage && model) {
        c.addUsage(source, { ts, model, input: num(usage.input_tokens), output: num(usage.output_tokens), cacheRead: num(usage.cache_read_input_tokens), cacheWrite: num(usage.cache_creation_input_tokens) });
      }
    });
  });
}
