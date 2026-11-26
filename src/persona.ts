import { dayLabel } from "./clock.js";
import { compact, money } from "./format.js";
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

interface Roast { score: number; text: string }

export function pickRoasts(w: Base): string[] {
  const r: Roast[] = [];
  const add = (score: number, text: string) => {
    if (score > 0) r.push({ score, text });
  };
  const v = w.vibes;
  add(v.absolutelyRight / 20, `your ai told you "you're absolutely right" ${compact(v.absolutelyRight)} times. you were not.`);
  add(v.broken / 15, `you typed some version of "still not working" ${compact(v.broken)} times.`);
  add(v.swears / 25, `you swore at a computer ${compact(v.swears)} times. it did not care.`);
  add(v.caps / 10, `you yelled in all caps ${compact(v.caps)} times.`);
  add(w.lateNightPct / 15, `${w.lateNightPct}% of your prompts came after midnight. go to bed.`);
  add(w.cost / 800, `you burned ${money(w.cost)} of compute at api prices. your landlord would like a word.`);
  if (w.prompts > 100 && w.avgPromptWords > 0 && w.avgPromptWords < 12) add(12 / w.avgPromptWords, `your average prompt was ${w.avgPromptWords} words. "fix it" is not a spec.`);
  if (w.prompts > 200) add(v.please === 0 ? 2 : w.prompts / Math.max(1, v.please) / 80, v.please === 0 ? "you said please zero times. when the robots take over, you go first." : `you said please ${compact(v.please)} times in ${compact(w.prompts)} prompts. noted.`);
  add(w.prompts > 0 ? w.agentPrompts / w.prompts : 0, `your agents messaged each other ${compact(w.agentPrompts)} times. you're middle management now.`);
  add(w.busiestDay.count / 250, `on ${dayLabel(w.year, w.busiestDay.index)} you sent ${compact(w.busiestDay.count)} prompts. what happened.`);
  add(w.longestStreak.days / 30, `${w.longestStreak.days} days in a row. touch grass.`);
  add(w.code.removed > 0 ? w.code.removed / Math.max(1, w.code.added) / 0.6 : 0, `your agents deleted ${compact(w.code.removed)} lines. some of them were yours.`);
  return r.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text)).slice(0, 3).map((x) => x.text);
}
