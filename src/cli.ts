#!/usr/bin/env node
import { execFile } from "node:child_process";
import { closeSync, openSync, rmSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildCards, roastSquare, totalCard } from "./cards/cards.js";
import { mergeWrapped } from "./merge.js";
import { shareText } from "./share.js";
import { Clock, daysInYear, localTimeZone } from "./clock.js";
import { Collector } from "./collector.js";
import { collect, discover } from "./discover.js";
import { comma } from "./format.js";
import { viewer } from "./html.js";
import { promptText } from "./prompt.js";
import { toPng } from "./render.js";
import { SAMPLE_SOURCES, sampleCollector } from "./sample.js";
import { ACCOUNT_KEY, accountCountOf, busiestDay, computeStats, finish, longestStreak, peakOf, type Wrapped } from "./stats.js";
import { TOOL_LABEL, type ToolKind } from "./types.js";

const HELP = `aiwrapped: your year with ai, made on your machine.

usage
  npx aiwrapped scan [--json]          list the histories found on this machine
  npx aiwrapped [options]              make your cards
  npx aiwrapped demo                   make cards from sample data
  npx aiwrapped render <wrapped.json>  re-render cards from a saved wrapped.json
  npx aiwrapped merge <a.json> <b.json> one set of cards from several machines
  npx aiwrapped prompt                 print the prompt to paste into your agent

options
  --sources <ids>       comma-separated ids from \`scan\` (default: all). --import files are always included
  --import <path>       a ChatGPT or Claude.ai export (.zip, folder or conversations.json); repeatable
  --claude-dir <dir>    extra Claude Code config dir (CLAUDE_CONFIG_DIR); repeatable
  --codex-dir <dir>     extra Codex home (CODEX_HOME); repeatable
  --cursor-db <file>    extra Cursor state.vscdb; repeatable
  --include <dir>       a copy of another machine's home folder (its .claude, .codex and Cursor data); repeatable
  --year <yyyy>         default: this year
  --tz <zone>           default: this machine's time zone
  --name <name>         printed on the cards
  --roast               add the roast card
  --hide-projects       leave project names off the cards
  --out <dir>           default: ./aiwrapped-<year>
  --open                open the cards when done
  --json                print stats as JSON

nothing is uploaded. aiwrapped makes no network requests.`;

const tty = process.stderr.isTTY;
const orange = (s: string) => (tty ? "\x1b[38;2;255;77;23m" + s + "\x1b[0m" : s);
const dim = (s: string) => (tty ? "\x1b[2m" + s + "\x1b[0m" : s);
const log = (s = "") => process.stderr.write(s + "\n");

const maskAccount = (a: string): string =>
  a.replace(/[^@\s/\\]+@[^@\s/\\]+/g, (email) => {
    const [local = "", domain = ""] = email.split("@");
    const dot = domain.lastIndexOf(".");
    return (local.length >= 4 ? local[0] : "") + "***@" + (dot > 0 ? domain[0] + "***" + domain.slice(dot) : "***");
  });

function openPath(p: string): void {
  const [cmd, args] = process.platform === "darwin" ? ["open", [p]] : process.platform === "win32" ? ["explorer.exe", [p]] : ["xdg-open", [p]];
  execFile(cmd, args, (err) => {
    if (err && process.platform !== "win32") log(dim("couldn't open it automatically: " + err.message));
  });
}

const MANIFEST = ".aiwrapped-files.json";
const FORMAT = "aiwrapped/1";

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const nums = (v: unknown, keys: string[]) => isObj(v) && keys.every((k) => isNum(v[k]));
const numArr = (v: unknown, length?: number) => Array.isArray(v) && (length === undefined || v.length === length) && v.every(isNum);
const strs = (v: unknown, keys: string[]) => isObj(v) && keys.every((k) => typeof v[k] === "string");
const isTool = (t: unknown): t is ToolKind => typeof t === "string" && Object.hasOwn(TOOL_LABEL, t);

