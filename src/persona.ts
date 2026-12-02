import { dayLabel } from "./clock.js";
import { comma, compact, money } from "./format.js";
import type { Wrapped } from "./stats.js";

export interface Persona { key: string; title: string; line: string; traits: string[] }

type Base = Omit<Wrapped, "persona" | "roasts">;

interface Rule { key: string; title: string; line: string; score: (w: Base, elapsed: number) => number }

const RULES: Rule[] = [
  { key: "night", title: "3am shipper", line: "your best ideas show up after the sane people log off.", score: (w) => w.lateNightPct / 20 },
  { key: "manager", title: "agent manager", line: "you don't prompt. you delegate.", score: (w) => (w.prompts > 0 ? w.agentPrompts / w.prompts / 1.5 : 0) },
  { key: "furnace", title: "token furnace", line: "somewhere a data center fan spins just for you.", score: (w) => w.tokens.total / 1e9 },
  { key: "builder", title: "vibe coder", line: "you ship faster than you can read the diff.", score: (w) => w.code.added / 100_000 },
  { key: "polite", title: "polite menace", line: "please and thank you, every single time.", score: (w) => (w.prompts > 0 ? (w.vibes.please + w.vibes.thanks) / w.prompts / 0.12 : 0) },
  { key: "essay", title: "essayist", line: "your prompts have chapters.", score: (w) => w.avgPromptWords / 70 },
  { key: "terse", title: "one-word prompter", line: "'fix' is a full sentence to you.", score: (w) => (w.prompts > 50 && w.avgPromptWords > 0 ? 6 / w.avgPromptWords : 0) },
  { key: "weekend", title: "weekend warrior", line: "saturdays are for side projects.", score: (w) => w.weekendPct / 40 },
  { key: "daily", title: "daily driver", line: "ai is just part of your day now.", score: (w, elapsed) => (elapsed > 0 ? w.activeDays / elapsed / 0.7 : 0) },
];

export function pickPersona(w: Base, now: number): Persona {
  const elapsed = Math.min(w.daysInYear, Math.max(1, Math.ceil((now - Date.UTC(w.year, 0, 1)) / 86_400_000)));
  const scored = RULES.map((r) => ({ r, s: r.score(w, elapsed) })).sort((a, b) => b.s - a.s || a.r.key.localeCompare(b.r.key));
  const best = scored[0];
  const traits = scored.filter((x) => x.s >= 0.6).slice(1, 4).map((x) => x.r.title);
  if (!best || best.s < 1) return { key: "regular", title: "the regular", line: "steady, curious, always one more question.", traits };
  return { key: best.r.key, title: best.r.title, line: best.r.line, traits };
}

export interface Roast { stat: string; line: string }

/** A candidate finding. `fresh` findings show nowhere else in the story; stale ones repeat a stat another card already shows. */
interface Finding extends Roast { score: number; fresh: boolean }

/** The roast card has room for one lead finding and two follow-ups. */
const ROASTS = 3;

/** Normalizes a stat so "1,015×", "1015" and "1,015 prompts" compare equal on their number and unit. */
const statKey = (s: string): string => s.toLowerCase().replace(/[×,\s]/g, "").replace(/(prompts?|words?|days?)$/, "");

export function seenStats(w: Base): Set<string> {
  const v = w.vibes;
  const nums = [v.please, v.thanks, v.swears, v.absolutelyRight > 0 ? v.absolutelyRight : v.broken, w.busiestDay.count, w.activeDays, w.prompts, w.sessions];
  if (w.cost === 0) nums.push(w.wordsRead);
  const shown = [money(w.cost), w.lateNightPct + "%", String(w.longestStreak.days), ...nums.flatMap((n) => [comma(n), compact(n)])];
  return new Set(shown.map(statKey));
}

