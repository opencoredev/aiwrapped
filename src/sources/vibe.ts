import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Collector } from "../collector.js";
import { arr, exists, forEachLine, num, obj, parseJson, pool, str, time } from "../fsutil.js";
import { analyze, isAgentSent, isInjected, lineCount, projectName } from "../text.js";
import type { Source } from "../types.js";

/** A `.vibe` dir (or a unified session dir passed directly) that holds Vibe CLI sessions. */
export async function vibeUnifiedDir(base: string): Promise<string | undefined> {
  const nested = join(base, "logs", "session", "unified");
  if (await exists(join(nested, "meta.json")) || (await readdir(nested).catch(() => [] as string[])).some((n) => n.includes("-"))) return nested;
  const entries = await readdir(base, { withFileTypes: true }).catch(() => [] as { name: string; isDirectory(): boolean }[]);
  if (entries.some((e) => e.isDirectory() && e.name.includes("-"))) return base;
  return undefined;
}

export async function vibeSessions(unified: string): Promise<string[]> {
  const out: string[] = [];
  for (const name of (await readdir(unified).catch(() => [] as string[])).sort()) {
    if (await exists(join(unified, name, "journal")) || await exists(join(unified, name, "chunks"))) out.push(join(unified, name));
  }
  return out;
}

/** The signed-in name Vibe stamps into session metadata, if any session has it. */
export async function vibeAccount(unified: string): Promise<string | undefined> {
  for (const dir of (await vibeSessions(unified)).slice(0, 50)) {
    try {
      const meta = obj(JSON.parse(await readFile(join(dir, "meta.json"), "utf8")));
      const name = str(meta?.username)?.trim();
      if (name) return name;
    } catch {}
  }
  return undefined;
}

const SHELL_TOOLS = new Set(["file_system.bash", "process.start"]);
const EDIT_TOOLS = new Set(["file_system.edit", "file_system.write_file"]);

const entryText = (content: unknown): string =>
  arr(content)
    .map((b) => obj(b))
    .filter((b): b is Record<string, unknown> & { type: string } => typeof b?.type === "string")
    .filter((b) => b.type === "text")
    .map((b) => str(b.text) ?? "")
    .filter((t) => !isInjected(t))
    .join("\n");

interface Meta { model: string | null; project: string | null; start: number; byAgent: boolean }

interface Family { models: Map<string, string>; projects: Map<string, string | null> }

/** Child (subagent) sessions have no meta.json; they inherit model and project from their parent session. */
async function readMeta(dir: string, sessionId: string, family: Family): Promise<Meta> {
  let meta: Record<string, unknown> | undefined;
  try {
    meta = obj(JSON.parse(await readFile(join(dir, "meta.json"), "utf8")));
  } catch {}
  const cfg = obj(meta?.config);
  const env = obj(meta?.environment);
  let parent = str(meta?.parent_session_id);
  if (!meta && !parent) {
    try {
      const listing = obj(JSON.parse(await readFile(join(dir, "listing-summary.json"), "utf8")));
      parent = str(obj(obj(listing?.entry)?.session)?.parentSessionId) ?? undefined;
    } catch {}
  }
  return {
    model: str(cfg?.active_model) ?? str(cfg?.model_name) ?? (parent ? family.models.get(parent) ?? null : null),
    project: projectName(str(env?.working_directory) ?? str(meta?.origin_directory)) ?? (parent ? family.projects.get(parent) ?? null : null),
    start: time(meta?.start_time),
    byAgent: sessionId.startsWith("child-") || Boolean(parent),
  };
}

const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

interface Totals { input: number; cached: number; output: number; cacheWrite: number }

interface SessionState { prev: Totals; lastTs: number }