function isWrapped(v: unknown): v is Wrapped {
  if (!isObj(v)) return false;
  const daysInYear = v.daysInYear;
  return (
    v.format === FORMAT &&
    isNum(v.renderedAt) && isObj(v.options) && typeof v.options.roast === "boolean" && typeof v.options.hideProjects === "boolean" &&
    Number.isInteger(v.year) &&
    typeof v.timeZone === "string" &&
    (v.name === null || typeof v.name === "string") &&
    (daysInYear === 365 || daysInYear === 366) &&
    Array.isArray(v.sources) && v.sources.every((x) => strs(x, ["id", "label"]) && isTool((x as Record<string, unknown>).tool) && nums(x, ["prompts", "replies", "share"])) &&
    numArr(v.days, daysInYear) && numArr(v.hours, 24) && numArr(v.weekdays, 7) && numArr(v.months, 12) &&
    numArr(v.activeIndexes) && (v.activeIndexes as number[]).every((i) => Number.isInteger(i) && i < daysInYear) &&
    Array.isArray(v.sessionKeys) && v.sessionKeys.length === v.sessions && v.sessionKeys.every((k) => typeof k === "string" && /^[0-9a-f]{12}$/.test(k)) &&
    nums(v, ["toolCount", "accountCount"]) &&
    (v.accountKeys === undefined || (Array.isArray(v.accountKeys) && v.accountKeys.every((k) => typeof k === "string" && ACCOUNT_KEY.test(k)))) &&
    nums(v, ["prompts", "agentPrompts", "replies", "sessions", "activeDays", "daysInYear", "peakHour", "lateNight", "weekend", "lateNightPct", "weekendPct", "wordsTyped", "wordsRead", "avgPromptWords", "cost", "costExact", "firstIndex", "lastIndex"]) &&
    nums(v.tokens, ["input", "output", "cacheRead", "cacheWrite", "total"]) &&
    nums(v.code, ["added", "removed", "toolCalls", "shell"]) &&
    nums(v.vibes, ["please", "thanks", "swears", "broken", "caps", "absolutelyRight", "apologies"]) &&
    nums(v.longestStreak, ["days", "from", "to"]) && nums(v.busiestDay, ["index", "count"]) && nums(v.longestSession, ["prompts", "replies"]) &&
    Array.isArray(v.models) && v.models.every((m) => strs(m, ["model", "label"]) && nums(m, ["replies", "tokens", "cost"])) &&
    Array.isArray(v.projects) && v.projects.every((p) => strs(p, ["name"]) && nums(p, ["prompts"])) &&
    strs(v.persona, ["key", "title", "line"]) && Array.isArray((v.persona as Record<string, unknown>).traits) && ((v.persona as Record<string, unknown>).traits as unknown[]).every((t) => typeof t === "string") &&
    Array.isArray(v.roasts) && v.roasts.every((r) => isObj(r) && typeof r.stat === "string" && typeof r.line === "string")
  );
}

const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

const sameFields = <T extends Record<string, number>>(a: T, b: T): boolean => Object.keys(b).every((k) => a[k] === b[k]);

function consistent(w: Wrapped): boolean {
  const idx = w.activeIndexes;
  const active = new Set(idx);
  const t = w.tokens;
  return (
    idx.every((i, k) => k === 0 || i > idx[k - 1]!) &&
    w.activeDays === idx.length &&
    w.days.every((n, i) => Number.isInteger(n) && (n === 0 || active.has(i))) &&
    [w.days, w.hours, w.weekdays, w.months].every((xs) => total(xs) === w.prompts) &&
    (idx.length === 0 || (w.firstIndex === idx[0] && w.lastIndex === idx[idx.length - 1])) &&
    t.total === t.input + t.output + t.cacheRead + t.cacheWrite &&
    new Set(w.sessionKeys).size === w.sessionKeys.length &&
    new Set(w.accountKeys).size === w.accountKeys.length &&
    (w.accountKeys.length === 0 || w.accountCount === accountCountOf(w.accountKeys)) &&
    w.daysInYear === daysInYear(w.year) &&
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].every((m) => w.months[m] === total(w.days.filter((_, i) => new Date(Date.UTC(w.year, 0, 1 + i)).getUTCMonth() === m))) &&
    [0, 1, 2, 3, 4, 5, 6].every((d) => w.weekdays[d] === total(w.days.filter((_, i) => (new Date(Date.UTC(w.year, 0, 1 + i)).getUTCDay() + 6) % 7 === d))) &&
    sameFields(w.busiestDay, busiestDay(w.days)) &&
    sameFields(w.longestStreak, longestStreak(idx)) &&
    w.peakHour === peakOf(w.hours)
  );
}