/** Every finding, best first: the ones no other card shows, then the repeats. */
function ranked(w: Base): Finding[] {
  const seen = seenStats(w);
  const out: Finding[] = [];
  const add = (score: number, stat: string, line: string) => {
    if (score > 0 && Number.isFinite(score)) out.push({ score, fresh: !seen.has(statKey(stat)), stat, line });
  };
  const v = w.vibes;
  const ls = w.longestSession;
  // The marathon session and the prompt length lead when they are remarkable.
  if (ls.prompts >= 40) add(10 + ls.prompts / 10_000, comma(ls.prompts) + " prompts", "in one single session (" + comma(ls.replies) + " replies). touch grass.");
  if (w.prompts > 20 && w.avgPromptWords >= 120) add(9 + w.avgPromptWords / 10_000, comma(w.avgPromptWords) + " words", "per prompt on average. that's an essay, not a prompt.");
  else if (w.prompts > 100 && w.avgPromptWords > 0 && w.avgPromptWords < 12) add(9 + 1 / w.avgPromptWords, w.avgPromptWords + (w.avgPromptWords === 1 ? " word" : " words"), 'per prompt on average. "fix it" is not a spec.');
  add(w.prompts > 0 ? w.agentPrompts / w.prompts / 0.05 : 0, comma(w.agentPrompts), "prompts your agents sent each other. you're middle management.");
  add(v.apologies / 40, compact(v.apologies) + "×", "your ai apologized to you.");
  add(v.absolutelyRight / 20, compact(v.absolutelyRight) + "×", 'your ai told you "you\'re absolutely right." you were not.');
  if (w.wordsRead >= 10_000) add(w.wordsRead / 1e7, compact(w.wordsRead) + " words", "your ai wrote back to you. you read maybe a tenth.");
  add(w.weekendPct / 25, w.weekendPct + "%", "of your prompts happened on weekends.");
  add(v.caps / 10, compact(v.caps) + "×", "you yelled in all caps.");
  add(w.code.removed > 0 ? w.code.removed / Math.max(1, w.code.added) / 0.6 : 0, compact(w.code.removed), "lines your agents deleted. some of them were yours.");
  if (w.prompts > 200 && v.please === 0) add(2, "0", "times you said please. when the robots take over, you go first.");
  add(v.broken / 15, compact(v.broken) + "×", 'you told your ai some version of "still not working."');
  add(v.swears / 25, compact(v.swears) + "×", "you swore at a computer. it did not care.");
  add(w.cost / 5000, money(w.cost), "is roughly what this would cost at api prices. your landlord would like a word.");
  add(w.lateNightPct / 15, w.lateNightPct + "%", "of your prompts came after midnight. go to bed.");
  add(w.busiestDay.count / 250, compact(w.busiestDay.count), "prompts on " + dayLabel(w.year, w.busiestDay.index) + ". what happened.");
  const byScore = (a: Finding, b: Finding): number => b.score - a.score || a.line.localeCompare(b.line);
  return [...out.filter((f) => f.fresh).sort(byScore), ...out.filter((f) => !f.fresh).sort(byScore)];
}

export function pickRoasts(w: Base): Roast[] {
  return ranked(w).slice(0, ROASTS).map(({ stat, line }) => ({ stat, line }));
}

/**
 * The roasts the card shows: saved roasts that repeat no other card's stat, topped up with fresh findings,
 * and only then the repeats, so an older wrapped.json still reads as new.
 */
export function freshRoasts(w: Base & { roasts: readonly Roast[] }): Roast[] {
  const seen = seenStats(w);
  const out: Roast[] = [];
  const keys = new Set<string>();
  const take = (r: Roast) => {
    if (out.length >= ROASTS || keys.has(statKey(r.stat))) return;
    keys.add(statKey(r.stat));
    out.push({ stat: r.stat, line: r.line });
  };
  const unseen = (r: Roast): boolean => !seen.has(statKey(r.stat));
  w.roasts.filter(unseen).forEach(take);
  ranked(w).filter((f) => f.fresh).forEach(take);
  w.roasts.forEach(take);
  return out;
}
