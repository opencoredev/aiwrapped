#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildCards, totalCard } from "./cards/cards.js";
import { mergeWrapped } from "./merge.js";
import { shareText } from "./share.js";
import { Clock, localTimeZone } from "./clock.js";
import { Collector } from "./collector.js";
import { collect, discover } from "./discover.js";
import { comma } from "./format.js";
import { viewer } from "./html.js";
import { promptText } from "./prompt.js";
import { toPng } from "./render.js";
import { SAMPLE_SOURCES, sampleCollector } from "./sample.js";
import { computeStats, finish, type Wrapped } from "./stats.js";
import { TOOL_LABEL } from "./types.js";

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

const maskAccount = (a: string): string => a.replace(/^([^@\s]{1,2})[^@\s]*@/, "$1***@");

function openPath(p: string): void {
  const [cmd, args] = process.platform === "darwin" ? ["open", [p]] : process.platform === "win32" ? ["explorer.exe", [p]] : ["xdg-open", [p]];
  execFile(cmd, args, (err) => {
    if (err && process.platform !== "win32") log(dim("couldn't open it automatically: " + err.message));
  });
}

const MANIFEST = ".aiwrapped-files.json";

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const nums = (v: unknown, keys: string[]) => isObj(v) && keys.every((k) => typeof v[k] === "number");
const numArr = (v: unknown) => Array.isArray(v) && v.every((n) => typeof n === "number");

function isWrapped(v: unknown): v is Wrapped {
  if (!isObj(v)) return false;
  return (
    typeof v.year === "number" &&
    typeof v.timeZone === "string" &&
    (v.name === null || typeof v.name === "string") &&
    Array.isArray(v.sources) && v.sources.every((x) => isObj(x) && typeof x.label === "string" && typeof x.tool === "string" && typeof x.share === "number") &&
    numArr(v.days) && numArr(v.hours) && numArr(v.weekdays) && numArr(v.months) && numArr(v.activeIndexes) &&
    Array.isArray(v.sessionKeys) && v.sessionKeys.every((k) => typeof k === "string") &&
    nums(v, ["prompts", "agentPrompts", "replies", "sessions", "activeDays", "daysInYear", "peakHour", "lateNight", "weekend", "lateNightPct", "weekendPct", "wordsTyped", "wordsRead", "avgPromptWords", "cost", "costExact", "firstIndex", "lastIndex"]) &&
    nums(v.tokens, ["input", "output", "cacheRead", "cacheWrite", "total"]) &&
    nums(v.code, ["added", "removed", "toolCalls", "shell"]) &&
    nums(v.vibes, ["please", "thanks", "swears", "broken", "caps", "absolutelyRight", "apologies"]) &&
    nums(v.longestStreak, ["days", "from", "to"]) && nums(v.busiestDay, ["index", "count"]) && nums(v.longestSession, ["prompts", "replies"]) &&
    Array.isArray(v.models) && v.models.every((m) => isObj(m) && typeof m.label === "string" && typeof m.replies === "number") &&
    Array.isArray(v.projects) && v.projects.every((p) => isObj(p) && typeof p.name === "string" && typeof p.prompts === "number") &&
    isObj(v.persona) && typeof v.persona.title === "string" && typeof v.persona.line === "string" && Array.isArray(v.persona.traits) &&
    Array.isArray(v.roasts) && v.roasts.every((r) => isObj(r) && typeof r.stat === "string" && typeof r.line === "string")
  );
}

function asWrapped(v: unknown, file: string): Wrapped {
  if (!isWrapped(v)) throw new Error(file + " isn't a wrapped.json from this version of aiwrapped. make it again with `npx aiwrapped`.");
  return v;
}

async function previousFiles(out: string): Promise<string[]> {
  try {
    const v: unknown = JSON.parse(await readFile(join(out, MANIFEST), "utf8"));
    return Array.isArray(v) ? v.filter((f): f is string => typeof f === "string" && /^[\w.-]+\.png$/.test(f)) : [];
  } catch {
    return [];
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
  const square = totalCard(w);
  const squareSlide = { file: "00-" + square.slug + ".png", title: square.title, png: toPng(square.svg) };
  const fresh = [squareSlide, ...slides].map((x) => x.file);
  for (const old of await previousFiles(out)) if (!fresh.includes(old)) await rm(join(out, old), { force: true });
  for (const s of [squareSlide, ...slides]) await writeFile(join(out, s.file), s.png);
  await writeFile(join(out, MANIFEST), JSON.stringify(fresh));
  const post = shareText(w);
  await writeFile(join(out, "share.txt"), post);
  await writeFile(join(out, "wrapped.json"), JSON.stringify({ ...w, renderedAt: o.now, options: { roast: o.roast, hideProjects: o.hideProjects } }, null, 2));
  const html = join(out, "index.html");
  await writeFile(html, viewer(w, [...slides, squareSlide]));
  log();
  log(orange("done.") + " " + slides.length + " cards + 1 square in " + out);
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
    await writeOut(roast && w.roasts.length === 0 ? finish(base, true, saved.renderedAt ?? now) : base, resolve(values.out ?? "aiwrapped-" + w.year), {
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

  const found = await discover({ claudeDirs: values["claude-dir"] ?? [], codexDirs: values["codex-dir"] ?? [], cursorDbs: values["cursor-db"] ?? [], imports: values.import ?? [] });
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
    if (tty) process.stderr.write("\r" + orange("reading") + " " + TOOL_LABEL[s.tool] + " " + dim(s.account) + "  " + comma(done) + "/" + comma(s.files) + "   ");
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