function asWrapped(raw: unknown, file: string): Wrapped {
  const legacy = isObj(raw) && (raw.accountKeys === undefined || (Array.isArray(raw.accountKeys) && raw.accountKeys.length > 0 && raw.accountKeys.every((k) => typeof k === "string" && /^[0-9a-f]{12}$/.test(k))));
  const v = legacy ? { ...raw, accountKeys: [] } : raw;
  if (!isWrapped(v) || !consistent(v)) throw new Error(file + " isn't a wrapped.json from this version of aiwrapped. make it again with `npx aiwrapped`.");
  return v;
}

const MANIFEST_FORMAT = "aiwrapped-files/1";
const OWNED_NAME = /^(\d\d-[\w-]+\.png|share\.txt|wrapped\.json|index\.html)$/;
const digest = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

async function regularFile(path: string): Promise<Buffer | null | "foreign"> {
  let st;
  try {
    st = await lstat(path);
  } catch (e) {
    if (isObj(e) && e.code === "ENOENT") return null;
    return "foreign";
  }
  if (st.isSymbolicLink() || !st.isFile()) return "foreign";
  return readFile(path).catch(() => "foreign" as const);
}

type Owned = Map<string, string[]>;

const refuse = (out: string, what: string) => new Error(out + " already has " + what + ". pick an empty folder with --out.");

async function readManifest(out: string): Promise<Owned> {
  const raw = await regularFile(join(out, MANIFEST));
  const owned: Owned = new Map();
  if (raw === null) return owned;
  if (raw === "foreign") throw refuse(out, "a " + MANIFEST + " aiwrapped can't read");
  let v: unknown;
  try {
    v = JSON.parse(raw.toString("utf8"));
  } catch {
    throw refuse(out, "a " + MANIFEST + " aiwrapped can't read");
  }
  if (!isObj(v) || v.format !== MANIFEST_FORMAT || !isObj(v.files)) throw refuse(out, "a " + MANIFEST + " from another version of aiwrapped");
  for (const [name, value] of Object.entries(v.files)) {
    const hashes = typeof value === "string" ? [value] : value;
    if (!OWNED_NAME.test(name) || !Array.isArray(hashes) || hashes.length === 0 || !hashes.every((h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h))) throw refuse(out, "a " + MANIFEST + " aiwrapped didn't write");
    owned.set(name, hashes as string[]);
  }
  return owned;
}

async function stillOurs(out: string, f: string, owned: Owned): Promise<boolean> {
  const cur = await regularFile(join(out, f));
  return cur === null || (cur !== "foreign" && (owned.get(f) ?? []).includes(digest(cur)));
}

async function claimOutput(out: string, files: string[]): Promise<Owned> {
  const owned = await readManifest(out);
  const foreign: string[] = [];
  for (const f of new Set([...files, ...owned.keys()])) if (!(await stillOurs(out, f, owned))) foreign.push(f);
  if (foreign.length > 0) throw refuse(out, "files aiwrapped didn't make, or that changed since (" + foreign.slice(0, 3).join(", ") + (foreign.length > 3 ? ", ..." : "") + ")");
  return owned;
}

const manifestJson = (files: Owned) => JSON.stringify({ format: MANIFEST_FORMAT, files: Object.fromEntries(files) });

async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  const tmp = join(dirname(path), ".aiwrapped-" + randomUUID() + ".tmp");
  try {
    await writeFile(tmp, data, { flag: "wx" });
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}

interface Saved { renderedAt?: number; options?: { roast?: boolean; hideProjects?: boolean } }

