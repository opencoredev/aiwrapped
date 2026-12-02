import { createHash } from "node:crypto";
import { Clock, dayIndex, daysInYear } from "./clock.js";
import type { Collector } from "./collector.js";
import { costOf, modelLabel } from "./pricing.js";
import { pickPersona, pickRoasts, type Persona, type Roast } from "./persona.js";
import { TOOL_LABEL, type Source, type ToolKind } from "./types.js";

export interface SourceStat { id: string; tool: ToolKind; label: string; prompts: number; replies: number; share: number }
export interface ModelStat { model: string; label: string; replies: number; tokens: number; cost: number }

export interface Wrapped {
  year: number;
  name: string | null;
  timeZone: string;
  sources: SourceStat[];
  toolCount: number;
  accountCount: number;
  accountKeys: string[];
  prompts: number;
  agentPrompts: number;
  replies: number;
  sessions: number;
  activeDays: number;
  activeIndexes: number[];
  sessionKeys: string[];
  daysInYear: number;
  days: number[];
  longestStreak: { days: number; from: number; to: number };
  busiestDay: { index: number; count: number };
  hours: number[];
  weekdays: number[];
  months: number[];
  peakHour: number;
  lateNightPct: number;
  weekendPct: number;
  lateNight: number;
  weekend: number;
  firstIndex: number;
  lastIndex: number;
  costExact: number;
  wordsTyped: number;
  wordsRead: number;
  avgPromptWords: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  cost: number;
  models: ModelStat[];
  code: { added: number; removed: number; toolCalls: number; shell: number };
  vibes: { please: number; thanks: number; swears: number; broken: number; caps: number; absolutelyRight: number; apologies: number };
  projects: { name: string; prompts: number }[];
  longestSession: { prompts: number; replies: number };
  persona: Persona;
  roasts: Roast[];
}

/** Parent folders that hold projects rather than being one: a cwd of ~/projects names no project. */
const GENERIC_FOLDER = /^(projects?|code|repos?|workspaces?|work|src|dev|desktop|downloads|documents|home|users)$/i;

export const isGenericFolder = (name: string): boolean => GENERIC_FOLDER.test(name);

export function cleanProject(name: string): string | null {
  const n = name
    .replace(/^\d{4}-\d{2}-\d{2}[-_]?/, "")
    .replace(/[-_]?[0-9a-f]{8,}$/i, "")
    .replace(/[-_]?[0-9a-f]{6,}(?=$)/i, "")
    .replace(/^(t3|tmp|temp|scratch|worktree|wt)$/i, "")
    .replace(/^https?-.*/i, "");
  if (n.length < 2 || /^[0-9a-f-]+$/i.test(n) || n === basenameOfHome || isGenericFolder(n)) return null;
  return n.length > 40 ? n.slice(0, 40) : n;
}

const basenameOfHome = (process.env.HOME ?? process.env.USERPROFILE ?? "").split(/[\\/]/).pop() ?? "";

export function sessionKey(session: string, sources: { id: string; tool: ToolKind }[]): string {
  const src = sources.find((s) => session.startsWith(s.id + ":"));
  const raw = src ? src.tool + ":" + session.slice(src.id.length + 1) : session;
  return createHash("sha256").update(raw).digest("hex").slice(0, 12);
}

export function longestStreak(sortedDays: number[]): { days: number; from: number; to: number } {
  let streak = { days: 0, from: 0, to: 0 };
  let run = { days: 0, from: 0 };
  let last = -2;
  for (const d of sortedDays) {
    run = d === last + 1 ? { days: run.days + 1, from: run.from } : { days: 1, from: d };
    if (run.days > streak.days) streak = { days: run.days, from: run.from, to: d };
    last = d;
  }
  return streak;
}

export function busiestDay(days: number[]): { index: number; count: number } {
  let busiest = { index: 0, count: 0 };
  days.forEach((n, i) => {
    if (n > busiest.count) busiest = { index: i, count: n };
  });
  return busiest;
}

export const peakOf = (hours: number[]): number => hours.reduce((best, n, h) => (n > (hours[best] ?? 0) ? h : best), 0);

export function sourceLabels(sources: { id: string; tool: ToolKind }[]): Map<string, string> {
  const byTool = new Map<ToolKind, string[]>();
  for (const s of sources) byTool.set(s.tool, [...(byTool.get(s.tool) ?? []), s.id]);
  const out = new Map<string, string>();
  for (const [tool, ids] of byTool) ids.forEach((id, i) => out.set(id, TOOL_LABEL[tool] + (ids.length > 1 ? " #" + (i + 1) : "")));
  return out;
}

