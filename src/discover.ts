import { readFile, readdir, stat } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { basename, join, resolve } from "node:path";
import type { Collector } from "./collector.js";
import { exists, newestMtime, obj, str } from "./fsutil.js";
import { claudeCodeFiles, claudeReplies, flushClaudeReplies, readClaudeCode } from "./sources/claude-code.js";
import { codexCopies, codexFiles, flushCodex, readCodex } from "./sources/codex.js";
import { cursorChats, flushCursorChats, probeCursor, readCursor } from "./sources/cursor.js";
import { loadExport, readExport, type ExportBundle } from "./sources/exports.js";
import { vibeAccount, vibeSessions, vibeUnifiedDir, readVibe } from "./sources/vibe.js";
import type { Source, ToolKind } from "./types.js";

export interface Overrides { claudeDirs: string[]; codexDirs: string[]; cursorDbs: string[]; vibeDirs: string[]; imports: string[]; homes: string[] }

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

async function homeDirs(roots: string[], re: RegExp, marker: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const h of roots) for (const n of (await readdir(h).catch(() => [] as string[])).filter((x) => re.test(x)).sort()) {
    const p = join(h, n);
    for (const m of marker) if (await exists(join(p, m))) {
      out.push(p);
      break;
    }
  }
  return out;
}

const email = (v: unknown): string | undefined => {
  const s = str(v)?.trim();
  return s && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : undefined;
};

async function claudeEmail(dir: string, roots: string[]): Promise<string | undefined> {
  const inside = await jsonFile(join(dir, ".claude.json"));
  const root = roots.find((r) => resolve(dir) === join(r, ".claude"));
  const outside = root ? await jsonFile(join(root, ".claude.json")) : undefined;
  return email(obj(inside?.oauthAccount)?.emailAddress) ?? email(obj(outside?.oauthAccount)?.emailAddress);
}

async function codexEmail(dir: string): Promise<string | undefined> {
  const part = str(obj((await jsonFile(join(dir, "auth.json")))?.tokens)?.id_token)?.split(".")[1];
  if (!part) return undefined;
  try {
    return email(obj(JSON.parse(Buffer.from(part, "base64url").toString("utf8")))?.email);
  } catch {
    return undefined;
  }
}

function cursorDbCandidates(homes: string[]): string[] {
  const h = homedir();
  const roots = [
    platform() === "darwin"
      ? join(h, "Library", "Application Support")
      : platform() === "win32"
        ? (process.env.APPDATA ?? join(h, "AppData", "Roaming"))
        : (process.env.XDG_CONFIG_HOME ?? join(h, ".config")),
    ...homes.flatMap((x) => [join(x, "Library", "Application Support"), join(x, "AppData", "Roaming"), join(x, ".config")]),
  ];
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

  const homes = uniq(o.homes);
  for (const h of homes) if (!(await stat(h).then((s) => s.isDirectory(), () => false))) throw new Error("no folder at " + h);
  const roots = uniq([homedir(), ...homes]);
  const claude = uniq([...(process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR] : []), ...(await homeDirs(roots, /^\.claude([-_.][\w.-]+)?$/, ["projects"])), ...o.claudeDirs]);
  for (const dir of claude) {
    const files = await claudeCodeFiles(dir);
    if (files.length === 0) continue;
    const mail = await claudeEmail(dir, roots);
    sources.push({ id: nextId("claude-code"), tool: "claude-code", account: mail ?? tilde(dir), email: mail, path: dir, files: files.length, lastActive: await newestMtime(files) });
  }
  const codex = uniq([...(process.env.CODEX_HOME ? [process.env.CODEX_HOME] : []), ...(await homeDirs(roots, /^\.codex([-_.][\w.-]+)?$/, ["sessions", "archived_sessions"])), ...o.codexDirs]);
  for (const dir of codex) {
    const files = await codexFiles(dir);
    if (files.length === 0) continue;
    const mail = await codexEmail(dir);
    sources.push({ id: nextId("codex"), tool: "codex", account: mail ?? tilde(dir), email: mail, path: dir, files: files.length, lastActive: await newestMtime(files) });
  }
  const explicit = new Set(o.cursorDbs.map((x) => resolve(x)));
  for (const db of uniq([...cursorDbCandidates(homes), ...o.cursorDbs])) {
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
  const vibeBases = uniq([
    ...(process.env.VIBE_HOME ? [process.env.VIBE_HOME] : []),
    ...roots.map((r) => join(r, ".vibe")),
    ...o.vibeDirs,
  ]);
  const vibeUnifieds: string[] = [];
  for (const base of vibeBases) {
    const unified = await vibeUnifiedDir(base);
    if (unified) vibeUnifieds.push(unified);
  }
  for (const unified of uniq(vibeUnifieds)) {
    const sessions = await vibeSessions(unified);
    if (sessions.length === 0) continue;
    const account = await vibeAccount(unified);
    sources.push({ id: nextId("vibe"), tool: "vibe", account: account ?? tilde(unified), path: unified, files: sessions.length, lastActive: await newestMtime(sessions.map((s) => join(s, "journal"))) });
  }
  for (const file of o.imports) {
    const bundle = await loadExport(resolve(file));
    const id = nextId(bundle.tool);
    bundles.set(id, bundle);
    sources.push({ id, tool: bundle.tool, account: bundle.account ?? basename(file), email: email(bundle.account), path: resolve(file), files: bundle.conversations.length, lastActive: await newestMtime([resolve(file)]) });
  }
  return { sources, bundles, warnings };
}

export async function collect(sources: Source[], bundles: Map<string, ExportBundle>, c: Collector, onProgress: (source: Source, done: number) => void): Promise<void> {
  const claude = claudeReplies();
  const codex = codexCopies();
  const cursor = cursorChats();
  for (const s of sources) {
    let done = 0;
    const tick = () => {
      done++;
      if (done % 100 === 0 || done === s.files) onProgress(s, done);
    };
    if (s.tool === "claude-code") await readClaudeCode(s, c, tick, claude);
    else if (s.tool === "codex") await readCodex(s, c, tick, codex);
    else if (s.tool === "cursor") await readCursor(s, c, tick, cursor);
    else if (s.tool === "vibe") await readVibe(s, c, tick);
    else {
      const b = bundles.get(s.id);
      if (b) readExport(s, b, c, tick);
    }
    onProgress(s, s.files);
  }
  flushClaudeReplies(claude, c);
  await flushCodex(codex, c);
  flushCursorChats(cursor, c);
}