async function writeOut(w: Wrapped, out: string, o: { roast: boolean; hideProjects: boolean; now: number; open: boolean }): Promise<string> {
  await mkdir(out, { recursive: true });
  const today = new Clock(w.timeZone).dayOf(w.year, o.now);
  const cards = buildCards(w, { ...o, today });
  log(orange("rendering") + " " + cards.length + " sheets");
  const slides = cards.map((c, i) => {
    const file = String(i + 1).padStart(2, "0") + "-" + c.slug + ".png";
    return { file, title: c.title, png: toPng(c.svg) };
  });
  const squares = [totalCard(w), o.roast ? roastSquare(w) : null]
    .filter((s) => s !== null)
    .map((s) => ({ file: "00-" + s.slug + ".png", title: s.title, png: toPng(s.svg) }));
  const html = join(out, "index.html");
  const post = shareText(w);
  const outputs: [string, string | Uint8Array][] = [
    ...[...squares, ...slides].map((s): [string, Uint8Array] => [s.file, s.png]),
    ["share.txt", post],
    ["wrapped.json", JSON.stringify({ format: FORMAT, ...w, renderedAt: o.now, options: { roast: o.roast, hideProjects: o.hideProjects } }, null, 2)],
    ["index.html", viewer(w, [...slides, ...squares])],
  ];
  const lock = join(out, ".aiwrapped.lock");
  let locked = false;
  const release = (signal: NodeJS.Signals) => {
    if (locked) rmSync(lock, { force: true });
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", release);
  process.on("SIGTERM", release);
  try {
    closeSync(openSync(lock, "wx"));
    locked = true;
  } catch (e) {
    process.off("SIGINT", release);
    process.off("SIGTERM", release);
    if (isObj(e) && e.code === "EEXIST") throw new Error("another aiwrapped run is writing to " + out + ". wait for it, or delete " + lock + " if none is running.");
    throw new Error("couldn't write to " + out + ": " + (e instanceof Error ? e.message : String(e)));
  }
  try {
    const owned = await claimOutput(out, outputs.map(([f]) => f));
    const next: Owned = new Map(outputs.map(([f, data]) => [f, [digest(data)]]));
    const journal: Owned = new Map(owned);
    for (const [f, [h]] of next) journal.set(f, [...new Set([...(owned.get(f) ?? []), h!])]);
    await writeAtomic(join(out, MANIFEST), manifestJson(journal));
    const changed = () => new Error(out + " changed while aiwrapped was writing. run it again, or pick an empty folder with --out.");
    for (const [f, data] of outputs) {
      if (!(await stillOurs(out, f, journal))) throw changed();
      await writeAtomic(join(out, f), data);
    }
    for (const old of owned.keys()) {
      if (next.has(old)) continue;
      if (!(await stillOurs(out, old, journal))) throw changed();
      await rm(join(out, old), { force: true });
    }
    const current = await regularFile(join(out, MANIFEST));
    if (current === null || current === "foreign" || current.toString("utf8") !== manifestJson(journal)) throw changed();
    await writeAtomic(join(out, MANIFEST), manifestJson(next));
  } finally {
    rmSync(lock, { force: true });
    locked = false;
    await new Promise((r) => setTimeout(r, 25));
  }
  log();
  log(orange("done.") + " " + slides.length + " cards + " + squares.length + (squares.length === 1 ? " square" : " squares") + " in " + out);
  log();
  log(dim("ready to post (also in share.txt):"));
  log(post.trimEnd());
  log();
  log(dim("open ") + html);
  if (o.open) openPath(html);
  return html;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      sources: { type: "string" },
      import: { type: "string", multiple: true },
      "claude-dir": { type: "string", multiple: true },
      "codex-dir": { type: "string", multiple: true },
      "cursor-db": { type: "string", multiple: true },
      include: { type: "string", multiple: true },
      year: { type: "string" },
      tz: { type: "string" },
      name: { type: "string" },
      roast: { type: "boolean" },
      "hide-projects": { type: "boolean" },
      out: { type: "string" },
      open: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  const cmd = positionals[0] ?? "make";
  if (values.help || cmd === "help") return void console.log(HELP);
  if (values.version) {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    return void console.log(pkg.version);
  }
  if (cmd === "prompt") return void process.stdout.write(promptText());

  const now = Date.now();
  const timeZone = values.tz ?? localTimeZone();
  const clock = new Clock(timeZone);
  const year = values.year ? Number(values.year) : clock.parts(now).year;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("--year must be a year like 2026");
  const out = resolve(values.out ?? "aiwrapped-" + year);
  const opts = { roast: values.roast ?? false, hideProjects: values["hide-projects"] ?? false, now, open: values.open ?? false };
  const name = values.name?.trim().slice(0, 24) || null;

  log(orange("AI WRAPPED") + dim(" / " + year));

  if (cmd === "render") {
    const file = positionals[1];
    if (!file) throw new Error("usage: aiwrapped render <wrapped.json>");
    const raw: unknown = JSON.parse(await readFile(file, "utf8"));
    const w = asWrapped(raw, file);
    const saved: Saved = isObj(raw) ? { renderedAt: typeof raw.renderedAt === "number" ? raw.renderedAt : undefined, options: isObj(raw.options) ? { roast: raw.options.roast === true, hideProjects: raw.options.hideProjects === true } : undefined } : {};
    const roast = values.roast ?? saved.options?.roast ?? false;
    const base = { ...w, name: name ?? w.name };
    await writeOut(roast ? finish(base, true, saved.renderedAt ?? now) : base, resolve(values.out ?? "aiwrapped-" + w.year), {
      roast,
      hideProjects: values["hide-projects"] ?? saved.options?.hideProjects ?? false,
      now: saved.renderedAt ?? now,
      open: opts.open,
    });
    return;
  }
  if (cmd === "merge") {
    const files = positionals.slice(1);
    if (files.length < 2) throw new Error("usage: aiwrapped merge <a/wrapped.json> <b/wrapped.json> ...");
    const list = await Promise.all(files.map(async (f) => asWrapped(JSON.parse(await readFile(f, "utf8")), f)));
    await writeOut(mergeWrapped(list, { roast: opts.roast, now, name }), resolve(values.out ?? "aiwrapped-" + list[0]!.year + "-merged"), opts);
    return;
  }
  if (cmd === "demo") {
    const c = sampleCollector(year, clock.startOfYear(year), clock.startOfYear(year + 1));
    const w = computeStats(c, SAMPLE_SOURCES, { year, timeZone, name: name ?? "demo", roast: true, now });
    await writeOut(w, resolve(values.out ?? "aiwrapped-demo"), { ...opts, roast: true });
    return;
  }

  const found = await discover({ claudeDirs: values["claude-dir"] ?? [], codexDirs: values["codex-dir"] ?? [], cursorDbs: values["cursor-db"] ?? [], imports: values.import ?? [], homes: values.include ?? [] });
  for (const warning of found.warnings) log(dim(warning));
  if (cmd === "scan") {
    if (values.json) return void console.log(JSON.stringify(found.sources.map(({ id, tool, account, path, files, lastActive }) => ({ id, tool, account: maskAccount(account), path, sessions: files, lastActive: lastActive ? new Date(lastActive).toISOString() : null })), null, 2));
    if (found.sources.length === 0) log("no ai histories found. add exports with --import, or point at a folder with --claude-dir / --codex-dir.");
    for (const s of found.sources) log(orange(s.id.padEnd(15)) + TOOL_LABEL[s.tool].padEnd(13) + comma(s.files).padStart(7) + (s.tool === "chatgpt" || s.tool === "claude-ai" || s.tool === "cursor" ? " chats   " : " logs    ") + dim(maskAccount(s.account)));
    return;
  }
  if (cmd !== "make") throw new Error("unknown command: " + cmd + "\n\n" + HELP);

  const wanted = values.sources?.split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = wanted?.filter((id) => !found.sources.some((s) => s.id === id)) ?? [];
  if (unknown.length > 0) throw new Error("unknown source id: " + unknown.join(", ") + ". run `npx aiwrapped scan` to list ids.");
  const sources = wanted ? found.sources.filter((s) => wanted.includes(s.id) || found.bundles.has(s.id)) : found.sources;
  if (sources.length === 0) throw new Error("nothing to read. run `npx aiwrapped scan`, or add an export with --import.");

  const c = new Collector({ start: clock.startOfYear(year), end: clock.startOfYear(year + 1) });
  await collect(sources, found.bundles, c, (s, done) => {
    if (tty) process.stderr.write("\r" + orange("reading") + " " + TOOL_LABEL[s.tool] + " " + dim(maskAccount(s.account)) + "  " + comma(done) + "/" + comma(s.files) + "   ");
    if (done === s.files) process.stderr.write(tty ? "\n" : orange("read") + " " + TOOL_LABEL[s.tool] + " " + comma(s.files) + "\n");
  });
  const w = computeStats(c, sources, { year, timeZone, name, roast: opts.roast, now });
  if (values.json) console.log(JSON.stringify(w, null, 2));
  if (w.prompts + w.replies === 0) throw new Error("found no messages from " + year + " in those sources.");
  await writeOut(w, out, opts);
}

main().catch((e: unknown) => {
  log(orange("error: ") + (e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