/** Cumulative per-session token totals in completion results become per-call deltas. Totals span the whole session, so prev/lastTs live across journal files. */
function readJournal(file: string, session: string, meta: Meta, c: Collector, source: Source, st: SessionState): Promise<void> {
  const noteTs = (v: unknown) => {
    const t = time(v);
    if (Number.isFinite(t)) st.lastTs = st.lastTs === 0 ? t : Math.max(st.lastTs, t);
  };
  return forEachLine(file, (line) => {
    const r = obj(parseJson(line));
    const p = obj(r?.payload);
    if (!r || !p) return;
    const det = obj(p.determinism);
    if (det) noteTs(det.time_unix_ms);
    if (r.type === "projection_delta") {
      for (const d of arr(p.delta)) {
        const e = obj(obj(d)?.entry);
        if (e) noteTs(e.createdAt ?? e.updatedAt);
      }
    }
    if (r.type !== "action_result") return;
    const res = obj(p.result);
    if (res?.type !== "completion_succeeded") return;
    const seq = num(r.sequence);
    if (seq > 0 && !c.once(session + ":u:" + seq)) return;
    const u = obj(obj(res.result)?.usage);
    const input = count(u?.input_tokens);
    const output = count(u?.output_tokens);
    if (input === null || output === null) return;
    const cached = count(u?.cached_input_tokens);
    const cacheWrite = count(u?.cache_write_tokens);
    let prev = st.prev;
    if (input < prev.input || output < prev.output) st.prev = prev = { input: 0, cached: 0, output: 0, cacheWrite: 0 };
    const now: Totals = { input, output, cached: cached ?? prev.cached, cacheWrite: cacheWrite ?? prev.cacheWrite };
    const dIn = now.input - prev.input;
    const dCached = Math.min(dIn, Math.max(0, now.cached - prev.cached));
    const dWrite = Math.max(0, now.cacheWrite - prev.cacheWrite);
    const ts = st.lastTs || meta.start;
    c.addUsage(source, { ts, model: meta.model ?? "unknown", input: dIn - dCached, output: now.output - prev.output, cacheRead: dCached, cacheWrite: dWrite });
    st.prev = now;
  }).catch(() => {});
}

async function readSession(dir: string, c: Collector, source: Source, family: Family): Promise<void> {
  const session = basename(dir);
  const meta = await readMeta(dir, session, family);
  const chunks = (await readdir(join(dir, "chunks")).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort();
  for (const chunk of chunks) {
    let entries: unknown[];
    try {
      entries = arr(JSON.parse(await readFile(join(dir, "chunks", chunk), "utf8")));
    } catch {
      continue;
    }
    for (const raw of entries) {
      const e = obj(raw);
      if (!e) continue;
      const id = str(e.id);
      if (id && !c.once(session + ":" + id)) continue;
      const ts = time(e.createdAt);
      if (e.type === "message") {
        const text = entryText(e.content);
        if (!text.trim()) continue;
        if (e.role === "assistant") c.message(source, { ts, session, role: "assistant", byAgent: meta.byAgent, text: "", counts: analyze(text, "assistant"), model: meta.model, project: meta.project });
        else if (e.role === "user") c.message(source, { ts, session, role: "user", byAgent: meta.byAgent || isAgentSent(text), text: "", counts: analyze(text, "user"), model: meta.model, project: meta.project });
      } else if (e.type === "effect") {
        const det = obj(e.detail);
        if (det?.kind !== "tool") continue;
        const name = str(det.toolName) ?? "";
        c.tool(source, ts, SHELL_TOOLS.has(name));
        if (!EDIT_TOOLS.has(name)) continue;
        const input = obj(det.input);
        if (!input) continue;
        if (name === "file_system.write_file") {
          const added = lineCount(input.content);
          if (added > 0) c.edit(source, ts, added, 0);
        } else {
          c.edit(source, ts, lineCount(input.new_string), lineCount(input.old_string));
        }
      }
    }
  }
  const journals = (await readdir(join(dir, "journal")).catch(() => [] as string[])).filter((n) => n.endsWith(".jsonl")).sort();
  const st: SessionState = { prev: { input: 0, cached: 0, output: 0, cacheWrite: 0 }, lastTs: 0 };
  for (const j of journals) await readJournal(join(dir, "journal", j), session, meta, c, source, st);
}

export async function readVibe(source: Source, c: Collector, onFile: () => void): Promise<void> {
  const sessions = await vibeSessions(source.path);
  const family: Family = { models: new Map(), projects: new Map() };
  for (const dir of sessions) {
    try {
      const meta = obj(JSON.parse(await readFile(join(dir, "meta.json"), "utf8")));
      const id = str(meta?.session_id);
      const model = str(obj(meta?.config)?.active_model) ?? str(obj(meta?.config)?.model_name);
      if (id && model) family.models.set(id, model);
      if (id) family.projects.set(id, projectName(str(obj(meta?.environment)?.working_directory) ?? str(meta?.origin_directory)));
    } catch {}
  }
  await pool(sessions, 6, async (dir) => {
    onFile();
    await readSession(dir, c, source, family);
  });
}