export const accountKey = (tool: ToolKind, email: string | undefined): string =>
  tool + ":" + (email ? createHash("sha256").update("aiwrapped-account\0" + tool + "\0" + email.toLowerCase()).digest("hex").slice(0, 12) : "?");

export const ACCOUNT_KEY = /^(claude-code|codex|cursor|chatgpt|claude-ai|vibe):([0-9a-f]{12}|\?)$/;

export function accountCountOf(keys: string[]): number {
  const known = new Set(keys.filter((k) => !k.endsWith(":?")));
  const toolsKnown = new Set([...known].map((k) => k.split(":")[0]));
  return known.size + new Set(keys.filter((k) => k.endsWith(":?") && !toolsKnown.has(k.split(":")[0]))).size;
}

const top = <K>(m: Map<K, number>): [K, number][] => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
const inc = <K>(m: Map<K, number>, k: K, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

export function computeStats(c: Collector, sources: Source[], opts: { year: number; timeZone: string; name: string | null; roast: boolean; now: number }): Wrapped {
  const clock = new Clock(opts.timeZone);
  const total = daysInYear(opts.year);
  const days = new Array<number>(total).fill(0);
  const hours = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  const months = new Array<number>(12).fill(0);
  const active = new Set<number>();
  const promptsBySource = new Map<string, number>();
  const repliesBySource = new Map<string, number>();
  const sessions = new Map<string, { prompts: number; replies: number }>();
  const projects = new Map<string, number>();
  const modelReplies = new Map<string, number>();
  const vibes = { please: 0, thanks: 0, swears: 0, broken: 0, caps: 0, absolutelyRight: 0, apologies: 0 };
  let prompts = 0;
  let agentPrompts = 0;
  let replies = 0;
  let wordsTyped = 0;
  let wordsRead = 0;
  let lateNight = 0;
  let weekend = 0;

  const canonical = new Map<string, string>();
  const keyOf = (session: string): string => {
    const k = canonical.get(session) ?? sessionKey(session, sources);
    canonical.set(session, k);
    return k;
  };
  for (const m of c.messages) {
    const p = clock.parts(m.ts);
    if (p.year !== opts.year) continue;
    const di = dayIndex(opts.year, p);
    active.add(di);
    vibes.absolutelyRight += m.absolutelyRight;
    vibes.apologies += m.apologies;
    if (m.role === "assistant") {
      wordsRead += m.words;
      if (!m.counted) continue;
      replies++;
      inc(repliesBySource, m.sourceId);
      if (m.model) inc(modelReplies, m.model);
      const s = sessions.get(keyOf(m.session)) ?? { prompts: 0, replies: 0 };
      s.replies++;
      sessions.set(keyOf(m.session), s);
      continue;
    }
    if (m.byAgent) {
      agentPrompts++;
      continue;
    }
    prompts++;
    wordsTyped += m.words;
    vibes.please += m.please;
    vibes.thanks += m.thanks;
    vibes.swears += m.swears;
    vibes.broken += m.broken;
    vibes.caps += m.caps;
    days[di] = (days[di] ?? 0) + 1;
    hours[p.hour] = (hours[p.hour] ?? 0) + 1;
    weekdays[p.weekday] = (weekdays[p.weekday] ?? 0) + 1;
    months[p.month - 1] = (months[p.month - 1] ?? 0) + 1;
    if (p.hour < 5) lateNight++;
    if (p.weekday >= 5) weekend++;
    inc(promptsBySource, m.sourceId);
    const proj = m.project ? cleanProject(m.project) : null;
    if (proj) inc(projects, proj);
    const s = sessions.get(keyOf(m.session)) ?? { prompts: 0, replies: 0 };
    s.prompts++;
    sessions.set(keyOf(m.session), s);
  }

  const sortedDays = [...active].sort((a, b) => a - b);
  const streak = longestStreak(sortedDays);
  const busiest = busiestDay(days);

  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const modelTokens = new Map<string, { tokens: number; cost: number }>();
  let cost = 0;
  for (const u of c.usage) {
    if (clock.parts(u.ts).year !== opts.year) continue;
    tokens.input += u.input;
    tokens.output += u.output;
    tokens.cacheRead += u.cacheRead;
    tokens.cacheWrite += u.cacheWrite;
    const t = u.input + u.output + u.cacheRead + u.cacheWrite;
    const usd = costOf(u.model, u);
    cost += usd;
    const cur = modelTokens.get(u.model) ?? { tokens: 0, cost: 0 };
    modelTokens.set(u.model, { tokens: cur.tokens + t, cost: cur.cost + usd });
  }
  tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;

  const modelMap = new Map<string, ModelStat>();
  for (const name of new Set([...modelReplies.keys(), ...modelTokens.keys()])) {
    const label = modelLabel(name);
    const cur = modelMap.get(label) ?? { model: name, label, replies: 0, tokens: 0, cost: 0 };
    cur.replies += modelReplies.get(name) ?? 0;
    cur.tokens += modelTokens.get(name)?.tokens ?? 0;
    cur.cost += modelTokens.get(name)?.cost ?? 0;
    modelMap.set(label, cur);
  }
  const models = [...modelMap.values()].sort((a, b) => b.replies - a.replies || b.tokens - a.tokens || a.label.localeCompare(b.label));

  const code = { added: 0, removed: 0, toolCalls: 0, shell: 0 };
  for (const e of c.edits) {
    if (clock.parts(e.ts).year !== opts.year) continue;
    code.added += e.added;
    code.removed += e.removed;
  }
  for (const t of c.toolCalls) {
    if (clock.parts(t.ts).year !== opts.year) continue;
    code.toolCalls++;
    if (t.shell) code.shell++;
  }

  const labels = sourceLabels(sources);
  const activity = prompts + replies;
  const sourceStats = sources
    .map((s) => {
      const pr = promptsBySource.get(s.id) ?? 0;
      const re = repliesBySource.get(s.id) ?? 0;
      return { id: s.id, tool: s.tool, label: labels.get(s.id) ?? s.id, prompts: pr, replies: re, share: activity > 0 ? (pr + re) / activity : 0 };
    })
    .filter((s) => s.prompts + s.replies > 0)
    .sort((a, b) => b.share - a.share || a.label.localeCompare(b.label));

  const used = new Set(sourceStats.map((s) => s.id));
  const accountKeys = [...new Set(sources.filter((s) => used.has(s.id) || c.present.has(s.id)).map((s) => accountKey(s.tool, s.email)))].sort();

  let longest = { prompts: 0, replies: 0 };
  for (const s of [...sessions.values()]) if (s.prompts + s.replies > longest.prompts + longest.replies) longest = s;

  const peakHour = peakOf(hours);

  const w: Omit<Wrapped, "persona" | "roasts"> = {
    year: opts.year,
    name: opts.name,
    timeZone: opts.timeZone,
    sources: sourceStats,
    toolCount: new Set(sourceStats.map((s) => s.tool)).size,
    accountCount: accountCountOf(accountKeys),
    accountKeys,
    prompts,
    agentPrompts,
    replies,
    sessions: sessions.size,
    activeDays: active.size,
    activeIndexes: sortedDays,
    sessionKeys: [...sessions.keys()].sort(),
    daysInYear: total,
    days,
    longestStreak: streak,
    busiestDay: busiest,
    hours,
    weekdays,
    months,
    peakHour,
    lateNightPct: prompts > 0 ? Math.round((lateNight / prompts) * 100) : 0,
    weekendPct: prompts > 0 ? Math.round((weekend / prompts) * 100) : 0,
    lateNight,
    weekend,
    firstIndex: sortedDays[0] ?? 0,
    lastIndex: sortedDays[sortedDays.length - 1] ?? 0,
    costExact: cost,
    wordsTyped,
    wordsRead,
    avgPromptWords: prompts > 0 ? Math.round(wordsTyped / prompts) : 0,
    tokens,
    cost: Math.round(cost),
    models,
    code,
    vibes,
    projects: top(projects).slice(0, 50).map(([name, n]) => ({ name, prompts: n })),
    longestSession: longest,
  };
  return finish(w, opts.roast, opts.now);
}

export type WrappedBase = Omit<Wrapped, "persona" | "roasts">;

export const finish = (w: WrappedBase, roast: boolean, now: number): Wrapped => ({ ...w, persona: pickPersona(w, now), roasts: roast ? pickRoasts(w) : [] });
