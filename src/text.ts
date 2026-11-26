import type { TextCounts } from "./types.js";

const count = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;

const PLEASE = /\b(please|pls|plz)\b/gi;
const THANKS = /\b(thanks|thank you|thx|ty)\b/gi;
const SWEARS = /\b(wtf|fuck\w*|shit\w*|damn\w*|bullshit|crap)\b/gi;
const BROKEN = /(still (broken|not working|doesn'?t work|fails?)|(doesn'?t|does not|isn'?t|is not) working|(it'?s|its) broken)/gi;
const RIGHT = /you'?re (absolutely|totally|completely) right/gi;
const SORRY = /\b(i apologi[sz]e|my apologies|sorry about that|sorry for)\b/gi;

export function analyze(text: string, role: "user" | "assistant"): TextCounts {
  const words = text.split(/\s+/).filter(Boolean).length;
  if (role === "assistant") {
    return { words, please: 0, thanks: 0, swears: 0, broken: 0, caps: 0, absolutelyRight: count(text, RIGHT), apologies: count(text, SORRY) };
  }
  const letters = text.replace(/[^A-Za-z]/g, "");
  const caps = words >= 3 && letters.length >= 10 && letters === letters.toUpperCase() ? 1 : 0;
  return { words, please: count(text, PLEASE), thanks: count(text, THANKS), swears: count(text, SWEARS), broken: count(text, BROKEN), caps, absolutelyRight: 0, apologies: 0 };
}

const INJECTED = [
  "<command-", "<local-command", "Caveat:", "<system-reminder>", "[Request interrupted", "<user_instructions>",
  "<environment_context>", "<permissions", "<skills_instructions>", "<INSTRUCTIONS>", "# AGENTS.md instructions",
  "<user_shell_command>", "<turn_aborted>", "<subagent_notification>", "This session is being continued from a previous conversation",
];

export const isInjected = (text: string): boolean => {
  const t = text.trimStart();
  return t.length === 0 || INJECTED.some((p) => t.startsWith(p));
};

const AGENT_SENT = /^\[[^\]]{0,200}\bagent\b[^\]]{0,200}\bnot the user\b[^\]]*\]/i;

export const isAgentSent = (text: string): boolean => AGENT_SENT.test(text.trimStart());

export function countPatchLines(patch: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("***")) continue;
    if (line.startsWith("+")) added++;
    else if (line.startsWith("-")) removed++;
  }
  return { added, removed };
}

export const lineCount = (s: unknown): number => (typeof s === "string" && s.length > 0 ? s.split("\n").length : 0);
