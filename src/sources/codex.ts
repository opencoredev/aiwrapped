import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Collector } from "../collector.js";
import { arr, forEachLine, num, obj, parseJson, pool, str, time, walk, type Json } from "../fsutil.js";
import { countPatchLines, isAgentSent, isInjected } from "../text.js";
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
    .join("\n");
}

const SHELL = new Set(["shell", "exec_command", "local_shell", "container.exec", "unified_exec"]);

interface Totals { input: number; cached: number; output: number }

export async function readCodex(source: Source, c: Collector, onFile: () => void): Promise<void> {
  const files = await codexFiles(source.path);
  await pool(files, 6, async (file) => {
    const s = await stat(file).catch(() => null);
    onFile();
    if (!s || s.mtimeMs < c.window.start) return;
    let skip = false;
    let session = basename(file);
    let proj: string | null = null;
    let model = "gpt";
    let byAgent = false;
    let prev: Totals = { input: 0, cached: 0, output: 0 };
    const fromEvents: { ts: number; text: string }[] = [];
    const fromItems: { ts: number; text: string }[] = [];
    await forEachLine(file, (line) => {
      if (skip) return;
      const o = obj(parseJson(line));
      const p = obj(o?.payload);
      if (!o || !p) return;
      const ts = time(o.timestamp);
      if (o.type === "session_meta") {
        session = str(p.id) ?? session;
        if (!c.once("cx:" + session)) skip = true;
        const cwd = str(p.cwd);
        if (cwd) proj = basename(cwd);
        byAgent = p.thread_source === "subagent" || obj(p.source)?.subagent !== undefined;
        return;
      }
      if (o.type === "turn_context") {
        model = str(p.model) ?? model;
        return;
      }
      if (o.type === "event_msg") {
        if (p.type === "thread_settings_applied") model = str(obj(p.thread_settings)?.model) ?? model;
        if (p.type === "user_message") {
          const text = str(p.message) ?? "";
          if (!isInjected(text)) fromEvents.push({ ts, text });
        }
        if (p.type === "token_count") {
          const t = obj(obj(p.info)?.total_token_usage);
          if (!t) return;
          const now: Totals = { input: num(t.input_tokens), cached: num(t.cached_input_tokens), output: num(t.output_tokens) };
          if (now.input < prev.input) prev = { input: 0, cached: 0, output: 0 };
          const dIn = now.input - prev.input;
          const dCached = Math.max(0, now.cached - prev.cached);
          c.addUsage(source, { ts, model, input: Math.max(0, dIn - dCached), cacheRead: dCached, cacheWrite: 0, output: Math.max(0, now.output - prev.output) });
          prev = now;
        }
        return;
      }
      if (o.type !== "response_item") return;
      if (p.type === "message" && p.role === "user") {
        const text = contentText(p.content, "input_text");
        if (!isInjected(text)) fromItems.push({ ts, text });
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
    if (skip) return;
    for (const u of fromEvents.length > 0 ? fromEvents : fromItems) {
      c.message(source, { ts: u.ts, session, role: "user", byAgent: byAgent || isAgentSent(u.text), text: u.text, project: proj });
    }
  });
}
