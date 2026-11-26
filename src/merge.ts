import { accountCountOf, busiestDay, finish, longestStreak, peakOf, sourceLabels, type ModelStat, type Wrapped } from "./stats.js";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const add = (a: number[], b: number[]) => a.map((x, i) => x + (b[i] ?? 0));

export function mergeWrapped(list: Wrapped[], o: { roast: boolean; now: number; name: string | null }): Wrapped {
  const [first] = list;
  if (!first) throw new Error("nothing to merge");
  if (list.some((w) => w.year !== first.year)) throw new Error("every wrapped.json must be from the same year");
  if (list.some((w) => w.timeZone !== first.timeZone)) throw new Error("every wrapped.json must use the same time zone. re-run each machine with --tz " + first.timeZone);
  const seen = new Set<string>();
  for (const w of list) {
    const overlap = w.sessionKeys.filter((k) => seen.has(k)).length;
    if (overlap > 0) throw new Error(overlap + " sessions show up in more than one of those files, so it looks like the same history twice. merge each machine once.");
    for (const k of w.sessionKeys) seen.add(k);
  }
  if (list.some((w) => w.accountKeys.length === 0 && w.accountCount > 0)) throw new Error("one of those wrapped.json files is from an older aiwrapped, so its accounts can't be matched. make it again with `npx aiwrapped` on that machine.");
  const accountKeys = [...new Set(list.flatMap((w) => w.accountKeys))].sort();
  const accountCount = accountCountOf(accountKeys);
  const sources = list.flatMap((w, m) => w.sources.map((s) => ({ ...s, id: "m" + (m + 1) + ":" + s.id })));
  const labels = sourceLabels(sources);
  const prompts = sum(list.map((w) => w.prompts));
  const replies = sum(list.map((w) => w.replies));
  const activity = prompts + replies;
  const days = list.slice(1).reduce((acc, w) => add(acc, w.days), first.days);
  const hours = list.slice(1).reduce((acc, w) => add(acc, w.hours), first.hours);
  const active = [...new Set(list.flatMap((w) => w.activeIndexes))].sort((a, b) => a - b);
  const lateNight = sum(list.map((w) => w.lateNight));
  const weekend = sum(list.map((w) => w.weekend));
  const costExact = sum(list.map((w) => w.costExact));
  const models = new Map<string, ModelStat>();
  for (const m of list.flatMap((w) => w.models)) {
    const cur = models.get(m.label) ?? { ...m, replies: 0, tokens: 0, cost: 0 };
    models.set(m.label, { ...cur, replies: cur.replies + m.replies, tokens: cur.tokens + m.tokens, cost: cur.cost + m.cost });
  }
  const projects = new Map<string, number>();
  for (const p of list.flatMap((w) => w.projects)) projects.set(p.name, (projects.get(p.name) ?? 0) + p.prompts);
  const wordsTyped = sum(list.map((w) => w.wordsTyped));
  const vibeKeys = Object.keys(first.vibes) as (keyof Wrapped["vibes"])[];
  const tokenKeys = Object.keys(first.tokens) as (keyof Wrapped["tokens"])[];
  const codeKeys = Object.keys(first.code) as (keyof Wrapped["code"])[];
  const pick = <T extends Record<string, number>>(keys: (keyof T)[], get: (w: Wrapped) => T) => Object.fromEntries(keys.map((k) => [k, sum(list.map((w) => get(w)[k] as number))])) as T;
  return finish(
    {
      year: first.year,
      name: o.name ?? first.name,
      timeZone: first.timeZone,
      sources: sources
        .map((s) => ({ ...s, label: labels.get(s.id) ?? s.label, share: activity > 0 ? (s.prompts + s.replies) / activity : 0 }))
        .sort((a, b) => b.share - a.share || a.label.localeCompare(b.label)),
      toolCount: new Set(sources.map((s) => s.tool)).size,
      accountCount,
      accountKeys,
      prompts,
      agentPrompts: sum(list.map((w) => w.agentPrompts)),
      replies,
      sessions: sum(list.map((w) => w.sessions)),
      activeDays: active.length,
      activeIndexes: active,
      sessionKeys: [...seen].sort(),
      daysInYear: first.daysInYear,
      days,
      longestStreak: longestStreak(active),
      busiestDay: busiestDay(days),
      hours,
      weekdays: list.slice(1).reduce((acc, w) => add(acc, w.weekdays), first.weekdays),
      months: list.slice(1).reduce((acc, w) => add(acc, w.months), first.months),
      peakHour: peakOf(hours),
      lateNightPct: prompts > 0 ? Math.round((lateNight / prompts) * 100) : 0,
      weekendPct: prompts > 0 ? Math.round((weekend / prompts) * 100) : 0,
      lateNight,
      weekend,
      firstIndex: active[0] ?? 0,
      lastIndex: active[active.length - 1] ?? 0,
      costExact,
      wordsTyped,
      wordsRead: sum(list.map((w) => w.wordsRead)),
      avgPromptWords: prompts > 0 ? Math.round(wordsTyped / prompts) : 0,
      tokens: pick(tokenKeys, (w) => w.tokens),
      cost: Math.round(costExact),
      models: [...models.values()].sort((a, b) => b.replies - a.replies || a.label.localeCompare(b.label)),
      code: pick(codeKeys, (w) => w.code),
      vibes: pick(vibeKeys, (w) => w.vibes),
      projects: [...projects.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 50).map(([name, n]) => ({ name, prompts: n })),
      longestSession: list.map((w) => w.longestSession).reduce((a, b) => (b.prompts + b.replies > a.prompts + a.replies ? b : a)),
    },
    o.roast,
    o.now,
  );
}
