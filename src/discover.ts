import { readFile, readdir } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { basename, join, resolve } from "node:path";
import type { Collector } from "./collector.js";
import { exists, newestMtime, obj, str } from "./fsutil.js";
import { claudeCodeFiles, flushClaudeReplies, readClaudeCode, type ClaudeReplies } from "./sources/claude-code.js";
import { codexFiles, pickCodexCopies, readCodex, recentCodexFiles } from "./sources/codex.js";
import { probeCursor, readCursor } from "./sources/cursor.js";
import { loadExport, readExport, type ExportBundle } from "./sources/exports.js";
import type { Source, ToolKind } from "./types.js";

export interface Overrides { claudeDirs: string[]; codexDirs: string[]; cursorDbs: string[]; imports: string[] }

const tilde = (p: string): string => {
  const h = homedir();
  return p.startsWith(h) ? "~" + p.slice(h.length) : p;
};

async function jsonFile(p: string): Promise<Record<string, unknown> | undefined> {
  try {
    return obj(JSON.parse(await readFile(p, "utf8")));
  } catch {
    return undefined;
  }
}

async function homeDirs(re: RegExp, marker: string[]): Promise<string[]> {
  const h = homedir();
  const names = await readdir(h).catch(() => [] as string[]);
  const out: string[] = [];
  for (const n of names.filter((x) => re.test(x)).sort()) {
    const p = join(h, n);
    for (const m of marker) if (await exists(join(p, m))) {
      out.push(p);
      break;
    }
  }
  return out;
}

async function claudeAccount(dir: string): Promise<string> {
  const inside = await jsonFile(join(dir, ".claude.json"));
  const outside = resolve(dir) === join(homedir(), ".claude") ? await jsonFile(join(homedir(), ".claude.json")) : undefined;
  return str(obj((inside ?? outside)?.oauthAccount)?.emailAddress) ?? tilde(dir);
}

async function codexAccount(dir: string): Promise<string> {
  const token = str(obj((await jsonFile(join(dir, "auth.json")))?.tokens)?.id_token);
  const part = token?.split(".")[1];
  if (part) {
    try {
      const email = str(obj(JSON.parse(Buffer.from(part, "base64url").toString("utf8")))?.email);
      if (email) return email;
    } catch {}
  }
  return tilde(dir);
}

function cursorDbCandidates(): string[] {
  const h = homedir();
  const roots =
    platform() === "darwin"
      ? [join(h, "Library", "Application Support")]
      : platform() === "win32"
        ? [process.env.APPDATA ?? join(h, "AppData", "Roaming")]
        : [process.env.XDG_CONFIG_HOME ?? join(h, ".config")];
  return roots.flatMap((r) => ["Cursor", "Cursor Nightly"].map((app) => join(r, app, "User", "globalStorage", "state.vscdb")));
}

const uniq = (xs: string[]): string[] => [...new Set(xs.map((x) => resolve(x)))];

export interface Discovered { sources: Source[]; bundles: Map<string, ExportBundle>; warnings: string[] }

export async function discover(o: Overrides): Promise<Discovered> {
  const sources: Source[] = [];
  const warnings: string[] = [];
  const bundles = new Map<string, ExportBundle>();
  const counter = new Map<ToolKind, number>();
  const nextId = (tool: ToolKind) => {
    const n = (counter.get(tool) ?? 0) + 1;
    counter.set(tool, n);
    return n === 1 ? tool : tool + "-" + n;
  };

  const claude = uniq([...(process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR] : []), ...(await homeDirs(/^\.claude([-_.][\w.-]+)?$/, ["projects"])), ...o.claudeDirs]);
  for (const dir of claude) {
    const files = await claudeCodeFiles(dir);
    if (files.length === 0) continue;
    sources.push({ id: nextId("claude-code"), tool: "claude-code", account: await claudeAccount(dir), path: dir, files: files.length, lastActive: await newestMtime(files) });
  }
  const codex = uniq([...(process.env.CODEX_HOME ? [process.env.CODEX_HOME] : []), ...(await homeDirs(/^\.codex([-_.][\w.-]+)?$/, ["sessions", "archived_sessions"])), ...o.codexDirs]);
  for (const dir of codex) {
    const files = await codexFiles(dir);
    if (files.length === 0) continue;
    sources.push({ id: nextId("codex"), tool: "codex", account: await codexAccount(dir), path: dir, files: files.length, lastActive: await newestMtime(files) });
  }
  const explicit = new Set(o.cursorDbs.map((x) => resolve(x)));
  for (const db of uniq([...cursorDbCandidates(), ...o.cursorDbs])) {
    if (!(await exists(db))) {
      if (explicit.has(db)) throw new Error("no Cursor database at " + db);
      continue;
    }
    const probe = await probeCursor(db);
    if (!probe.ok) {
      if (explicit.has(db)) throw new Error("couldn't read Cursor database " + tilde(db) + ": " + probe.reason);
      warnings.push("skipped Cursor (" + tilde(db) + "): " + probe.reason);
      continue;
    }
    if (probe.chats === 0) continue;
    sources.push({ id: nextId("cursor"), tool: "cursor", account: tilde(db), path: db, files: probe.chats, lastActive: await newestMtime([db]) });
  }
  for (const file of o.imports) {
    const bundle = await loadExport(resolve(file));
    const id = nextId(bundle.tool);
    bundles.set(id, bundle);
    sources.push({ id, tool: bundle.tool, account: bundle.account ?? basename(file), path: resolve(file), files: bundle.conversations.length, lastActive: await newestMtime([resolve(file)]) });
  }
  return { sources, bundles, warnings };
}

export async function collect(sources: Source[], bundles: Map<string, ExportBundle>, c: Collector, onProgress: (source: Source, done: number) => void): Promise<void> {
  const codexRecent = (await Promise.all(sources.filter((s) => s.tool === "codex").map((s) => recentCodexFiles(s.path, c.window.start)))).flat();
  const codexKeep = await pickCodexCopies(codexRecent);
  const claudeReplies: ClaudeReplies = new Map();
  for (const s of sources) {
    let done = 0;
    const tick = () => {
      done++;
      if (done % 100 === 0 || done === s.files) onProgress(s, done);
    };
    if (s.tool === "claude-code") await readClaudeCode(s, c, tick, claudeReplies);
    else if (s.tool === "codex") await readCodex(s, c, tick, codexKeep);
    else if (s.tool === "cursor") await readCursor(s, c, tick);
    else {
      const b = bundles.get(s.id);
      if (b) readExport(s, b, c, tick);
    }
    onProgress(s, s.files);
  }
  flushClaudeReplies(claudeReplies, c);
}
