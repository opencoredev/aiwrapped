import { Collector } from "./collector.js";
import { seeded } from "./cards/svg.js";
import type { Source } from "./types.js";

export const SAMPLE_SOURCES: Source[] = [
  { id: "claude-code", tool: "claude-code", account: "sample", email: "you@home.dev", path: "sample", files: 0, lastActive: null },
  { id: "claude-code-2", tool: "claude-code", account: "sample-work", email: "you@work.dev", path: "sample", files: 0, lastActive: null },
  { id: "codex", tool: "codex", account: "sample", path: "sample", files: 0, lastActive: null },
  { id: "cursor", tool: "cursor", account: "sample", path: "sample", files: 0, lastActive: null },
  { id: "chatgpt", tool: "chatgpt", account: "sample", path: "sample", files: 0, lastActive: null },
];

const PROJECTS = ["side-quest", "landing-v3", "dotfiles", "api", "thesis-notes"];
const SAMPLE_PROMPTS = [
  "can you fix the build please",
  "why is this still not working",
  "ok now make it faster",
  "thanks, ship it",
  "wtf did you just delete",
  "write tests for the parser and run them",
  "explain this error to me like i'm five",
];

export function sampleCollector(year: number, start: number, end: number): Collector {
  const c = new Collector({ start, end });
  const r = seeded(year * 7 + 1);
  const weights = [0.42, 0.12, 0.26, 0.12, 0.08];
  const models = ["claude-opus-4-5", "claude-sonnet-4-5", "gpt-5.1-codex", "claude-sonnet-4-5", "gpt-5.1"];
  for (let day = 0; day < 334; day++) {
    if (r() < 0.32 && day % 7 !== 3) continue;
    const n = Math.floor(r() * r() * 70) + 2;
    for (let k = 0; k < n; k++) {
      const pick = r();
      let si = 0;
      for (let acc = weights[0]!; pick > acc && si < weights.length - 1; acc += weights[++si]!);
      const src = SAMPLE_SOURCES[si]!;
      const hour = r() < 0.2 ? Math.floor(r() * 4) : 9 + Math.floor(r() * 14);
      const ts = start + day * 86_400_000 + hour * 3_600_000 + Math.floor(r() * 3_600_000);
      const session = src.id + ":" + day + ":" + Math.floor(k / 9);
      const project = src.tool === "chatgpt" ? null : PROJECTS[Math.floor(r() * r() * PROJECTS.length)]!;
      const text = SAMPLE_PROMPTS[Math.floor(r() * SAMPLE_PROMPTS.length)]! + " " + "word ".repeat(Math.floor(r() * 40));
      c.message(src, { ts, session, role: "user", byAgent: false, text, project });
      const replies = 1 + Math.floor(r() * 6);
      for (let j = 0; j < replies; j++) {
        const reply = j === 0 && r() < 0.04 ? "You're absolutely right, let me fix that." : "done. " + "word ".repeat(Math.floor(r() * 120));
        c.message(src, { ts: ts + 1000 * (j + 1), session, role: "assistant", byAgent: false, text: reply, model: models[si]!, project });
        c.addUsage(src, { ts: ts + 1000 * (j + 1), model: models[si]!, input: 2_000 + Math.floor(r() * 6_000), output: 300 + Math.floor(r() * 1_500), cacheRead: src.tool === "chatgpt" ? 0 : 20_000 + Math.floor(r() * 90_000), cacheWrite: Math.floor(r() * 3_000) });
        if (src.tool !== "chatgpt" && r() < 0.5) {
          c.tool(src, ts + 1500, r() < 0.6);
          if (r() < 0.4) c.edit(src, ts + 1500, Math.floor(r() * 60), Math.floor(r() * 20));
        }
      }
    }
  }
  return c;
}
