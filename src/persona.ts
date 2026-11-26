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

export interface Roast { stat: string; line: string }

export function pickRoasts(w: Base): Roast[] {
  const r: (Roast & { score: number })[] = [];
  const add = (score: number, stat: string, line: string) => {
    if (score > 0 && Number.isFinite(score)) r.push({ score, stat, line });
  };
  const v = w.vibes;
  add(v.absolutelyRight / 20, compact(v.absolutelyRight) + "×", 'your ai told you "you\'re absolutely right." you were not.');
  add(v.broken / 15, compact(v.broken) + "×", 'you told your ai some version of "still not working."');
  add(v.swears / 25, compact(v.swears) + "×", "you swore at a computer. it did not care.");
  add(v.caps / 10, compact(v.caps) + "×", "you yelled at it in all caps.");
  add(w.lateNightPct / 15, w.lateNightPct + "%", "of your prompts came after midnight. go to bed.");
  add(w.cost / 5000, money(w.cost), "is roughly what this would cost at api prices. your landlord would like a word.");
  if (w.prompts > 100 && w.avgPromptWords > 0 && w.avgPromptWords < 12) add(12 / w.avgPromptWords, w.avgPromptWords + " words", 'was your average prompt. "fix it" is not a spec.');
  if (w.prompts > 200 && v.please === 0) add(2, "0", "times you said please. when the robots take over, you go first.");
  else if (w.prompts > 200) add(w.prompts / Math.max(1, v.please) / 80, compact(v.please), "pleases in " + compact(w.prompts) + " prompts. noted.");
  add(w.prompts > 0 ? w.agentPrompts / w.prompts : 0, compact(w.agentPrompts), "messages your agents sent each other. you're middle management now.");
  add(w.busiestDay.count / 250, compact(w.busiestDay.count), "prompts on " + dayLabel(w.year, w.busiestDay.index) + ". what happened.");
  if (w.longestStreak.days >= 7) add(w.longestStreak.days / 30, w.longestStreak.days + " days", "in a row. touch grass.");
  add(w.code.removed > 0 ? w.code.removed / Math.max(1, w.code.added) / 0.6 : 0, compact(w.code.removed), "lines your agents deleted. some of them were yours.");
  return r.sort((a, b) => b.score - a.score || a.line.localeCompare(b.line)).slice(0, 3).map(({ stat, line }) => ({ stat, line }));
}
