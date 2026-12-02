import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { strToU8, zipSync } from "fflate";
import { Resvg } from "@resvg/resvg-js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PALETTE, buildCards, promptSeries, roastSquare, totalCard } from "./cards/cards.js";
import { APPLE_EMOJI_FONT, EMOJI, EMOJI_DIR, bufferReader, emojiFontSource, emojiUrl, extractSbixPngs, isWellFormedPng, resetEmojiCache } from "./cards/emoji.js";
import { covers, measure } from "./cards/fonts.js";
import { doc, text } from "./cards/svg.js";
import { shareText } from "./share.js";
import { Clock } from "./clock.js";
import { Collector } from "./collector.js";
import { collect, discover } from "./discover.js";
import { rasterize, toPng } from "./render.js";
import { cleanProject, computeStats, finish, type Wrapped } from "./stats.js";
import { analyze, countPatchLines, isInjected, lineCount, projectName } from "./text.js";
import { mergeWrapped } from "./merge.js";
import { viewer } from "./html.js";
import { writeOut } from "./output.js";
import { beatDurations, cutLength, makeVideo, pickBeats } from "./video.js";
import { codexCopies, flushCodex, readCodex } from "./sources/codex.js";
import { readClaudeCode } from "./sources/claude-code.js";
import { readCursor } from "./sources/cursor.js";
import type { Source } from "./types.js";

const base = process.env.TMPDIR ?? join(process.cwd(), ".tmp");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "aiwrapped-test-"));
const home = join(root, "home");
const realHome = process.env.HOME;
const TZ = "America/New_York";
const clock = new Clock(TZ);
const window = { start: clock.startOfYear(2026), end: clock.startOfYear(2027) };
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

/** Embedded emoji PNGs are base64 and can spell "NaN" by chance; remove exactly those known payloads so nothing else gets masked. */
function stripEmbeddedPngs(svg: string): string {
  let out = svg;
  for (const key of EMOJI) out = out.replaceAll(emojiUrl(key), "");
  return out;
}

function writeClaude(dir: string, session: string, rows: unknown[]) {
  const p = join(dir, "projects", "-home-me-code-app");
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, session + ".jsonl"), jsonl(rows));
}

beforeAll(() => {
  mkdirSync(home, { recursive: true });
  process.env.HOME = home;
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CODEX_HOME;
  delete process.env.VIBE_HOME;
  const cwd = "/home/me/code/app";
  writeClaude(join(home, ".claude"), "s1", [
    { type: "user", uuid: "u1", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:00Z", message: { role: "user", content: "please fix the login bug, it's still not working wtf" } },
    { type: "user", uuid: "u2", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:05Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } },
    { type: "user", uuid: "u3", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:06Z", isMeta: true, message: { role: "user", content: "meta" } },
    { type: "user", uuid: "u4", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:07Z", message: { role: "user", content: "<command-name>/clear</command-name>" } },
    { type: "assistant", uuid: "a1", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:10Z", message: { id: "m1", model: "claude-opus-4-5", role: "assistant", content: [{ type: "thinking", thinking: "x" }], usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10 } } },
    { type: "assistant", uuid: "a2", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:11Z", message: { id: "m1", model: "claude-opus-4-5", role: "assistant", content: [{ type: "text", text: "You're absolutely right." }], usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10 } } },
    { type: "assistant", uuid: "a3", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:12Z", message: { id: "m2", model: "claude-opus-4-5", role: "assistant", content: [{ type: "tool_use", name: "Write", input: { file_path: "a.ts", content: "a\nb\nc" } }, { type: "tool_use", name: "Edit", input: { old_string: "x", new_string: "y\nz" } }, { type: "tool_use", name: "Bash", input: { command: "ls" } }], usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: "user", uuid: "u5", sessionId: "s1", cwd, isSidechain: true, timestamp: "2026-03-02T04:00:00Z", message: { role: "user", content: "subagent task" } },
    { type: "user", uuid: "u6", sessionId: "s1", cwd, timestamp: "2025-12-31T12:00:00Z", message: { role: "user", content: "last year" } },
  ]);
  writeClaude(join(home, ".claude"), "s1-copy", [{ type: "user", uuid: "u1", sessionId: "s1", cwd, timestamp: "2026-03-01T15:00:00Z", message: { role: "user", content: "please fix the login bug, it's still not working wtf" } }]);
  writeClaude(join(home, ".claude-work"), "w1", [
    { type: "user", uuid: "w-u1", sessionId: "w1", cwd: "/x/work-api", timestamp: "2026-03-02T14:00:00Z", message: { role: "user", content: "thanks" } },
    { type: "user", uuid: "w-u2", sessionId: "w1", cwd: "/x/work-api", timestamp: "2026-03-03T14:00:00Z", message: { role: "user", content: [{ type: "text", text: "[T3 Code: the agent in thread X sent this message, not the user.] do it" }] } },
  ]);
  writeFileSync(join(home, ".claude-work", ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "me@work.dev" } }));

  const cx = join(home, ".codex", "sessions", "2026", "04", "01");
  mkdirSync(cx, { recursive: true });
  const codexRows = (id: string, source: string) => [
    { timestamp: "2026-04-01T13:00:00Z", type: "session_meta", payload: { id, cwd: "/home/me/code/cli", thread_source: source } },
    { timestamp: "2026-04-01T13:00:01Z", type: "turn_context", payload: { model: "gpt-5.1-codex" } },
    { timestamp: "2026-04-01T13:00:02Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } },
    { timestamp: "2026-04-01T13:00:03Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "add a flag please" }] } },
    { timestamp: "2026-04-01T13:00:03Z", type: "event_msg", payload: { type: "user_message", message: "add a flag please" } },
    { timestamp: "2026-04-01T13:00:04Z", type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: a.ts\n@@\n-old\n+new\n+more\n*** End Patch" } },
    { timestamp: "2026-04-01T13:00:05Z", type: "response_item", payload: { type: "function_call", name: "shell", arguments: "{\"command\":[\"ls\"]}" } },
    { timestamp: "2026-04-01T13:00:06Z", type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 100 } } } },
    { timestamp: "2026-04-01T13:00:07Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] } },
    { timestamp: "2026-04-01T13:00:08Z", type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1500, cached_input_tokens: 1000, output_tokens: 150 } } } },
  ];
  writeFileSync(join(cx, "rollout-2026-04-01T13-00-00-aaa.jsonl"), jsonl(codexRows("cx1", "user")));
  writeFileSync(join(cx, "rollout-2026-04-01T13-00-00-dup.jsonl"), jsonl(codexRows("cx1", "user")));
  writeFileSync(join(cx, "rollout-2026-04-01T14-00-00-sub.jsonl"), jsonl(codexRows("cx2", "subagent")));

  const cursorDir = join(home, ".config", "Cursor", "User", "globalStorage");
  mkdirSync(cursorDir, { recursive: true });
  const db = new DatabaseSync(join(cursorDir, "state.vscdb"));
  db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
  const put = db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)");
  put.run("composerData:c1", JSON.stringify({ composerId: "c1", createdAt: Date.parse("2026-05-05T16:00:00Z"), fullConversationHeadersOnly: [{ bubbleId: "b1", type: 1 }, { bubbleId: "b2", type: 2 }] }));
  put.run("bubbleId:c1:b1", JSON.stringify({ type: 1, text: "make the button blue pls" }));
  put.run("bubbleId:c1:b2", JSON.stringify({ type: 2, text: "Done.", modelInfo: { modelName: "claude-4.5-sonnet" }, tokenCount: { inputTokens: 500, outputTokens: 20 } }));
  db.close();

  const vibeSession = (id: string, withMeta: boolean, chunkEntries: unknown[], journalRows: unknown[]) => {
    const dir = join(home, ".vibe", "logs", "session", "unified", id);
    mkdirSync(join(dir, "chunks"), { recursive: true });
    mkdirSync(join(dir, "journal"), { recursive: true });
    if (withMeta) writeFileSync(join(dir, "meta.json"), JSON.stringify({
      session_id: id,
      parent_session_id: null,
      start_time: "2026-04-02T10:00:00.000+00:00",
      username: "thomas",
      environment: { working_directory: "/home/me/code/vibe-app" },
      config: { active_model: "mistral-large-4-0" },
    }));
    writeFileSync(join(dir, "chunks", "aaa.json"), JSON.stringify(chunkEntries));
    writeFileSync(join(dir, "chunks", "bbb.json"), JSON.stringify(chunkEntries.slice(0, 1)));
    writeFileSync(join(dir, "journal", "0000000000000001.jsonl"), jsonl(journalRows));
  };
  const vb = (id: string, role: string, text: string, ts: string) => ({ id, type: "message", role, source: role === "user" ? "turn_start" : "harness", createdAt: Date.parse(ts), content: [{ type: "text", text }] });
  vibeSession("vibe-1", true, [
    vb("rs-1", "user", "add a flag please", "2026-04-02T10:00:01Z"),
    { id: "effect-1", type: "effect", createdAt: Date.parse("2026-04-02T10:00:03Z"), detail: { kind: "tool", toolName: "file_system.bash", input: { command: "ls" } } },
    { id: "effect-2", type: "effect", createdAt: Date.parse("2026-04-02T10:00:04Z"), detail: { kind: "tool", toolName: "file_system.edit", input: { file_path: "a.ts", old_string: "a\nb", new_string: "a\nc\nd" } } },
    { id: "effect-3", type: "effect", createdAt: Date.parse("2026-04-02T10:00:04Z"), detail: { kind: "tool", toolName: "file_system.write_file", input: { path: "b.ts", content: "x\ny\nz\n" } } },
    vb("assistant-1", "assistant", "done", "2026-04-02T10:00:05Z"),
    vb("rs-2", "user", "<system-reminder>injected</system-reminder>", "2026-04-02T10:00:06Z"),
    vb("rs-3", "user", "last year", "2025-12-31T12:00:00Z"),
  ], [
    { sequence: 1, type: "projection_delta", payload: { delta: [{ op: "append_entry", entry: { id: "rs-1", createdAt: Date.parse("2026-04-02T10:00:01Z") } }] } },
    { sequence: 2, type: "action_result", payload: { result: { type: "completion_succeeded", result: { usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 100, cache_write_tokens: 0 } } } } },
    { sequence: 3, type: "action_result", payload: { result: { type: "completion_succeeded", result: { usage: { input_tokens: 1500, cached_input_tokens: 1000, output_tokens: 150, cache_write_tokens: 20 } } } } },
  ]);
  // A second journal file continues the same cumulative totals: deltas must not restart.
  writeFileSync(join(home, ".vibe", "logs", "session", "unified", "vibe-1", "journal", "0000000000000002.jsonl"), jsonl([
    { sequence: 4, type: "action_result", payload: { result: { type: "completion_succeeded", result: { usage: { input_tokens: 2000, cached_input_tokens: 1200, output_tokens: 200, cache_write_tokens: 30 } } } } },
  ]));
  vibeSession("child-vibe", false, [
    vb("rs-c1", "user", "subagent task", "2026-04-02T11:00:00Z"),
  ], []);

  const zip = zipSync({
    "conversations.json": strToU8(JSON.stringify([{ id: "g1", create_time: Date.parse("2026-06-10T18:00:00Z") / 1000, mapping: {
      a: { message: null },
      b: { message: { author: { role: "system" }, content: { content_type: "text", parts: ["sys"] }, create_time: null } },
      c: { message: { author: { role: "user" }, content: { content_type: "text", parts: ["thank you so much"] }, create_time: Date.parse("2026-06-10T18:00:00Z") / 1000 } },
      d: { message: { author: { role: "assistant" }, content: { content_type: "text", parts: ["sure"] }, create_time: Date.parse("2026-06-10T18:00:05Z") / 1000, metadata: { model_slug: "gpt-4o" } } },
    } }])),
    "user.json": strToU8(JSON.stringify({ email: "me@chat.dev" })),
  });
  writeFileSync(join(root, "chatgpt.zip"), zip);
  mkdirSync(join(root, "claude-export"), { recursive: true });
  writeFileSync(join(root, "claude-export", "conversations.json"), JSON.stringify([{ uuid: "k1", name: "x", created_at: "2026-07-01T12:00:00Z", chat_messages: [
    { sender: "human", text: "explain monads", content: [{ type: "text", text: "explain monads" }], created_at: "2026-07-01T12:00:00Z" },
    { sender: "assistant", text: "Sure.", content: [{ type: "text", text: "Sure." }], created_at: "2026-07-01T12:00:09Z" },
  ] }]));
});

afterAll(() => {
  process.env.HOME = realHome;
  rmSync(root, { recursive: true, force: true });
});

const ffmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

async function run(ids?: string[]) {
  const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], vibeDirs: [], imports: [join(root, "chatgpt.zip"), join(root, "claude-export")], homes: [] });
  const sources = ids ? found.sources.filter((s) => ids.includes(s.id)) : found.sources;
  const c = new Collector(window);
  await collect(sources, found.bundles, c, () => {});
  return { found, c, w: computeStats(c, sources, { year: 2026, timeZone: TZ, name: "tester", roast: true, now: Date.parse("2026-12-01T00:00:00Z") }) };
}

describe("text", () => {
  it("counts manners and frustration", () => {
    const t = analyze("please fix it, thanks. still not working wtf", "user");
    expect([t.please, t.thanks, t.broken, t.swears, t.words]).toEqual([1, 1, 1, 1, 8]);
    expect(analyze("You're absolutely right! I apologize.", "assistant")).toMatchObject({ absolutelyRight: 1, apologies: 1 });
  });
  it("counts patch lines, including content that starts with ++ or --", () => expect(countPatchLines("*** Begin Patch\n*** Update File: a\n+++ a\n--- b\n+x\n-y\n+z")).toEqual({ added: 3, removed: 2 }));
  it("counts a trailing newline as a terminator", () => expect(lineCount("a\nb\n")).toBe(2));
  it("keeps windows project names short", () => expect(projectName("C:\\Users\\sample\\repo")).toBe("repo"));
  it("keeps ordinary prompts that start with Caveat", () => expect(isInjected("Caveat: this might be slow")).toBe(false));
  it("cleans scratch project names", () => {
    expect(cleanProject("2026-11-12-hill-climb-council-11ee2f13")).toBe("hill-climb-council");
    expect(cleanProject("t3-54b63e5e")).toBeNull();
    expect(cleanProject("posttr")).toBe("posttr");
    // Parent folders that hold projects are not projects.
    for (const generic of ["projects", "Projects", "code", "repos", "workspace", "src", "Desktop", "Downloads"]) expect(cleanProject(generic), generic).toBeNull();
    expect(cleanProject("projects-api")).toBe("projects-api");
  });
});

describe("discovery", () => {
  it("finds every tool and every account", async () => {
    const { found } = await run();
    expect(found.sources.map((s) => s.id)).toEqual(["claude-code", "claude-code-2", "codex", "cursor", "vibe", "chatgpt", "claude-ai"]);
    expect(found.sources.find((s) => s.id === "claude-code-2")?.account).toBe("me@work.dev");
    expect(found.sources.find((s) => s.id === "chatgpt")?.account).toBe("me@chat.dev");
  });
});

describe("parsing", () => {
  it("reads claude code without double counting", async () => {
    const { w } = await run(["claude-code"]);
    expect(w.prompts).toBe(1);
    expect(w.agentPrompts).toBe(1);
    expect(w.replies).toBe(2);
    expect(w.tokens).toMatchObject({ input: 101, output: 51, cacheRead: 1000, cacheWrite: 10 });
    expect(w.code).toEqual({ added: 5, removed: 1, toolCalls: 3, shell: 1 });
    expect(w.vibes).toMatchObject({ please: 1, swears: 1, broken: 1, absolutelyRight: 1 });
    expect(w.projects).toEqual([{ name: "app", prompts: 1 }]);
  });
  it("labels agent-sent prompts on a second account", async () => {
    const { w } = await run(["claude-code-2"]);
    expect([w.prompts, w.agentPrompts, w.vibes.thanks]).toEqual([1, 1, 1]);
  });
  it("reads codex sessions, deltas and patches once", async () => {
    const { w } = await run(["codex"]);
    expect(w.prompts).toBe(1);
    expect(w.agentPrompts).toBe(1);
    expect(w.tokens).toMatchObject({ input: 1000, cacheRead: 2000, output: 300 });
    expect(w.code).toMatchObject({ added: 4, removed: 2, shell: 2 });
    expect(w.models[0]?.label).toBe("gpt-5.1-codex");
  });
  it("reads vibe sessions, usage deltas, tools and edits once", async () => {
    const { w } = await run(["vibe"]);
    expect(w.prompts).toBe(1);
    expect(w.agentPrompts).toBe(1);
    expect(w.replies).toBe(1);
    expect(w.tokens).toMatchObject({ input: 800, output: 200, cacheRead: 1200, cacheWrite: 30 });
    expect(w.code).toEqual({ added: 6, removed: 2, toolCalls: 3, shell: 1 });
    expect(w.vibes).toMatchObject({ please: 1 });
    expect(w.models[0]?.label).toBe("mistral-large-4-0");
    expect(w.projects).toEqual([{ name: "vibe-app", prompts: 1 }]);
  });
  it("counts a vibe session copied into a second home once", async () => {
    const copy = join(root, "vibe-copy");
    mkdirSync(copy, { recursive: true });
    execFileSync("cp", ["-r", join(home, ".vibe"), join(copy, ".vibe")]);
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], vibeDirs: [join(copy, ".vibe")], imports: [], homes: [] });
    const vibe = found.sources.filter((s) => s.tool === "vibe");
    expect(vibe.length).toBe(2);
    const c = new Collector(window);
    await collect(vibe, found.bundles, c, () => {});
    const w = computeStats(c, vibe, { year: 2026, timeZone: TZ, name: "tester", roast: false, now: Date.parse("2026-12-01T00:00:00Z") });
    expect([w.prompts, w.agentPrompts, w.replies]).toEqual([1, 1, 1]);
    expect(w.tokens).toMatchObject({ input: 800, output: 200, cacheRead: 1200, cacheWrite: 30 });
    expect(w.code).toEqual({ added: 6, removed: 2, toolCalls: 3, shell: 1 });
  });
  it("reads cursor, chatgpt and claude exports", async () => {
    const { w } = await run(["cursor", "chatgpt", "claude-ai"]);
    expect(w.prompts).toBe(3);
    expect(w.replies).toBe(3);
    expect(w.vibes).toMatchObject({ please: 1, thanks: 1 });
    expect(w.sources.map((s) => s.tool).sort()).toEqual(["chatgpt", "claude-ai", "cursor"]);
  });
});

describe("edge cases from review", () => {
  const src = (tool: Source["tool"], path: string): Source => ({ id: tool, tool, account: "x", path, files: 0, lastActive: null });
  it("takes the final usage of a streamed claude reply and reads spaced json", async () => {
    const dir = join(root, "cc-edge");
    writeClaude(dir, "e1", []);
    const p = join(dir, "projects", "-home-me-code-app", "e1.jsonl");
    const base = { type: "assistant", sessionId: "e1", timestamp: "2026-08-01T12:00:00Z" };
    writeFileSync(p, [
      JSON.stringify({ ...base, uuid: "x1", message: { id: "mx", model: "claude-opus-4-5", content: [{ type: "thinking", thinking: "t" }] } }),
      JSON.stringify({ ...base, uuid: "x2", message: { id: "mx", model: "claude-opus-4-5", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 20, output_tokens: 3 } } }),
      JSON.stringify({ ...base, uuid: "x3", message: { id: "mx", model: "claude-opus-4-5", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 20, output_tokens: 3 } } }),
      JSON.stringify({ type: "user", uuid: "x4", sessionId: "e1", timestamp: "2026-08-01T12:01:00Z", message: { role: "user", content: "spaced" } }).replace('"type":"user"', '"type": "user"'),
    ].join("\n"));
    const c = new Collector(window);
    await readClaudeCode(src("claude-code", dir), c, () => {});
    expect(c.usage.map((u) => u.input + u.output)).toEqual([23]);
    expect(c.messages.filter((m) => m.role === "assistant").map((m) => m.words)).toEqual([1]);
    expect(c.messages.filter((m) => m.role === "user")).toHaveLength(1);
  });
  it("skips malformed codex snapshots and prefers the fuller copy", async () => {
    const dir = join(root, "cx-edge");
    const d = join(dir, "sessions", "2026", "05", "01");
    mkdirSync(d, { recursive: true });
    mkdirSync(join(dir, "archived_sessions"), { recursive: true });
    const tc = (t: Record<string, number>, ts: string) => ({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: t } } });
    const rows = [
      { timestamp: "2026-05-01T10:00:00Z", type: "session_meta", payload: { id: "e2" } },
      { timestamp: "2026-05-01T10:00:01Z", type: "event_msg", payload: { type: "user_message", message: "one" } },
      tc({ input_tokens: 100, output_tokens: 10 }, "2026-05-01T10:00:02Z"),
      tc({ output_tokens: 12 }, "2026-05-01T10:00:03Z"),
      tc({ input_tokens: 150, output_tokens: 15 }, "2026-05-01T10:00:04Z"),
    ];
    writeFileSync(join(d, "rollout-a.jsonl"), jsonl(rows.slice(0, 3)));
    writeFileSync(join(dir, "archived_sessions", "rollout-a.jsonl"), jsonl([...rows, { timestamp: "2026-05-01T10:00:05Z", type: "event_msg", payload: { type: "user_message", message: "two" } }]));
    const c = new Collector(window);
    await readCodex(src("codex", dir), c, () => {});
    expect(c.usage.reduce((a, u) => a + u.input + u.output + u.cacheRead, 0)).toBe(165);
    expect(c.messages.filter((m) => m.role === "user")).toHaveLength(2);
  });
  it("starts the year at local midnight in fractional-offset zones", () => {
    const k = new Clock("Asia/Kathmandu");
    const start = k.startOfYear(2026);
    expect(k.parts(start)).toMatchObject({ year: 2026, month: 1, day: 1, hour: 0, minute: 0 });
    expect(k.parts(start - 1).year).toBe(2025);
  });
});

describe("second review", () => {
  it("counts a codex session copied into two homes once", async () => {
    const rows = (extra: boolean) => [
      { timestamp: "2026-09-01T10:00:00Z", type: "session_meta", payload: { id: "shared-1" } },
      { timestamp: "2026-09-01T10:00:01Z", type: "event_msg", payload: { type: "user_message", message: "continue" } },
      ...(extra ? [{ timestamp: "2026-09-02T10:00:01Z", type: "event_msg", payload: { type: "user_message", message: "continue" } }] : []),
    ];
    for (const [dir, extra] of [["codex-a", false], ["codex-b", true]] as const) {
      const d = join(root, dir, "sessions", "2026", "09", "01");
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "rollout-x.jsonl"), jsonl(rows(extra)));
    }
    const found = await discover({ claudeDirs: [], codexDirs: [join(root, "codex-a"), join(root, "codex-b")], cursorDbs: [], vibeDirs: [], imports: [], homes: [] });
    const sources = found.sources.filter((s) => s.path.includes("codex-"));
    const c = new Collector(window);
    await collect(sources, found.bundles, c, () => {});
    expect(c.messages.filter((m) => m.role === "user")).toHaveLength(2);
  });
});

describe("third review", () => {
  const src = (id: string, tool: Source["tool"], path: string): Source => ({ id, tool, account: "x", path, files: 0, lastActive: null });
  it("keeps the fullest usage of a claude reply split across two config roots", async () => {
    const row = (output: number, uuid: string) => ({ type: "assistant", uuid, sessionId: "split", timestamp: "2026-10-01T12:00:00Z", message: { id: "m-split", model: "claude-opus-4-5", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 0, output_tokens: output } } });
    writeClaude(join(root, "cc-split-a"), "split", [row(1, "same-uuid")]);
    writeClaude(join(root, "cc-split-b"), "split", [row(1, "same-uuid"), row(1000, "same-uuid")]);
    const sources = [src("claude-code", "claude-code", join(root, "cc-split-a")), src("claude-code-2", "claude-code", join(root, "cc-split-b"))];
    const c = new Collector(window);
    await collect(sources, new Map(), c, () => {});
    expect(c.usage.map((u) => u.output)).toEqual([1000]);
    expect(c.messages.filter((m) => m.role === "assistant")).toHaveLength(1);
  });
  it("pairs codex prompt mirrors by time, not by text alone", async () => {
    const d = join(root, "cx-mirror", "sessions", "2026", "10", "02");
    mkdirSync(d, { recursive: true });
    const item = (ts: string) => ({ timestamp: ts, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "continue" }] } });
    writeFileSync(join(d, "rollout-m.jsonl"), jsonl([
      { timestamp: "2026-10-02T01:00:00Z", type: "session_meta", payload: { id: "mirror-1" } },
      item("2026-10-02T01:00:01Z"),
      { timestamp: "2026-10-03T07:00:00Z", type: "event_msg", payload: { type: "user_message", message: "continue" } },
      item("2026-10-03T07:00:00Z"),
    ]));
    const c = new Collector(window);
    await readCodex(src("codex", "codex", join(root, "cx-mirror")), c, () => {});
    expect(c.messages.filter((m) => m.role === "user").map((m) => new Date(m.ts).toISOString()).sort()).toEqual(["2026-10-02T01:00:01.000Z", "2026-10-03T07:00:00.000Z"]);
  });
  it("does not carry codex cache across a counter reset", async () => {
    const d = join(root, "cx-reset", "sessions", "2026", "10", "04");
    mkdirSync(d, { recursive: true });
    const tc = (t: Record<string, number>, ts: string) => ({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: t } } });
    writeFileSync(join(d, "rollout-r.jsonl"), jsonl([
      { timestamp: "2026-10-04T10:00:00Z", type: "session_meta", payload: { id: "reset-1" } },
      tc({ input_tokens: 1000, cached_input_tokens: 100, output_tokens: 100 }, "2026-10-04T10:00:01Z"),
      tc({ input_tokens: 200, output_tokens: 10 }, "2026-10-04T10:00:02Z"),
    ]));
    const c = new Collector(window);
    await readCodex(src("codex", "codex", join(root, "cx-reset")), c, () => {});
    expect(c.usage.reduce((a, u) => a + u.cacheRead, 0)).toBe(100);
    expect(c.usage.reduce((a, u) => a + u.input + u.cacheRead, 0)).toBe(1200);
  });
  it("takes cursor token counts from the row that measured them", async () => {
    const dir = join(root, "cursor-reconcile");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "state.vscdb"));
    db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    const put = db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)");
    put.run("composerData:r1", JSON.stringify({ composerId: "r1", createdAt: Date.parse("2026-10-05T16:00:00Z"), conversation: [{ bubbleId: "b1", type: 2, text: "a much longer inline answer than the row", tokenCount: { inputTokens: 0, outputTokens: 0 } }], fullConversationHeadersOnly: [{ bubbleId: "b1", type: 2 }] }));
    put.run("bubbleId:r1:b1", JSON.stringify({ type: 2, text: "short", modelInfo: { modelName: "gpt-5" }, tokenCount: { inputTokens: 3000, outputTokens: 500 } }));
    db.close();
    const c = new Collector(window);
    await readCursor(src("cursor", "cursor", join(dir, "state.vscdb")), c, () => {});
    expect(c.usage.map((u) => [u.model, u.input + u.output])).toEqual([["gpt-5", 3500]]);
    expect(c.messages[0]?.words).toBe(8);
  });
  it("hides scratch roots but keeps repos that only sit under a temp-named folder", () => {
    expect(projectName("/home/fixture/work/temp/payment-platform-repo")).toBe("payment-platform-repo");
    expect(projectName("/tmp/anything")).toBeNull();
    expect(projectName("/home/fixture/scratch")).toBeNull();
  });
});

describe("fourth review", () => {
  const src = (id: string, tool: Source["tool"], path: string): Source => ({ id, tool, account: "x", path, files: 0, lastActive: null });
  const codexDir = (name: string, rows: unknown[]) => {
    const d = join(root, name, "sessions", "2026", "10", "06");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "rollout-" + name + ".jsonl"), jsonl([{ timestamp: "2026-10-06T10:00:00Z", type: "session_meta", payload: { id: name } }, ...rows]));
    return join(root, name);
  };
  const ev = (ts: string | null, text = "continue") => ({ ...(ts ? { timestamp: ts } : {}), type: "event_msg", payload: { type: "user_message", message: text } });
  const item = (ts: string, text = "continue") => ({ timestamp: ts, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
  const reply = (ts: string) => ({ timestamp: ts, type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] } });
  const userPrompts = async (dir: string) => {
    const c = new Collector(window);
    await readCodex(src("codex", "codex", dir), c, () => {});
    return c.messages.filter((m) => m.role === "user").length;
  };
  it("merges a claude reply whose message id appears on only one copy", async () => {
    const row = (output: number, id?: string) => ({ type: "assistant", uuid: "same", sessionId: "alias", timestamp: "2026-10-07T12:00:00Z", message: { ...(id ? { id } : {}), model: "claude-opus-4-5", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 0, output_tokens: output } } });
    writeClaude(join(root, "cc-alias-a"), "alias", [row(1)]);
    writeClaude(join(root, "cc-alias-b"), "alias", [row(1000, "m-alias")]);
    const c = new Collector(window);
    await collect([src("claude-code", "claude-code", join(root, "cc-alias-a")), src("claude-code-2", "claude-code", join(root, "cc-alias-b"))], new Map(), c, () => {});
    expect(c.usage.map((u) => u.output)).toEqual([1000]);
    expect(c.messages.filter((m) => m.role === "assistant")).toHaveLength(1);
  });
  it("keeps two nearby codex turns with the same text", async () => {
    expect(await userPrompts(codexDir("cx-turns", [ev("2026-10-06T10:00:01Z"), reply("2026-10-06T10:00:20Z"), item("2026-10-06T10:00:46Z"), reply("2026-10-06T10:01:00Z")]))).toBe(2);
  });
  it("still pairs a codex prompt with its own mirror", async () => {
    expect(await userPrompts(codexDir("cx-pair", [item("2026-10-06T10:00:01Z"), ev("2026-10-06T10:00:01Z"), reply("2026-10-06T10:00:20Z")]))).toBe(1);
  });
  it("keeps a dated codex item when its event has no timestamp", async () => {
    expect(await userPrompts(codexDir("cx-nots", [ev(null), item("2026-10-06T10:00:01Z")]))).toBe(1);
  });
  it("starts a new codex epoch when only one counter falls", async () => {
    const tc = (t: Record<string, number>, ts: string) => ({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: t } } });
    const c = new Collector(window);
    await readCodex(src("codex", "codex", codexDir("cx-flat", [tc({ input_tokens: 1000, cached_input_tokens: 100, output_tokens: 0 }, "2026-10-06T10:00:01Z"), tc({ input_tokens: 200, output_tokens: 0 }, "2026-10-06T10:00:02Z")])), c, () => {});
    expect(c.usage.reduce((a, u) => a + u.input + u.cacheRead, 0)).toBe(1200);
  });
  it("keeps cursor counters a partial row leaves out", async () => {
    const dir = join(root, "cursor-partial");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "state.vscdb"));
    db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    const put = db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)");
    put.run("composerData:p1", JSON.stringify({ composerId: "p1", createdAt: Date.parse("2026-10-05T16:00:00Z"), conversation: [{ bubbleId: "b1", type: 2, text: "answer", tokenCount: { inputTokens: 3000, outputTokens: 500 } }], fullConversationHeadersOnly: [{ bubbleId: "b1", type: 2 }] }));
    put.run("bubbleId:p1:b1", JSON.stringify({ type: 2, text: "answer", tokenCount: { outputTokens: 500 } }));
    db.close();
    const c = new Collector(window);
    await readCursor(src("cursor", "cursor", join(dir, "state.vscdb")), c, () => {});
    expect(c.usage.map((u) => u.input + u.output)).toEqual([3500]);
  });
  it("hides the macos /private/var/tmp alias", () => expect(projectName("/private/var/tmp/actually-scratch")).toBeNull());
  it("treats codex tool calls and agent events as turn boundaries", async () => {
    const search = { timestamp: "2026-10-06T10:00:02Z", type: "response_item", payload: { type: "web_search_call" } };
    const agent = { timestamp: "2026-10-06T10:00:02Z", type: "event_msg", payload: { type: "agent_message", message: "ok" } };
    expect(await userPrompts(codexDir("cx-web", [ev("2026-10-06T10:00:01Z"), search, item("2026-10-06T10:00:03Z")]))).toBe(2);
    expect(await userPrompts(codexDir("cx-agent", [ev("2026-10-06T10:00:01Z"), agent, item("2026-10-06T10:00:03Z")]))).toBe(2);
  });
  it("pairs a codex mirror with its closest twin", async () => {
    const c = new Collector(window);
    await readCodex(src("codex", "codex", codexDir("cx-close", [item("2026-10-06T12:59:53Z"), item("2026-10-06T13:00:00Z"), ev("2026-10-06T13:00:01Z")])), c, () => {});
    expect(c.messages.filter((m) => m.role === "user").map((m) => new Date(m.ts).toISOString()).sort()).toEqual(["2026-10-06T12:59:53.000Z", "2026-10-06T13:00:01.000Z"]);
  });
  it("pairs a codex event with a closer twin that comes after it", async () => {
    const c = new Collector(window);
    await readCodex(src("codex", "codex", codexDir("cx-fwd", [item("2026-10-06T12:59:53Z"), ev("2026-10-06T13:00:00Z"), item("2026-10-06T13:00:01Z")])), c, () => {});
    expect(c.messages.filter((m) => m.role === "user").map((m) => new Date(m.ts).toISOString()).sort()).toEqual(["2026-10-06T12:59:53.000Z", "2026-10-06T13:00:00.000Z"]);
  });
  it("pairs every codex mirror when a greedy match would strand two", async () => {
    expect(await userPrompts(codexDir("cx-chain", [item("2026-10-06T10:00:00Z"), ev("2026-10-06T10:00:08Z"), item("2026-10-06T10:00:09Z"), ev("2026-10-06T10:00:17Z")]))).toBe(2);
  });
  it("pairs grouped codex mirrors that arrive items first", async () => {
    expect(await userPrompts(codexDir("cx-grouped", [item("2026-10-06T10:00:00Z"), item("2026-10-06T10:00:01Z"), ev("2026-10-06T10:00:02Z"), ev("2026-10-06T10:00:03Z")]))).toBe(2);
    expect(await userPrompts(codexDir("cx-same", [item("2026-10-06T10:00:00Z"), item("2026-10-06T10:00:00Z"), ev("2026-10-06T10:00:00Z"), ev("2026-10-06T10:00:00Z")]))).toBe(2);
  });
  it("treats codex developer and system messages as turn boundaries", async () => {
    for (const role of ["developer", "system"]) {
      const sep = { timestamp: "2026-10-06T10:00:02Z", type: "response_item", payload: { type: "message", role, content: [{ type: "input_text", text: "note" }] } };
      expect(await userPrompts(codexDir("cx-" + role, [ev("2026-10-06T10:00:01Z"), sep, item("2026-10-06T10:00:03Z")]))).toBe(2);
    }
  });
  it("starts a new codex epoch when cached input falls", async () => {
    const tc = (t: Record<string, number>, ts: string) => ({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: t } } });
    const c = new Collector(window);
    await readCodex(src("codex", "codex", codexDir("cx-cache", [tc({ input_tokens: 1000, cached_input_tokens: 100, output_tokens: 50 }, "2026-10-06T10:00:01Z"), tc({ input_tokens: 1100, cached_input_tokens: 50, output_tokens: 52 }, "2026-10-06T10:00:02Z")])), c, () => {});
    expect(c.usage.reduce((a, u) => a + u.input + u.cacheRead + u.output, 0)).toBe(2202);
  });
  it("counts one session split across two claude homes once", async () => {
    const row = (uuid: string, ts: string) => ({ type: "user", uuid, sessionId: "split-session", timestamp: ts, message: { role: "user", content: "hello " + uuid } });
    writeClaude(join(root, "cc-sess-a"), "split-session", [row("sa", "2026-10-08T12:00:00Z")]);
    writeClaude(join(root, "cc-sess-b"), "split-session", [row("sb", "2026-10-08T12:05:00Z")]);
    const sources = [src("claude-code", "claude-code", join(root, "cc-sess-a")), src("claude-code-2", "claude-code", join(root, "cc-sess-b"))];
    const c = new Collector(window);
    await collect(sources, new Map(), c, () => {});
    const w = computeStats(c, sources, { year: 2026, timeZone: TZ, name: null, roast: false, now: Date.parse("2026-11-26T12:00:00Z") });
    expect([w.sessions, w.sessionKeys.length, new Set(w.sessionKeys).size]).toEqual([1, 1, 1]);
  });
});

describe("other machines", () => {
  it("reads a copied home folder and counts one account once across machines", async () => {
    const other = join(root, "box-b");
    const row = (uuid: string, ts: string) => ({ type: "user", uuid, sessionId: "box-" + uuid, cwd: "/home/leo/code/app", timestamp: ts, message: { role: "user", content: "ship it" } });
    writeClaude(join(other, ".claude"), "box-1", [row("b1", "2026-07-04T15:00:00Z")]);
    writeClaude(join(other, ".claude-two"), "box-2", [row("b2", "2026-07-05T15:00:00Z")]);
    writeFileSync(join(other, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "me@work.dev" } }));
    writeFileSync(join(other, ".claude-two", ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "me@work.dev" } }));
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], vibeDirs: [], imports: [], homes: [other] });
    const mine = found.sources.filter((s) => s.path.startsWith(other));
    expect(mine.map((s) => s.account)).toEqual(["me@work.dev", "me@work.dev"]);
    const c = new Collector(window);
    await collect(mine, found.bundles, c, () => {});
    const w = computeStats(c, mine, { year: 2026, timeZone: TZ, name: null, roast: false, now: Date.parse("2026-11-26T12:00:00Z") });
    expect([w.prompts, w.months[6], w.accountCount]).toEqual([2, 2, 1]);
    writeFileSync(join(other, ".claude-two", ".claude.json"), JSON.stringify({ theme: "dark" }));
    expect((await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], vibeDirs: [], imports: [], homes: [other] })).sources.filter((s) => s.path.startsWith(other)).map((s) => s.account)).toEqual(["me@work.dev", join(other, ".claude-two")]);
    await expect(discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], vibeDirs: [], imports: [], homes: [join(root, "missing-box")] })).rejects.toThrow(/no folder/);
    writeFileSync(join(root, "backup.tar.gz"), "x");
    await expect(discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], vibeDirs: [], imports: [], homes: [join(root, "backup.tar.gz")] })).rejects.toThrow(/no folder/);
  });
  it("keeps account identity apart from path labels", async () => {
    const box = join(root, "archive@box.test");
    const row = (uuid: string) => ({ type: "user", uuid, sessionId: "id-" + uuid, timestamp: "2026-07-06T15:00:00Z", message: { role: "user", content: "go" } });
    writeClaude(join(box, ".claude"), "i1", [row("i1")]);
    writeClaude(join(box, ".claude-b"), "i2", [row("i2")]);
    writeFileSync(join(box, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "me@root.dev" } }));
    writeFileSync(join(box, ".claude", ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: " " } }));
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], vibeDirs: [], imports: [], homes: [box] });
    const mine = found.sources.filter((s) => s.path.startsWith(box));
    expect(mine.map((s) => s.email)).toEqual(["me@root.dev", undefined]);
    const c = new Collector(window);
    await collect(mine, found.bundles, c, () => {});
    const opts = { year: 2026, timeZone: TZ, name: null, roast: false, now: Date.parse("2026-11-26T12:00:00Z") };
    expect(computeStats(c, mine, opts).accountCount).toBe(1);
    expect(computeStats(c, mine.map((s) => ({ ...s, email: undefined })), opts).accountCount).toBe(1);
  });
  it("counts the fullest cursor copy whatever the order", async () => {
    const make = (d: string, bubbles: number) => {
      const dir = join(root, d);
      mkdirSync(dir, { recursive: true });
      const db = new DatabaseSync(join(dir, "state.vscdb"));
      db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
      const conversation = Array.from({ length: bubbles }, (_, i) => (i % 2 === 0 ? { bubbleId: "u" + i, type: 1, text: "go " + i, createdAt: Date.parse("2026-10-0" + (1 + i) + "T16:00:00Z") } : { bubbleId: "a" + i, type: 2, text: "ok", tokenCount: { inputTokens: 1000000, outputTokens: 0 } }));
      db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)").run("composerData:grow", JSON.stringify({ composerId: "grow", createdAt: Date.parse("2026-10-01T16:00:00Z"), conversation }));
      db.close();
      return join(dir, "state.vscdb");
    };
    const old = make("cur-old", 2);
    const full = make("cur-full", 4);
    for (const order of [[old, full], [full, old]]) {
      const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: order, vibeDirs: [], imports: [], homes: [] });
      const mine = found.sources.filter((s) => order.includes(s.path));
      const c = new Collector(window);
      await collect(mine, found.bundles, c, () => {});
      expect([c.messages.filter((m) => m.role === "user").length, c.usage.reduce((n, u) => n + u.input, 0)]).toEqual([2, 2000000]);
    }
  });
  it("scores cursor copies by the bubbles the reader can use", async () => {
    const make = (d: string, rows: Record<string, unknown>) => {
      const dir = join(root, d);
      mkdirSync(dir, { recursive: true });
      const db = new DatabaseSync(join(dir, "state.vscdb"));
      db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
      for (const [k, v] of Object.entries(rows)) db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)").run(k, JSON.stringify(v));
      db.close();
      return join(dir, "state.vscdb");
    };
    const at = "2026-10-09T16:00:00Z";
    const hollow = make("cur-hollow", { "composerData:h": { composerId: "h", createdAt: Date.parse(at), conversation: [], fullConversationHeadersOnly: ["1", "2", "3", "4", "5", "6"].map((b) => ({ bubbleId: "b" + b })) }, "bubbleId:h:b1": { type: 1, text: "go", createdAt: at }, "bubbleId:h:b2": { type: 2, text: "ok", tokenCount: { inputTokens: 1000000, outputTokens: 0 } } });
    const whole = make("cur-whole", { "composerData:h": { composerId: "h", createdAt: Date.parse(at), conversation: [{ type: 1, text: "go", createdAt: at }, { type: 2, text: "ok", tokenCount: { inputTokens: 1000000, outputTokens: 0 } }, { type: 1, text: "again", createdAt: at }, { type: 2, text: "ok", tokenCount: { inputTokens: 1000000, outputTokens: 0 } }] } });
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [hollow, whole], vibeDirs: [], imports: [], homes: [] });
    const mine = found.sources.filter((s) => s.path === hollow || s.path === whole);
    const c = new Collector(window);
    await collect(mine, found.bundles, c, () => {});
    expect([c.messages.filter((m) => m.role === "user").length, c.usage.reduce((n, u) => n + u.input, 0)]).toEqual([2, 2000000]);
  });
  it("prefers the cursor copy with activity in the year", async () => {
    const make = (d: string, conversation: unknown[]) => {
      const dir = join(root, d);
      mkdirSync(dir, { recursive: true });
      const db = new DatabaseSync(join(dir, "state.vscdb"));
      db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
      db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)").run("composerData:yr", JSON.stringify({ composerId: "yr", createdAt: Date.parse("2025-06-01T16:00:00Z"), conversation }));
      db.close();
      return join(dir, "state.vscdb");
    };
    const turn = (i: number, at: string) => [{ bubbleId: "u" + i, type: 1, text: "go " + i, createdAt: Date.parse(at) }, { bubbleId: "a" + i, type: 2, text: "ok", tokenCount: { inputTokens: 1000000, outputTokens: 0 } }];
    const prefix = turn(0, "2025-06-01T16:00:00Z");
    const big = make("cur-yr-big", [...prefix, ...turn(1, "2025-06-02T16:00:00Z"), ...turn(2, "2025-06-03T16:00:00Z")]);
    const resumed = make("cur-yr-resumed", [...prefix, ...turn(9, "2026-03-02T16:00:00Z")]);
    for (const order of [[big, resumed], [resumed, big]]) {
      const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: order, vibeDirs: [], imports: [], homes: [] });
      const mine = found.sources.filter((s) => order.includes(s.path));
      const c = new Collector(window);
      await collect(mine, found.bundles, c, () => {});
      expect(c.messages.filter((m) => m.role === "user").length).toBe(1);
      expect([c.messages.filter((m) => m.role === "assistant").length, c.usage.reduce((n, u) => n + u.input, 0)]).toEqual([1, 1000000]);
    }
  });
  it("keeps a known account when an identity-free copy supplies its messages", async () => {
    const row = (uuid: string, ts: string) => ({ type: "user", uuid, sessionId: "dup-" + uuid, timestamp: ts, message: { role: "user", content: "hi " + uuid } });
    const known = join(root, "id-known");
    const other = join(root, "id-other");
    const copy = join(root, "id-copy");
    writeClaude(known, "d1", [row("d1", "2026-10-01T12:00:00Z")]);
    writeFileSync(join(known, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "a@x.dev" } }));
    writeClaude(other, "d2", [row("d2", "2026-10-02T12:00:00Z")]);
    writeFileSync(join(other, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "b@x.dev" } }));
    writeClaude(copy, "d1", [row("d1", "2026-10-01T12:00:00Z")]);
    for (const order of [[copy, known, other], [known, other, copy]]) {
      const found = await discover({ claudeDirs: order, codexDirs: [], cursorDbs: [], vibeDirs: [], imports: [], homes: [] });
      const mine = found.sources.filter((s) => order.includes(s.path));
      const c = new Collector(window);
      await collect(mine, found.bundles, c, () => {});
      const w = computeStats(c, mine, { year: 2026, timeZone: TZ, name: null, roast: false, now: Date.parse("2026-11-26T12:00:00Z") });
      expect([w.prompts, w.accountCount]).toEqual([2, 2]);
    }
  });
  it("reads a cursor chat copied to two machines once", async () => {
    const dbs = ["cur-a", "cur-b"].map((d) => {
      const dir = join(root, d);
      mkdirSync(dir, { recursive: true });
      const db = new DatabaseSync(join(dir, "state.vscdb"));
      db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
      db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)").run("composerData:dup", JSON.stringify({ composerId: "dup", createdAt: Date.parse("2026-10-06T16:00:00Z"), conversation: [{ bubbleId: "u", type: 1, text: "hi" }, { bubbleId: "a", type: 2, text: "yo", tokenCount: { inputTokens: 1000000, outputTokens: 1000000 } }] }));
      db.close();
      return join(dir, "state.vscdb");
    });
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: dbs, vibeDirs: [], imports: [], homes: [] });
    const mine = found.sources.filter((s) => dbs.includes(s.path));
    expect(mine).toHaveLength(2);
    const c = new Collector(window);
    await collect(mine, found.bundles, c, () => {});
    expect([c.messages.filter((m) => m.role === "user").length, c.usage.reduce((n, u) => n + u.input + u.output, 0)]).toEqual([1, 2000000]);
  });
});

describe("copies of one session", () => {
  const stats = (c: Collector, sources: Source[]) => computeStats(c, sources, { year: 2026, timeZone: TZ, name: null, roast: false, now: Date.parse("2026-11-26T12:00:00Z") });
  const codexHome = (name: string, email: string, rows: unknown[]) => {
    const dir = join(root, name);
    const d = join(dir, "sessions", "2026", "01", "01");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "rollout-same.jsonl"), jsonl(rows));
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ tokens: { id_token: "h." + Buffer.from(JSON.stringify({ email })).toString("base64url") + ".s" } }));
    return { dir, file: join(d, "rollout-same.jsonl") };
  };
  const codexRows = (id: string, prompts: string[]) => [{ timestamp: prompts[0], type: "session_meta", payload: { id } }, ...prompts.map((ts, i) => ({ timestamp: ts, type: "event_msg", payload: { type: "user_message", message: "prompt " + i } }))];
  const collectCodex = async (dirs: string[], onProgress: () => void = () => {}) => {
    const found = await discover({ claudeDirs: [], codexDirs: dirs, cursorDbs: [], vibeDirs: [], imports: [], homes: [] });
    const mine = found.sources.filter((s) => dirs.includes(s.path));
    const c = new Collector(window);
    await collect(mine, found.bundles, c, onProgress);
    return stats(c, mine);
  };
  const cursorDb = (name: string, rows: Record<string, unknown>) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "state.vscdb"));
    db.exec("CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    for (const [k, v] of Object.entries(rows)) db.prepare("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)").run(k, JSON.stringify(v));
    db.close();
    return join(dir, "state.vscdb");
  };
  it("keeps the in-window codex copy when a larger prior-year copy is newer", async () => {
    const current = codexHome("cx-cur", "now@x.dev", codexRows("same-1", ["2026-02-01T12:00:00Z"]));
    const prior = codexHome("cx-prior", "then@x.dev", codexRows("same-1", ["2025-02-01T12:00:00Z", "2025-02-02T12:00:00Z", "2025-02-03T12:00:00Z", "2025-02-04T12:00:00Z"]));
    const early = new Date("2026-03-01T00:00:00Z");
    const late = new Date("2026-11-01T00:00:00Z");
    for (const [a, b] of [[early, late], [late, early]] as const) {
      utimesSync(current.file, a, a);
      utimesSync(prior.file, b, b);
      const w = await collectCodex([current.dir, prior.dir]);
      expect([w.prompts, w.accountCount]).toEqual([1, 1]);
    }
  });
  it("counts the account of a codex copy with an in-window prompt and an old mtime", async () => {
    const rows = codexRows("same-2", ["2026-04-01T12:00:00Z"]);
    const fresh = codexHome("cx-fresh", "fresh@x.dev", rows);
    const stale = codexHome("cx-stale", "stale@x.dev", rows);
    const old = new Date("2026-04-02T00:00:00Z");
    utimesSync(stale.file, old, old);
    const w = await collectCodex([fresh.dir, stale.dir]);
    expect([w.prompts, w.accountCount]).toEqual([1, 2]);
  });
  it("keeps collecting when a losing codex copy is deleted mid-collection", async () => {
    const winner = codexHome("cx-win", "win@x.dev", codexRows("same-3", ["2026-05-01T12:00:00Z", "2026-05-02T12:00:00Z"]));
    const loser = codexHome("cx-lose", "lose@x.dev", codexRows("same-3", ["2026-05-01T12:00:00Z"]));
    const w = await collectCodex([winner.dir, loser.dir], () => rmSync(loser.file, { force: true }));
    expect([w.prompts, w.accountCount]).toEqual([2, 1]);
  });
  it("falls back to the next codex copy when the winner is deleted mid-collection", async () => {
    const loser = codexHome("cx-fallback-a", "a@x.dev", codexRows("same-4", ["2026-05-01T12:00:00Z"]));
    const winner = codexHome("cx-fallback-b", "b@x.dev", codexRows("same-4", ["2026-05-01T12:00:00Z", "2026-05-02T12:00:00Z"]));
    const w = await collectCodex([loser.dir, winner.dir], () => rmSync(winner.file, { force: true }));
    expect([w.prompts, w.accountCount]).toEqual([1, 1]);
  });
  it("scores codex copies by prompts and tokens, not by record count", async () => {
    const at = "2026-06-01T12:00:00Z";
    const meta = codexHome("cx-meta", "m@x.dev", [{ timestamp: at, type: "session_meta", payload: { id: "same-5" } }, { timestamp: at, type: "turn_context", payload: { model: "gpt-5" } }, ...[1, 2, 3].map(() => ({ timestamp: at, type: "response_item", payload: { type: "function_call_output", output: "x".repeat(200) } }))]);
    const real = codexHome("cx-real", "m@x.dev", [{ timestamp: at, type: "session_meta", payload: { id: "same-5" } }, { timestamp: at, type: "event_msg", payload: { type: "user_message", message: "build it" } }, { timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 8000, output_tokens: 0 } } } }]);
    for (const dirs of [[meta.dir, real.dir], [real.dir, meta.dir]]) {
      const w = await collectCodex(dirs);
      expect([w.prompts, w.tokens.total]).toEqual([1, 8000]);
    }
  });
  it("never reads a codex rollout last written before the year", async () => {
    const home = codexHome("cx-gate-mtime", "g@x.dev", codexRows("same-7", ["2026-06-03T12:00:00Z"]));
    const before = new Date("2025-12-01T00:00:00Z");
    utimesSync(home.file, before, before);
    expect((await collectCodex([home.dir])).prompts).toBe(0);
  });
  it("never reads a codex rollout started after the year, allowing for its local clock", async () => {
    const home = codexHome("cx-gate-name", "n@x.dev", []);
    const d = join(home.dir, "sessions", "2027", "01", "01");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "rollout-2027-03-01T10-00-00-late.jsonl"), jsonl(codexRows("late-1", ["2026-06-04T12:00:00Z"])));
    writeFileSync(join(d, "rollout-2027-01-01T05-00-00-edge.jsonl"), jsonl(codexRows("edge-1", ["2027-01-01T04:00:00Z"])));
    expect((await collectCodex([home.dir])).prompts).toBe(1);
  });
  it("breaks a codex tie with the copy that has more records", async () => {
    const at = (s: number) => "2026-06-05T12:00:0" + s + "Z";
    const prefix = [{ timestamp: at(0), type: "session_meta", payload: { id: "same-8" } }, { timestamp: at(1), type: "event_msg", payload: { type: "user_message", message: "patch it" } }];
    const patch = { timestamp: at(2), type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: a.ts\n@@\n+new\n*** End Patch" } };
    const short = codexHome("cx-tie-a", "t@x.dev", prefix);
    const long = codexHome("cx-tie-b", "t@x.dev", [...prefix, patch]);
    for (const dirs of [[short.dir, long.dir], [long.dir, short.dir]]) {
      const w = await collectCodex(dirs);
      expect([w.prompts, w.code.toolCalls, w.code.added]).toEqual([1, 1, 1]);
    }
  });
  it("prefers the codex copy with a counted reply over one with extra agent events", async () => {
    const at = "2026-06-07T12:00:00Z";
    const prefix = [{ timestamp: at, type: "session_meta", payload: { id: "same-10" } }, { timestamp: at, type: "event_msg", payload: { type: "user_message", message: "explain" } }];
    const events = codexHome("cx-events", "e@x.dev", [...prefix, ...[1, 2, 3].map(() => ({ timestamp: at, type: "event_msg", payload: { type: "agent_reasoning", text: "hmm" } }))]);
    const replied = codexHome("cx-replied", "e@x.dev", [...prefix, { timestamp: at, type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "here" }] } }]);
    for (const dirs of [[events.dir, replied.dir], [replied.dir, events.dir]]) {
      const w = await collectCodex(dirs);
      expect([w.prompts, w.replies]).toEqual([1, 1]);
    }
  });
  it.skipIf(process.platform !== "linux")("reads identical codex copies about once", async () => {
    const at = "2026-06-06T12:00:00Z";
    const output = { timestamp: at, type: "response_item", payload: { type: "function_call_output", output: "x".repeat(1000) } };
    const rows = [{ timestamp: at, type: "session_meta", payload: { id: "same-9" } }, { timestamp: at, type: "event_msg", payload: { type: "user_message", message: "big" } }, ...Array.from({ length: 2000 }, () => output)];
    const homes = ["cx-ident-a", "cx-ident-b", "cx-ident-c"].map((n) => codexHome(n, "same@x.dev", rows));
    const size = statSync(homes[0]!.file).size;
    const bytesRead = () => Number(/rchar: (\d+)/.exec(readFileSync("/proc/self/io", "utf8"))?.[1]);
    const before = bytesRead();
    const w = await collectCodex(homes.map((h) => h.dir));
    const read = bytesRead() - before;
    expect([w.prompts, w.accountCount]).toEqual([1, 1]);
    expect(read).toBeGreaterThan(size);
    expect(read).toBeLessThan(size * 1.5);
  });
  const snapshots = (prefix: string, id: string) => {
    const at = (m: number) => new Date(Date.parse("2026-06-08T12:00:00Z") + m * 60_000).toISOString();
    const prompt = (m: number) => ({ timestamp: at(m), type: "event_msg", payload: { type: "user_message", message: "step " + m } });
    const rows = [{ timestamp: at(0), type: "session_meta", payload: { id } }, prompt(0), ...Array.from({ length: 2000 }, (_, i) => ({ timestamp: at(i), type: "response_item", payload: { type: "function_call_output", output: "x".repeat(1000) } }))];
    rows.splice(1850, 0, prompt(1850));
    rows.splice(1950, 0, prompt(1950));
    return [1800, 1900, rows.length].map((n, i) => codexHome(prefix + i, "snap" + i + "@x.dev", rows.slice(0, n)));
  };
  it.skipIf(process.platform !== "linux")("reads append-only codex snapshots about once", async () => {
    const homes = snapshots("cx-snap-", "same-11");
    const size = statSync(homes[2]!.file).size;
    const bytesRead = () => Number(/rchar: (\d+)/.exec(readFileSync("/proc/self/io", "utf8"))?.[1]);
    const before = bytesRead();
    const w = await collectCodex(homes.map((h) => h.dir));
    const read = bytesRead() - before;
    expect([w.prompts, w.accountCount]).toEqual([3, 3]);
    expect(read).toBeLessThan(size * 1.5);
  });
  it("parses the next codex snapshot when the longest vanishes before it is parsed", async () => {
    const homes = snapshots("cx-gone-", "same-12");
    const found = await discover({ claudeDirs: [], codexDirs: homes.map((h) => h.dir), cursorDbs: [], vibeDirs: [], imports: [], homes: [] });
    const mine = found.sources.filter((s) => homes.some((h) => h.dir === s.path));
    const c = new Collector(window);
    const copies = codexCopies();
    for (const s of mine) await readCodex(s, c, () => {}, copies);
    rmSync(homes[2]!.file);
    await flushCodex(copies, c);
    expect([stats(c, mine).prompts, stats(c, mine).accountCount]).toEqual([2, 2]);
  });
  it("skips an unreadable codex rollout", async () => {
    const home = codexHome("cx-locked", "l@x.dev", codexRows("same-6", ["2026-06-02T12:00:00Z"]));
    const locked = join(home.dir, "sessions", "2025", "01", "01");
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, "rollout-old.jsonl"), jsonl(codexRows("old-6", ["2025-01-01T12:00:00Z"])));
    chmodSync(join(locked, "rollout-old.jsonl"), 0);
    const w = await collectCodex([home.dir]);
    expect(w.prompts).toBe(1);
  });
  it("merges every distinct bubble from partial cursor copies", async () => {
    const at = (d: string) => Date.parse("2026-09-0" + d + "T16:00:00Z");
    const u1 = { bubbleId: "u1", type: 1, text: "plan it", createdAt: at("1") };
    const a1 = { bubbleId: "a1", type: 2, text: "ok", tokenCount: { inputTokens: 100, outputTokens: 0 } };
    const extraPrompt = cursorDb("cur-part-a", { "composerData:part": { composerId: "part", createdAt: at("1"), conversation: [u1, a1, { bubbleId: "u2", type: 1, text: "now ship it", createdAt: at("2") }, { bubbleId: "a2", type: 2, text: "shipped", tokenCount: { inputTokens: 200, outputTokens: 0 } }] } });
    const moreReplies = cursorDb("cur-part-b", {
      "composerData:part": { composerId: "part", createdAt: at("1"), fullConversationHeadersOnly: ["u1", "a1", "a3", "a4"].map((bubbleId) => ({ bubbleId })) },
      "bubbleId:part:u1": u1,
      "bubbleId:part:a1": a1,
      "bubbleId:part:a3": { type: 2, text: "also this", tokenCount: { inputTokens: 400, outputTokens: 0 } },
      "bubbleId:part:a4": { type: 2, text: "and this", tokenCount: { inputTokens: 800, outputTokens: 0 } },
    });
    for (const order of [[extraPrompt, moreReplies], [moreReplies, extraPrompt]]) {
      const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: order, vibeDirs: [], imports: [], homes: [] });
      const mine = found.sources.filter((s) => order.includes(s.path));
      const c = new Collector(window);
      await collect(mine, found.bundles, c, () => {});
      const w = stats(c, mine);
      expect([w.prompts, w.replies, w.sessions, c.usage.reduce((n, u) => n + u.input, 0)]).toEqual([2, 4, 1, 1500]);
    }
  });
  const cursorRun = async (dbs: string[]) => {
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: dbs, vibeDirs: [], imports: [], homes: [] });
    const mine = found.sources.filter((s) => dbs.includes(s.path));
    const c = new Collector(window);
    await collect(mine, found.bundles, c, () => {});
    const replies = c.messages.filter((m) => m.role === "assistant");
    return { prompts: c.messages.length - replies.length, replies: replies.length, tokens: c.usage.reduce((n, u) => n + u.input + u.output, 0), models: replies.map((m) => m.model) };
  };
  const composer = (name: string, id: string, data: Record<string, unknown>) => cursorDb(name, { ["composerData:" + id]: { composerId: id, ...data } });
  const old = { bubbleId: "p0", type: 1, text: "old prompt", createdAt: Date.parse("2025-11-01T16:00:00Z") };
  const current = { bubbleId: "p1", type: 1, text: "current prompt", createdAt: Date.parse("2026-03-01T16:00:00Z") };
  const reply = { bubbleId: "r", type: 2, text: "answer", tokenCount: { inputTokens: 800, outputTokens: 100 } };
  it("keeps an untimed cursor reply's own anchor when another copy adds a timed prompt", async () => {
    const short = composer("cur-anchor-a", "anchor", { createdAt: old.createdAt, conversation: [old, reply] });
    const full = composer("cur-anchor-b", "anchor", { createdAt: old.createdAt, conversation: [old, current, reply] });
    for (const order of [[short, full], [full, short]]) expect(await cursorRun(order)).toMatchObject({ prompts: 1, replies: 1, tokens: 900 });
  });
  it("keeps a cursor reply that any copy anchors inside the year", async () => {
    const recent = composer("cur-conflict-a", "conflict", { createdAt: old.createdAt, conversation: [current, reply] });
    const stale = composer("cur-conflict-b", "conflict", { createdAt: old.createdAt, conversation: [old, reply] });
    for (const order of [[recent, stale], [stale, recent]]) expect(await cursorRun(order)).toMatchObject({ prompts: 1, replies: 1, tokens: 900 });
  });
  it("matches an anonymous cursor bubble against every text a bubble id was seen with", async () => {
    const at = Date.parse("2026-04-01T16:00:00Z");
    const partial = composer("cur-reindex-a", "reindex", { createdAt: at, conversation: [{ bubbleId: "x", type: 2, text: "Hel", tokenCount: { inputTokens: 0, outputTokens: 0 } }] });
    const complete = composer("cur-reindex-b", "reindex", { createdAt: at, conversation: [{ bubbleId: "x", type: 2, text: "Hello there", tokenCount: { inputTokens: 80, outputTokens: 0 } }] });
    const anonymous = composer("cur-reindex-c", "reindex", { createdAt: at, conversation: [{ type: 2, text: "Hello there", tokenCount: { inputTokens: 80, outputTokens: 0 } }] });
    for (const order of [[partial, complete, anonymous], [complete, partial, anonymous], [anonymous, partial, complete]]) expect(await cursorRun(order)).toMatchObject({ replies: 1, tokens: 80 });
  });
  it("never matches one cursor bubble twice within a copy", async () => {
    const at = Date.parse("2026-04-02T16:00:00Z");
    const ok = { type: 2, text: "ok", tokenCount: { inputTokens: 60, outputTokens: 0 } };
    const one = composer("cur-twice-a", "twice", { createdAt: at, conversation: [{ bubbleId: "a", ...ok }] });
    const two = composer("cur-twice-b", "twice", { createdAt: at, conversation: [ok, ok] });
    for (const order of [[one, two], [two, one]]) expect(await cursorRun(order)).toMatchObject({ replies: 2, tokens: 120 });
  });
  it("takes a cursor reply's model from the copy that supplied it", async () => {
    const inactive = composer("cur-model-a", "model", { createdAt: old.createdAt, modelConfig: { modelName: "claude-opus-4.1" }, conversation: [old, { bubbleId: "r0", type: 2, text: "then" }] });
    const active = composer("cur-model-b", "model", { createdAt: old.createdAt, modelConfig: { modelName: "gpt-5-mini" }, conversation: [old, { bubbleId: "r0", type: 2, text: "then" }, current, reply] });
    for (const order of [[inactive, active], [active, inactive]]) expect(await cursorRun(order)).toMatchObject({ prompts: 1, replies: 1, models: ["gpt-5-mini"] });
  });
  const readOne = async (db: string) => {
    const c = new Collector(window);
    await readCursor({ id: "cursor", tool: "cursor", account: "x", path: db, files: 0, lastActive: null }, c, () => {});
    return [c.messages.filter((m) => m.role === "user").length, c.messages.filter((m) => m.role === "assistant").length, c.usage.reduce((n, u) => n + u.input + u.output, 0)];
  };
  it("orders a mixed-format cursor chat by its headers, not its inline cache", async () => {
    const u1 = { type: 1, text: "new", createdAt: Date.parse("2026-01-05T16:00:00Z") };
    const a1 = { type: 2, text: "now", tokenCount: { inputTokens: 700, outputTokens: 0 } };
    const db = cursorDb("cur-mixed", {
      "composerData:mixed": { composerId: "mixed", createdAt: Date.parse("2025-12-20T16:00:00Z"), conversation: [{ bubbleId: "u1", ...u1 }, { bubbleId: "a1", ...a1 }], fullConversationHeadersOnly: ["u0", "a0", "u1", "a1"].map((bubbleId) => ({ bubbleId })) },
      "bubbleId:mixed:u0": { type: 1, text: "old" },
      "bubbleId:mixed:a0": { type: 2, text: "then", tokenCount: { inputTokens: 50, outputTokens: 0 } },
      "bubbleId:mixed:u1": u1,
      "bubbleId:mixed:a1": a1,
    });
    expect(await readOne(db)).toEqual([1, 1, 700]);
  });
  it("dates an untimed cursor prompt by the reply in its own turn", async () => {
    const db = cursorDb("cur-follow", {
      "composerData:follow": { composerId: "follow", createdAt: Date.parse("2025-12-20T16:00:00Z"), fullConversationHeadersOnly: ["u0", "a0", "u1", "a1"].map((bubbleId) => ({ bubbleId })) },
      "bubbleId:follow:u0": { type: 1, text: "old" },
      "bubbleId:follow:a0": { type: 2, text: "then", createdAt: Date.parse("2025-12-20T16:01:00Z"), tokenCount: { inputTokens: 50, outputTokens: 0 } },
      "bubbleId:follow:u1": { type: 1, text: "follow up" },
      "bubbleId:follow:a1": { type: 2, text: "now", createdAt: Date.parse("2026-01-05T16:01:00Z"), tokenCount: { inputTokens: 700, outputTokens: 0 } },
    });
    expect(await readOne(db)).toEqual([1, 1, 700]);
  });
  it("dates an untimed first cursor prompt by its composer, not a reply after New Year", async () => {
    const db = cursorDb("cur-new-year", {
      "composerData:ny": { composerId: "ny", createdAt: Date.parse("2026-12-31T23:59:50-05:00"), fullConversationHeadersOnly: ["u0", "a0"].map((bubbleId) => ({ bubbleId })) },
      "bubbleId:ny:u0": { type: 1, text: "last one" },
      "bubbleId:ny:a0": { type: 2, text: "done", createdAt: Date.parse("2027-01-01T00:00:10-05:00"), tokenCount: { inputTokens: 40, outputTokens: 0 } },
    });
    expect(await readOne(db)).toEqual([1, 0, 0]);
  });
  it("keeps a cursor reply under cursor when only a copy without that turn names a model", async () => {
    const june = { bubbleId: "pj", type: 1, text: "june prompt", createdAt: Date.parse("2026-06-01T16:00:00Z") };
    const juneReply = { bubbleId: "rj", type: 2, text: "june answer", tokenCount: { inputTokens: 700, outputTokens: 0 } };
    const december = composer("cur-unseen-a", "unseen", { createdAt: old.createdAt, modelConfig: { modelName: "claude-opus-4.1" }, conversation: [old] });
    const bare = composer("cur-unseen-b", "unseen", { createdAt: old.createdAt, conversation: [old, june, juneReply] });
    for (const order of [[december, bare], [bare, december]]) expect(await cursorRun(order)).toMatchObject({ prompts: 1, replies: 1, tokens: 700, models: ["cursor"] });
  });
  it("falls back to another copy's cursor model config before the generic bucket", async () => {
    const more = { bubbleId: "r2", type: 2, text: "more", tokenCount: { inputTokens: 300, outputTokens: 0 } };
    const bare = composer("cur-config-a", "config", { createdAt: current.createdAt, conversation: [current, reply] });
    const named = composer("cur-config-b", "config", { createdAt: current.createdAt, modelConfig: { modelName: "gpt-5-mini" }, conversation: [current, reply, more] });
    for (const order of [[bare, named], [named, bare]]) expect(await cursorRun(order)).toMatchObject({ tokens: 1200, models: ["gpt-5-mini", "gpt-5-mini"] });
  });
  it("counts the untimed reply of a cursor chat resumed this year", async () => {
    const db = cursorDb("cur-resumed", { "composerData:back": { composerId: "back", createdAt: Date.parse("2025-12-01T16:00:00Z"), conversation: [
      { bubbleId: "u0", type: 1, text: "start", createdAt: Date.parse("2025-12-01T16:00:00Z") },
      { bubbleId: "a0", type: 2, text: "ok", tokenCount: { inputTokens: 50, outputTokens: 0 } },
      { bubbleId: "u1", type: 1, text: "back at it", createdAt: Date.parse("2026-02-01T16:00:00Z") },
      { bubbleId: "a1", type: 2, text: "welcome back", tokenCount: { inputTokens: 700, outputTokens: 30 } },
    ] } });
    const c = new Collector(window);
    await readCursor({ id: "cursor", tool: "cursor", account: "x", path: db, files: 0, lastActive: null }, c, () => {});
    expect([c.messages.filter((m) => m.role === "user").length, c.messages.filter((m) => m.role === "assistant").length, c.usage.reduce((n, u) => n + u.input + u.output, 0)]).toEqual([1, 1, 730]);
  });
});

describe("stats and cards", () => {
  it("is deterministic", async () => {
    const a = (await run()).w;
    const b = (await run()).w;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.activeDays).toBe(7);
    expect(a.toolCount).toBe(5);
    expect(a.accountCount).toBe(5);
  });
  it("merges machines into one total", async () => {
    const a = (await run(["claude-code", "codex"])).w;
    const b = (await run(["cursor", "chatgpt"])).w;
    const m = mergeWrapped([a, b], { roast: true, now: Date.parse("2026-12-01T00:00:00Z"), name: null });
    expect(m.prompts).toBe(a.prompts + b.prompts);
    expect(m.tokens.total).toBe(a.tokens.total + b.tokens.total);
    expect(m.accountCount).toBe(4);
    expect(mergeWrapped([a, { ...b, accountKeys: [...a.accountKeys], accountCount: a.accountKeys.length }], { roast: false, now: 0, name: null }).accountCount).toBe(a.accountCount);
    expect(() => mergeWrapped([a, { ...b, accountKeys: [] }], { roast: false, now: 0, name: null })).toThrow(/older aiwrap\b/);
    expect(m.activeDays).toBe(new Set([...a.activeIndexes, ...b.activeIndexes]).size);
    expect(m.sources.map((s) => s.label).sort()).toEqual(["chatgpt", "claude code", "codex", "cursor"]);
    expect(() => mergeWrapped([a, a], { roast: false, now: 0, name: null })).toThrow(/same history/);
    expect(() => mergeWrapped([a, { ...a, sources: [...a.sources].reverse() }], { roast: false, now: 0, name: null })).toThrow(/same history/);
    expect(() => mergeWrapped([a, { ...b, timeZone: "UTC" }], { roast: false, now: 0, name: null })).toThrow(/time zone/);
  });
  it("escapes the name in the viewer", async () => {
    const { w } = await run(["codex"]);
    const html = viewer({ ...w, name: "</title><script>x</script>" }, []);
    expect(html).not.toContain("<script>x</script>");
    expect(html).toMatch(/script-src 'sha256-/);
  });
  it("strips only the known emoji payloads before the NaN check", () => {
    const skull = emojiUrl("skull");
    const kept = [
      "<text>metadata: NaN</text>",
      '<g style="--metadata: source; opacity: NaN"/>',
      '<g data-href="data:image/png;base64,NaN="/>',
      `<g title='href="data:image/png;base64,NaN="'/>`,
    ];
    const out = stripEmbeddedPngs(`<svg><image href="${skull}"/>${kept.join("")}</svg>`);
    expect(out).not.toContain(skull);
    expect(out).toContain('<image href=""/>');
    for (const k of kept) expect(out).toContain(k);
  });
  it("renders every card to a png", async () => {
    const { w } = await run();
    const cards = buildCards(w, { roast: true, hideProjects: false, today: 334 });
    expect(cards.length).toBeGreaterThanOrEqual(10);
    for (const card of cards) {
      expect(stripEmbeddedPngs(card.svg)).not.toMatch(/NaN|undefined|Infinity/);
      expect(toPng(card.svg).subarray(1, 4).toString()).toBe("PNG");
    }
    expect(toPng(totalCard(w).svg).subarray(1, 4).toString()).toBe("PNG");
    expect(shareText(w)).toContain("npx aiwrap\n");
    expect(buildCards(w, { roast: false, hideProjects: true, today: 0 }).map((c) => c.slug)).not.toContain("projects");
  });

  it("renders a deletion-heavy code card without hanging", async () => {
    const { w } = await run();
    const heavy: Wrapped = { ...w, code: { added: 1, removed: 200, toolCalls: 1, shell: 0 } };
    const card = buildCards(heavy, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "code");
    expect(card).toBeDefined();
    expect(toPng(card?.svg ?? "").subarray(1, 4).toString()).toBe("PNG");
  });

  it("draws Cyrillic and Vietnamese names with real glyphs", async () => {
    // Inter and Inter Display carry Cyrillic and Vietnamese themselves, so no fallback face is bundled.
    for (const font of ["regular", "medium", "semibold", "bold"] as const) expect(covers("Nguyễn Лев", font)).toBe(true);
    // A missing glyph draws the same box for every letter, so three distinct letters must rasterize differently.
    const pixels = ["Л", "е", "в"].map((ch) => Buffer.from(rasterize(doc("#FFFFFF", text(ch, { x: 20, y: 160, size: 160, font: "semibold", fill: "#000000" }), 200)).pixels));
    for (const p of pixels) expect(p.some((v, i) => i % 4 !== 3 && v < 128)).toBe(true);
    expect(pixels[0]?.equals(pixels[1] ?? Buffer.alloc(0))).toBe(false);
    expect(pixels[1]?.equals(pixels[2] ?? Buffer.alloc(0))).toBe(false);
    // Words are measured with the face that draws them, so the measured width matches the ink.
    const word = rasterize(doc("#FFFFFF", text("Лев Лев", { x: 0, y: 160, size: 160, font: "semibold", fill: "#000000" }), 200));
    const buf = word.pixels;
    let right = 0;
    for (let i = 0; i < buf.length; i += 4) if ((buf[i] ?? 255) < 128) right = Math.max(right, (i / 4) % word.width);
    expect(Math.abs(measure("Лев Лев", "semibold", 160) - right)).toBeLessThan(24);
    const { w } = await run();
    const cards = buildCards({ ...w, name: "Nguyễn Лев" }, { roast: false, hideProjects: false, today: 334 });
    const sheet = cards.find((c) => c.slug === "spec-sheet")?.svg ?? "";
    expect(sheet).toContain(">Nguyễn Лев<");
    expect(sheet).not.toMatch(/<tspan font-family/);
    expect(sheet).toMatch(/font-family="Inter Display"/);
    expect(toPng(sheet).subarray(1, 4).toString()).toBe("PNG");
  });

  it("labels the prompt chart with the interval its bars use", async () => {
    const { w } = await run();
    const at = (iso: string): number => Math.round((Date.parse(iso) - Date.UTC(2026, 0, 1)) / 86_400_000);
    const withDays = (active: number[]): Wrapped => {
      const days = w.days.map((_, i) => (active.includes(i) ? 3 : 0));
      return { ...w, days, activeIndexes: active, activeDays: active.length, firstIndex: active[0] ?? 0, lastIndex: active[active.length - 1] ?? 0 };
    };
    const cases: { name: string; w: Wrapped; interval: "day" | "week"; bars: number }[] = [
      { name: "sparse months", w: withDays(["2026-02-01", "2026-03-02", "2026-07-20", "2026-12-31"].map(at)), interval: "week", bars: 48 },
      { name: "eleven days", w: withDays(Array.from({ length: 11 }, (_, i) => i)), interval: "day", bars: 11 },
      { name: "full year", w: withDays(Array.from({ length: 365 }, (_, i) => i)), interval: "week", bars: 53 },
    ];
    for (const fixture of cases) {
      expect(promptSeries(fixture.w).interval, fixture.name).toBe(fixture.interval);
      const cards = buildCards(fixture.w, { roast: false, hideProjects: false, today: 364 });
      const expected = { prompts: fixture.interval === "week" ? "prompts per week" : "prompts per day", "spec-sheet": fixture.interval === "week" ? "weekly prompts" : "daily prompts" };
      for (const slug of ["prompts", "spec-sheet"] as const) {
        const svg = cards.find((c) => c.slug === slug)?.svg ?? "";
        const chart = /<g data-interval="(day|week)">(.*?)<\/g>/.exec(svg);
        expect(chart?.[1], fixture.name + " " + slug).toBe(fixture.interval);
        expect((chart?.[2] ?? "").match(/<(rect|circle) /g)?.length, fixture.name + " " + slug).toBe(fixture.bars);
        expect(svg, fixture.name + " " + slug).toContain(">" + expected[slug] + "<");
      }
    }
  });

  it("groups the tools card by tool and never claims an account count it can't know", async () => {
    const { w } = await run();
    const tools = (x: Wrapped) => buildCards(x, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "tools")?.svg ?? "";
    // Two config dirs per tool: one row per tool, a quiet install count, no "#1" / "#2" duplicates and no overflow line.
    const doubled = [...w.sources.map((s) => ({ ...s, share: s.share / 2 })), ...w.sources.map((s) => ({ ...s, id: s.id + "-copy", share: s.share / 2 }))];
    const accountKeys = ["claude-code:aaaaaaaaaaaa", "claude-code:bbbbbbbbbbbb", "codex:cccccccccccc", "cursor:dddddddddddd", "chatgpt:eeeeeeeeeeee", "claude-ai:ffffffffffff"];
    const known = tools({ ...w, sources: doubled, accountKeys, accountCount: 6 });
    expect(known).not.toMatch(/>[^<]*#\d/);
    expect(known).not.toMatch(/more sources?/);
    // Each tool notes its two installs, or its accounts when several are known.
    expect(known.match(/>\d+ (installs|accounts)</g)?.length).toBe(w.toolCount);
    expect(known).toContain(">2 installs<");
    expect(known).toContain(">" + w.toolCount + " tools,<");
    expect(known).toContain(" 6 accounts<");
    expect(known).toContain(">2 accounts<");
    // Copies without an identity (remote --include logs) make the account count a guess, so the headline counts sources.
    const unknown = tools({ ...w, sources: doubled, accountKeys: [...accountKeys, "codex:?"], accountCount: 6 });
    expect(unknown).not.toContain(" 6 accounts<");
    expect(unknown).toContain(">" + w.toolCount + " tools<");
    expect(unknown).toContain("· " + doubled.length + " sources<");
    // Leo's fleet shape: claude code across five dirs, codex across six, two of them without an email.
    const fleet: Wrapped = {
      ...w,
      toolCount: 2,
      accountCount: 3,
      accountKeys: ["claude-code:?", "claude-code:db64bf1b4a37", "claude-code:f12374dd4747", "codex:?"],
      sources: [
        ...Array.from({ length: 5 }, (_, i) => ({ id: "claude-code-" + i, tool: "claude-code" as const, label: "claude code #" + (i + 1), prompts: 10, replies: 100, share: 0.83 / 5 })),
        ...Array.from({ length: 6 }, (_, i) => ({ id: "codex-" + i, tool: "codex" as const, label: "codex #" + (i + 1), prompts: 10, replies: 20, share: 0.17 / 6 })),
      ],
    };
    const svg = tools(fleet);
    expect(svg).toContain(">2 tools<");
    expect(svg).toContain("· 11 sources<");
    expect(svg).toContain(">Claude Code<");
    expect(svg).toContain(">83%<");
    expect(svg).toContain(">5 installs<");
    expect(svg).toContain(">6 installs<");
    expect(svg).not.toMatch(/3 accounts|>[^<]*#\d/);
  });

  it("draws the replies ratio as one person for you and one robot per reply", async () => {
    const { w } = await run();
    const toolsOf = (x: Wrapped) => buildCards(x, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "tools")?.svg ?? "";
    const ratioOf = (svg: string) => /<g data-ratio="(\d+)">(.*?)<\/g>/.exec(svg);
    const emojiIn = (g: string, key: string) => g.match(new RegExp(`<use href="#e\\d+"[^>]*data-emoji="${key}"`, "g"))?.length ?? 0;
    const svg14 = toolsOf({ ...w, prompts: 100, replies: 1400 });
    const at14 = ratioOf(svg14);
    expect(at14?.[1]).toBe("14");
    expect(emojiIn(at14?.[2] ?? "", "person")).toBe(1);
    expect(emojiIn(at14?.[2] ?? "", "robot")).toBe(14);
    expect(at14?.[2]).not.toContain("<circle");
    // Fourteen robots share one embedded image.
    expect(svg14.match(/<image /g)?.length).toBe(2);
    const at90 = ratioOf(toolsOf({ ...w, prompts: 10, replies: 900 }));
    expect(emojiIn(at90?.[2] ?? "", "robot")).toBe(27);
    expect(at90?.[2]).toContain(">+63<");
    // The emoji really reach the PNG: the middle of the person is painted, not the white card.
    const person = /<use href="#(e\d+)" x="([\d.]+)" y="([\d.]+)" data-emoji="person"/.exec(svg14);
    const side = Number(new RegExp(`<image id="${person?.[1]}" width="([\\d.]+)"`).exec(svg14)?.[1]);
    const img = rasterize(svg14);
    const px = Math.round(Number(person?.[2]) + side / 2);
    const py = Math.round(Number(person?.[3]) + side / 2);
    const at = (py * img.width + px) * 4;
    const rgb = [...img.pixels.subarray(at, at + 3)];
    expect(side).toBeGreaterThan(0);
    expect(rgb).not.toEqual([255, 255, 255]);
  });

  it("fits the ratio block between the last tool bar and the footer for any tool count and ratio", async () => {
    const { w } = await run();
    const kinds = ["claude-code", "codex", "cursor", "chatgpt", "claude-ai"] as const;
    const num = (tag: string, attr: string) => Number(new RegExp(` ${attr}="([\\d.-]+)"`).exec(tag)?.[1]);
    for (const toolCount of [1, 2, 4, 5]) {
      for (const ratio of [2, 7, 14, 28, 29, 99, 999, 9999]) {
        const sources = kinds.slice(0, toolCount).map((tool, i) => ({ id: tool + "-" + i, tool, label: tool, prompts: 100, replies: ratio * 100, share: 1 / toolCount }));
        const x: Wrapped = { ...w, sources, toolCount, accountKeys: [], accountCount: toolCount, prompts: 100, replies: ratio * 100 };
        const svg = buildCards(x, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "tools")?.svg ?? "";
        const at = `${toolCount} tools, ${ratio}x`;
        // Tool bars are the 8px tracks; the figure must start well below the last one.
        const bars = [...svg.matchAll(/<rect [^>]*height="8"[^>]*>/g)].map((m) => num(m[0], "y") + 8);
        expect(bars.length, at).toBe(toolCount * 2);
        const barsEnd = Math.max(...bars);
        const group = /<g data-ratio="(\d+)">(.*?)<\/g>/.exec(svg)?.[2] ?? "";
        const uses = [...group.matchAll(/<use [^>]*>/g)].map((m) => m[0]);
        const sizeOf = (tag: string) => Number(new RegExp(`<image id="${/href="#(e\d+)"/.exec(tag)?.[1]}" width="([\\d.]+)"`).exec(svg)?.[1]);
        expect(uses.length, at).toBe(1 + Math.min(ratio, 27 + (ratio === 28 ? 1 : 0)));
        const figTop = Math.min(...uses.map((u) => num(u, "y")));
        expect(figTop, at).toBeGreaterThanOrEqual(barsEnd + 60);
        for (const u of uses) {
          expect(num(u, "x") + sizeOf(u), at).toBeLessThanOrEqual(1080);
          expect(num(u, "y") + sizeOf(u), at).toBeLessThanOrEqual(1720);
        }
        // The "you" and "ai" captions sit under the figure and above the stat.
        const caps = [...group.matchAll(/<text [^>]*>(you|ai)<\/text>/g)].map((m) => num(m[0], "y"));
        expect(caps.length, at).toBe(2);
        const stat = new RegExp(`<text [^>]*>${ratio.toLocaleString("en-US")}×</text>`).exec(svg)?.[0] ?? "";
        const unit = /<text [^>]*>replies per prompt<\/text>/.exec(svg)?.[0] ?? "";
        const statY = num(stat, "y");
        const statSize = num(stat, "font-size");
        expect(statY - statSize * 0.727, at).toBeGreaterThan(Math.max(...caps) + 40);
        expect(statY, at).toBeLessThanOrEqual(1720);
        expect(num(unit, "y"), at).toBeLessThanOrEqual(1720);
        // Stat plus label fit the card's width with margins.
        const statW = measure(ratio.toLocaleString("en-US") + "×", "semibold", statSize, -0.03);
        expect(num(unit, "x"), at).toBeCloseTo(96 + statW + 36, 0);
        expect(num(unit, "x") + measure("replies per prompt", "medium", 40), at).toBeLessThanOrEqual(1080 - 96 + 1);
        // Nothing reaches the footer's cap height.
        const foot = /<text [^>]*>npx aiwrap<\/text>/.exec(svg)?.[0] ?? "";
        expect(num(foot, "y"), at).toBe(1808);
        expect(statY + 12, at).toBeLessThan(1808 - 28);
      }
    }
  });

  it("spotlights the peak day and the busiest weekday on active days", async () => {
    const { w } = await run();
    const oct15 = Math.round((Date.UTC(2026, 9, 15) - Date.UTC(2026, 0, 1)) / 86_400_000);
    const days = w.days.map((_, i) => (i === oct15 ? 2538 : i >= oct15 - 30 && i <= oct15 + 30 ? 40 : 0));
    const active = days.map((n, i) => (n > 0 ? i : -1)).filter((i) => i >= 0);
    const x: Wrapped = { ...w, days, activeIndexes: active, activeDays: active.length, firstIndex: active[0] ?? 0, lastIndex: active[active.length - 1] ?? 0, busiestDay: { index: oct15, count: 2538 }, weekdays: [6581, 4779, 5715, 9026, 7074, 3512, 2930] };
    const svg = buildCards(x, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "punched")?.svg ?? "";
    expect(svg).toContain(">peak day <");
    expect(svg).toContain(">oct 15</tspan>");
    expect(svg).toContain(">2,538</tspan>");
    expect(svg).toContain(">thursdays</tspan>");
    const week = /<g data-weekdays="">(.*?)<\/g>/.exec(svg)?.[1] ?? "";
    expect(week.match(/<rect /g)?.length).toBe(7);
    expect(week.match(new RegExp('<rect [^>]*fill="' + PALETTE.dark.accent + '"', "g"))?.length).toBe(1);
    for (const d of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) expect(week).toContain(">" + d + "<");
    expect(week).toContain(">9,026<");
  });

  it("names top projects and skips generic parent folders, even from an older wrapped.json", async () => {
    const { w } = await run();
    const projects = [{ name: "projects", prompts: 900 }, { name: "t3code", prompts: 800 }, { name: "code", prompts: 500 }, { name: "aiwrapped", prompts: 300 }];
    const card = buildCards({ ...w, projects }, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "projects");
    expect(card?.title).toBe("top projects");
    expect(card?.svg).toContain(">top projects<");
    expect(card?.svg).toContain(">t3code<");
    expect(card?.svg).toContain(">aiwrapped<");
    expect(card?.svg).not.toMatch(/>projects<|>code</);
    expect(buildCards({ ...w, projects: [{ name: "projects", prompts: 9 }] }, { roast: false, hideProjects: false, today: 334 }).map((c) => c.slug)).not.toContain("projects");
  });

  it("never says we need to talk", async () => {
    const { w } = await run();
    const cards = [...buildCards(w, { roast: true, hideProjects: false, today: 334 }), totalCard(w), roastSquare(w)].filter((c) => c !== null);
    for (const card of cards) {
      expect(card.svg, card.slug).not.toMatch(/need to talk/i);
      expect(card.title, card.slug).not.toMatch(/need to talk/i);
    }
    const roastCard = cards.find((c) => c.slug === "roast");
    expect(roastCard?.title).toBe("off the record");
    expect(roastCard?.svg).toContain(">off the record<");
    expect(roastSquare(w)?.svg).toContain(">off the record<");
    expect(roastSquare(w)?.svg).toContain(">npx aiwrap --roast<");
    expect(viewer(w, [])).not.toMatch(/need to talk/i);
    for (const f of ["cards/cards.ts", "persona.ts", "html.ts", "share.ts"]) expect(readFileSync(join(import.meta.dirname, f), "utf8"), f).not.toMatch(/need to talk/i);
  });

  it("roasts with findings no other card shows", async () => {
    const { w } = await run();
    const heavy: Wrapped = {
      ...w,
      prompts: 39_617,
      sessions: 23_303,
      agentPrompts: 5_980,
      avgPromptWords: 449,
      cost: 93_662,
      wordsRead: 15_043_718,
      weekendPct: 16,
      longestSession: { prompts: 674, replies: 3_075 },
      vibes: { please: 12_601, thanks: 9_457, swears: 604, broken: 1_015, caps: 4, absolutelyRight: 0, apologies: 80 },
      // What an older aiwrapped saved: every roast repeats the totals or the vibes card.
      roasts: [
        { stat: "1,015×", line: 'you told your ai some version of "still not working."' },
        { stat: "604×", line: "you swore at a computer. it did not care." },
        { stat: "$93,662", line: "is roughly what this would cost at api prices. your landlord would like a word." },
      ],
    };
    const fresh = finish(heavy, true, Date.parse("2026-12-01T00:00:00Z")).roasts;
    expect(fresh.map((r) => r.stat)).toEqual(["674 prompts", "449 words", "5,980"]);
    const svg = buildCards(heavy, { roast: true, hideProjects: false, today: 334 }).find((c) => c.slug === "roast")?.svg ?? "";
    expect(svg).toContain(">674 prompts<");
    expect(svg).toContain(">449 words<");
    // An editorial layout: no fake progress bars, no bullet dots, one skull by the label.
    expect(svg).not.toMatch(/data-gauge|<circle /);
    expect(svg.match(/data-emoji="skull"/g)?.length).toBe(1);
    expect(svg).not.toMatch(/>\$93,662<|>1,015×<|>604×</);
    expect(roastSquare(heavy)?.svg).toContain(">674 prompts<");
    // "absolutely right" shows on the vibes card whenever it is counted, so the roast never repeats it.
    const right: Wrapped = { ...heavy, longestSession: { prompts: 3, replies: 3 }, avgPromptWords: 30, vibes: { ...heavy.vibes, absolutelyRight: 203 } };
    expect(finish(right, true, 0).roasts.map((r) => r.stat)).not.toContain("203×");
    expect(buildCards({ ...right, roasts: [{ stat: "203×", line: "saved" }] }, { roast: true, hideProjects: false, today: 334 }).find((c) => c.slug === "roast")?.svg).not.toContain(">203×<");
    // Compact roast stats ("13k×") also dedupe against full counts ("13,000") shown on vibes, and wordsRead when cost is 0.
    const bigVibes: Wrapped = { ...heavy, vibes: { ...heavy.vibes, absolutelyRight: 13_000, swears: 12_000 }, roasts: [{ stat: "13k×", line: "saved right" }, { stat: "12k×", line: "saved swears" }] };
    expect(finish(bigVibes, true, 0).roasts.map((r) => r.stat)).toEqual(["1,015×", "674 prompts", "449 words"]);
    const bigRoastSvg = buildCards(bigVibes, { roast: true, hideProjects: false, today: 334 }).find((c) => c.slug === "roast")?.svg ?? "";
    expect(bigRoastSvg).toContain(">674 prompts<");
    expect(bigRoastSvg).not.toMatch(/>13k×<|>12k×</);
    const noCost: Wrapped = { ...heavy, cost: 0, wordsRead: 2, prompts: 0, sessions: 0, agentPrompts: 0, avgPromptWords: 0, weekendPct: 0, longestSession: { prompts: 0, replies: 1 }, code: { added: 0, removed: 0, toolCalls: 0, shell: 0 }, vibes: { please: 0, thanks: 0, swears: 0, broken: 0, caps: 4, absolutelyRight: 0, apologies: 0 } };
    expect(finish(noCost, true, 0).roasts[0]?.stat).toBe("4×");
    const twoWordsOnly: Wrapped = { ...noCost, busiestDay: { index: 0, count: 0 }, lateNightPct: 0, vibes: { ...noCost.vibes, caps: 0 }, roasts: [] };
    expect(finish(twoWordsOnly, true, 0).roasts).toEqual([]);
    // A tiny history with fewer than three fresh findings still fills the card from the repeats.
    const tiny: Wrapped = { ...heavy, prompts: 5, agentPrompts: 0, avgPromptWords: 30, wordsRead: 0, weekendPct: 0, longestSession: { prompts: 3, replies: 3 }, code: { ...heavy.code, removed: 0 }, vibes: { ...heavy.vibes, apologies: 0, caps: 0 } };
    expect(finish(tiny, true, 0).roasts.map((r) => r.stat)).toEqual(["1,015×", "604×", "$93,662"]);
  });

  it("escapes persona.key in the class emblem and skips weekday chart for reply-only histories", async () => {
    const { w } = await run();
    const quoted: Wrapped = { ...w, persona: { ...w.persona, key: 'R&D "night"' } };
    const classCard = buildCards(quoted, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "class");
    expect(classCard?.svg).toContain('data-emblem="R&amp;D &quot;night&quot;"');
    // An unknown key falls back to sparkles; a known one gets its own emoji.
    expect(classCard?.svg).toContain('data-emoji="sparkles"');
    expect(buildCards({ ...w, persona: { ...w.persona, key: "night" } }, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "class")?.svg).toContain('data-emoji="moon"');
    expect(toPng(classCard?.svg ?? "").subarray(1, 4).toString()).toBe("PNG");
    const replyOnly: Wrapped = { ...w, prompts: 0, weekdays: [0, 0, 0, 0, 0, 0, 0], busiestDay: { index: 0, count: 0 } };
    const punchedSvg = buildCards(replyOnly, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "punched")?.svg ?? "";
    expect(punchedSvg).not.toContain("busiest on");
    expect(punchedSvg).not.toContain("data-weekdays");
  });

  it("keeps every text color readable on its surface", () => {
    const lum = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    const contrast = (a: string, b: string): number => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const tone of [PALETTE.light, PALETTE.dark, PALETTE.cobalt])
      for (const ink of [tone.ink, tone.ink2, tone.ink3, tone.accent]) expect(contrast(ink, tone.bg)).toBeGreaterThanOrEqual(4.5);
    // Data marks (prompt bars, active calendar dots, dial spokes, ranked bars) clear 3:1 against their adjoining surface.
    expect(contrast(PALETTE.light.mid, PALETTE.light.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(PALETTE.dark.mid, PALETTE.dark.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(PALETTE.dark.mid, PALETTE.dark.faint)).toBeGreaterThanOrEqual(3);
    for (const c of PALETTE.light.ranked) {
      expect(contrast(c, PALETTE.light.bg)).toBeGreaterThanOrEqual(3);
      expect(contrast(c, PALETTE.light.faint)).toBeGreaterThanOrEqual(3);
    }
    for (const c of PALETTE.dark.ranked) expect(contrast(c, PALETTE.dark.bg)).toBeGreaterThanOrEqual(3);
  });

  it("clips wide names on the total square before the year label", async () => {
    const { w } = await run();
    const wide = "W".repeat(24);
    const svg = totalCard({ ...w, name: wide }).svg;
    expect(svg).not.toContain(">" + wide.toLowerCase());
    expect(svg).toContain("…");
  });

  it("preserves dollar replacement sequences in slide titles", async () => {
    const { w } = await run(["codex"]);
    const card = buildCards(w, { roast: false, hideProjects: false, today: 334 })[0]!;
    const html = viewer(w, [{ file: "01-cover.png", title: "Dollar $' apostrophe", png: Buffer.from("png"), svg: card.svg }]);
    expect(html).toContain(`aria-label="Dollar $' apostrophe"`);
    expect(html).not.toContain('aria-label="Dollar xmlns=');
  });

  it("handles Object.prototype property names as model labels", async () => {
    const { w } = await run();
    const svg = buildCards({ ...w, models: [{ id: "constructor", label: "constructor", replies: 10 }] }, { roast: false, hideProjects: false, today: 334 }).find((c) => c.slug === "models")?.svg ?? "";
    expect(svg).toContain(">Constructor<");
    expect(svg).not.toContain("native code");
  });

  it("distinguishes pre-log days from inactive days on the calendar", async () => {
    const { w } = await run();
    const sep10 = Math.round((Date.UTC(2026, 8, 10) - Date.UTC(2026, 0, 1)) / 86_400_000);
    const sep12 = sep10 + 2;
    const days = w.days.map((_, i) => (i === sep10 || i === sep12 ? 5 : 0));
    const partial: Wrapped = { ...w, days, activeIndexes: [sep10, sep12], activeDays: 2, firstIndex: sep10, lastIndex: sep12 };
    const svg = buildCards(partial, { roast: false, hideProjects: false, today: sep12 + 5 }).find((c) => c.slug === "punched")?.svg ?? "";
    expect(svg).toContain(">sep 10 to sep 12<");
    expect(svg).toContain(">before logs<");
    expect(svg).toContain('fill="none" stroke="' + PALETTE.dark.mid + '" stroke-width="1.5"');
    expect(svg).toContain('stroke-dasharray="3 3"');
    expect(svg).toContain('fill="' + PALETTE.dark.mid + '"');
    expect(svg).toContain('fill="' + PALETTE.dark.ink2 + '"');
  });

  it("paints every card with one accent and no extra hues", async () => {
    const { w } = await run();
    const allowed = new Set([PALETTE.light, PALETTE.dark, PALETTE.cobalt].flatMap((t) => [t.bg, t.ink, t.ink2, t.ink3, t.accent, t.faint, t.mid, ...t.ranked]).concat("#FFFFFF", "#000000"));
    const cards = [...buildCards(w, { roast: true, hideProjects: false, today: 334 }), totalCard(w)];
    for (const card of cards) {
      const colors = new Set(card.svg.match(/#[0-9A-Fa-f]{6}\b/g) ?? []);
      for (const color of colors) expect(allowed.has(color), card.slug + " uses " + color).toBe(true);
      expect(card.svg, card.slug).not.toMatch(/linearGradient|<line [^>]*y1="(\d+)"[^>]*y2="\1"/);
    }
  });

  it("keeps the share button hidden unless sharing is supported", async () => {
    const { w } = await run(["codex"]);
    const html = viewer(w, []);
    expect(html).toContain(".btn[hidden] { display: none; }");
    expect(html).toMatch(/id="share" type="button" hidden/);
  });

  it("draws every card flat: no gradients, no blurs, no glows", async () => {
    const { w } = await run();
    const cards = [...buildCards(w, { roast: true, hideProjects: false, today: 334 }), totalCard(w), roastSquare(w)].filter((c) => c !== null);
    expect(cards.length).toBeGreaterThanOrEqual(12);
    for (const card of cards) {
      expect(card.svg, card.slug).not.toMatch(/<linearGradient|<radialGradient|<feGaussianBlur|<filter|url\(#r\d/);
      // The only defs left are clip paths for rounded bar ends and the bundled emoji PNGs.
      for (const m of card.svg.matchAll(/url\(#([a-z]+)\d+\)/g)) expect(m[1], card.slug).toBe("c");
      for (const m of card.svg.matchAll(/<image [^>]*href="([^"]{0,22})/g)) expect(m[1], card.slug).toBe("data:image/png;base64,");
    }
    // Surfaces are pure flat colors.
    expect([PALETTE.dark.bg, PALETTE.light.bg, PALETTE.cobalt.bg]).toEqual(["#0A0A0B", "#FFFFFF", "#1B4DFF"]);
  });

  it("keeps story cards to the statement and the command, with no header bar", async () => {
    const { w } = await run();
    for (const card of buildCards(w, { roast: true, hideProjects: false, today: 334 })) {
      expect(card.svg, card.slug).not.toContain(">aiwrap<");
      expect(card.svg, card.slug).toContain(">npx aiwrap<");
      // Inter Display or Inter, Medium or SemiBold, nothing else.
      for (const m of card.svg.matchAll(/font-family="([^"]+)" font-weight="(\d+)"/g)) {
        expect(["Inter", "Inter Display"], card.slug).toContain(m[1]);
        expect(["500", "600"], card.slug).toContain(m[2]);
      }
    }
  });

  it("embeds escaped data, a matching script hash and the live cards in the viewer", async () => {
    const { w } = await run();
    const evil = { ...w, name: "</script><script>alert(1)</script>" };
    const cards = buildCards(evil, { roast: true, hideProjects: false, today: 334 });
    const slides = cards.map((c, i) => ({ file: String(i + 1).padStart(2, "0") + "-" + c.slug + ".png", title: c.title, png: Buffer.from("png"), svg: c.svg }));
    const squares = [totalCard(evil), roastSquare(evil)].filter((c) => c !== null).map((c) => ({ file: "00-" + c.slug + ".png", title: c.title, png: Buffer.from("png"), svg: c.svg }));
    const html = viewer(evil, slides, squares);
    expect(html).not.toContain("<script>alert(1)");
    const json = /<script type="application\/json" id="aw-data">([^<]*)<\/script>/.exec(html)?.[1] ?? "";
    const data: unknown = JSON.parse(json);
    expect(data).toMatchObject({ name: evil.name, year: 2026 });
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    const hash = "sha256-" + createHash("sha256").update(script).digest("base64");
    expect(html).toContain("script-src '" + hash + "'");
    expect(html).toMatch(/default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'/);
    // Every story slide is inline and animated; the squares for X stay out of the story and sit in the grid.
    expect(html.match(/<figure class="slide/g)?.length).toBe(slides.length);
    expect(html).not.toMatch(/<figure[^>]*square/);
    expect(html).toContain(">share for x<");
    expect(html).toContain('id="xthumbs"');
    expect(html).toMatch(/id="savex" download hidden/);
    expect((data as { files: { file: string; square: boolean }[] }).files.filter((f) => f.square).map((f) => f.file)).toEqual(["00-total-square.png", "00-roast-square.png"]);
    // Autoplay holds each chapter long enough to read.
    const durs = [...html.matchAll(/data-dur="(\d+)"/g)].map((m) => Number(m[1]));
    expect(durs.length).toBe(slides.length);
    for (const d of durs) expect(d).toBeGreaterThanOrEqual(4800);
    expect(html).toContain('class="k k-rise"');
    expect(html).toContain("data-count");
    const ids = [...html.matchAll(/ id="(s\d+-[ce]\d+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    // Emoji <use> links point at their own slide's <image>, so inline slides never borrow each other's defs.
    const refs = [...html.matchAll(/<use href="#([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref).toMatch(/^s\d+-e\d+$/);
      expect(ids).toContain(ref);
    }
    const classAt = slides.findIndex((sl) => sl.file.endsWith("-class.png"));
    expect(classAt).toBeGreaterThan(0);
    expect(html).toContain(`<use href="#s${classAt}-e`);
    expect(html).toMatch(/@font-face \{ font-family: "Inter Display"; font-weight: 600;/);
    expect(html).toMatch(/id="video" type="button" hidden/);
  });

  it("renders the viewer with no slides and guards the script", async () => {
    const { w } = await run(["codex"]);
    const html = viewer(w, []);
    expect(html).not.toContain("<figure");
    expect(html).toContain("if (slides.length === 0)");
    expect(html.indexOf("if (slides.length === 0)")).toBeLessThan(html.indexOf("const counters"));
  });

  it("cuts about eighteen seconds from the beat cards, about two seconds a card", () => {
    const files = ["01-cover", "02-receipts", "03-punched", "04-prompts", "05-peak-hour", "06-tools", "07-models", "08-code", "09-vibes", "10-projects", "11-class", "12-roast", "13-spec-sheet", "00-total-square"].map((f) => ({ file: f + ".png" }));
    const beats = pickBeats(files);
    expect(beats.map((b) => b.file)).toEqual(["01-cover.png", "02-receipts.png", "03-punched.png", "04-prompts.png", "05-peak-hour.png", "07-models.png", "09-vibes.png", "11-class.png", "12-roast.png", "13-spec-sheet.png"]);
    const d = beatDurations(beats.length);
    expect(cutLength(d)).toBeCloseTo(18, 1);
    for (const x of d.slice(1, -1)) expect(x).toBeGreaterThanOrEqual(1.8), expect(x).toBeLessThanOrEqual(2.1);
    expect(pickBeats(files.slice(0, 3)).length).toBe(3);
    expect(cutLength(beatDurations(9))).toBeCloseTo(18, 1);
    const eight = cutLength(beatDurations(8));
    expect(eight).toBeGreaterThanOrEqual(17), expect(eight).toBeLessThanOrEqual(19);
  });

  it("skips the video cleanly without ffmpeg", async () => {
    const r = await makeVideo([{ file: "01-cover.png", png: new Uint8Array(8) }], { bin: join(root, "no-such-ffmpeg") });
    expect(r).toMatchObject({ kind: "skipped", reason: "no-ffmpeg" });
  });

  it.skipIf(!ffmpeg)("skips the video cleanly if TMPDIR is unusable", async () => {
    const prev = process.env.TMPDIR;
    process.env.TMPDIR = join(root, "no-such-tmpdir");
    try {
      const r = await makeVideo([{ file: "01-cover.png", png: new Uint8Array(8) }]);
      expect(r).toMatchObject({ kind: "skipped", reason: "failed" });
    } finally {
      if (prev === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prev;
    }
  });

  it.skipIf(!ffmpeg)("writes wrapped.mp4 with the cards and tracks it, and drops it with --no-video", async () => {
    const { w } = await run();
    const out = join(root, "out-video");
    const made = await writeOut(w, out, { roast: true, hideProjects: false, now: Date.parse("2026-12-01T00:00:00Z"), open: false, video: true });
    expect(made.video?.kind).toBe("made");
    const mp4 = readFileSync(join(out, "wrapped.mp4"));
    expect(mp4.length).toBeGreaterThan(10_000);
    expect(mp4.subarray(4, 8).toString()).toBe("ftyp");
    const manifest = JSON.parse(readFileSync(join(out, ".aiwrapped-files.json"), "utf8")) as { files: Record<string, string[]> };
    expect(manifest.files["wrapped.mp4"]).toEqual([createHash("sha256").update(mp4).digest("hex")]);
    const probe = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,pix_fmt:format=duration", "-of", "json", join(out, "wrapped.mp4")], { encoding: "utf8" });
    const info = JSON.parse(probe) as { streams: { codec_name: string; width: number; height: number; pix_fmt: string }[]; format: { duration: string } };
    expect(info.streams[0]).toEqual({ codec_name: "h264", width: 1080, height: 1920, pix_fmt: "yuv420p" });
    expect(Math.abs(Number(info.format.duration) - 18)).toBeLessThan(1);
    // The story deck in index.html plays only story cards; the squares wait in the grid.
    const page = readFileSync(join(out, "index.html"), "utf8");
    expect(page.match(/<figure class="slide/g)?.length).toBe(buildCards(w, { roast: true, hideProjects: false, today: 334 }).length);
    expect(page).not.toMatch(/data-file="00-/);
    // A missing ffmpeg leaves the cards and removes the stale video it owned.
    const missing = await writeOut(w, out, { roast: true, hideProjects: false, now: Date.parse("2026-12-01T00:00:00Z"), open: false, video: true, ffmpeg: join(root, "no-such-ffmpeg") });
    expect(missing.video).toMatchObject({ kind: "skipped", reason: "no-ffmpeg" });
    expect(existsSync(join(out, "wrapped.mp4"))).toBe(false);
    expect(existsSync(join(out, "index.html"))).toBe(true);
    const skipped = await writeOut(w, out, { roast: true, hideProjects: false, now: Date.parse("2026-12-01T00:00:00Z"), open: false, video: false });
    expect(skipped.video).toBeNull();
    expect(Object.keys((JSON.parse(readFileSync(join(out, ".aiwrapped-files.json"), "utf8")) as { files: object }).files)).not.toContain("wrapped.mp4");
  });
});

/** Big-endian byte builder for synthetic font files. */
class Bytes {
  private readonly parts: Buffer[] = [];
  u16(...v: number[]): this {
    for (const x of v) this.parts.push(Buffer.from([(x >> 8) & 0xff, x & 0xff]));
    return this;
  }
  u32(...v: number[]): this {
    for (const x of v) {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(x >>> 0);
      this.parts.push(b);
    }
    return this;
  }
  tag(t: string): this {
    this.parts.push(Buffer.from(t, "latin1"));
    return this;
  }
  raw(b: Uint8Array): this {
    this.parts.push(Buffer.from(b));
    return this;
  }
  get length(): number {
    return this.parts.reduce((n, p) => n + p.length, 0);
  }
  done(): Buffer {
    return Buffer.concat(this.parts);
  }
}

const solidPng = (fill: string) => Buffer.from(new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="${fill}"/></svg>`).render().asPng());
const RED = solidPng("#f00");
const BLUE = solidPng("#00f");
const GREEN = solidPng("#0f0");
const asUrl = (png: Uint8Array) => "data:image/png;base64," + Buffer.from(png).toString("base64");
const bundledFile = (key: string) => asUrl(readFileSync(join(EMOJI_DIR, key + ".png")));

const FONT_GLYPHS = 6;
const glyphRecord = (type: string, data: Uint8Array) => new Bytes().u16(0, 0).tag(type).raw(data).done();

/** One sbix strike: header, `FONT_GLYPHS + 1` offsets from the strike start, then the glyph records. */
function sbixStrike(ppem: number, glyphs: (Buffer | null)[]): Buffer {
  const head = 4 + (FONT_GLYPHS + 1) * 4;
  const offsets: number[] = [];
  let at = head;
  for (const g of glyphs) {
    offsets.push(at);
    at += g?.length ?? 0;
  }
  offsets.push(at);
  const b = new Bytes().u16(ppem, 72).u32(...offsets);
  for (const g of glyphs) if (g) b.raw(g);
  return b.done();
}

/** Rewrites glyph `gid`'s start and end offsets in a strike built by `sbixStrike`. */
function setGlyphRange(strike: Buffer, gid: number, start: number, end: number): Buffer {
  const out = Buffer.from(strike);
  out.writeUInt32BE(start, 4 + gid * 4);
  out.writeUInt32BE(end, 8 + gid * 4);
  return out;
}

const truncatedPng = (png: Buffer) => png.subarray(0, png.length - 12); // drops the IEND chunk
const brokenPng = () => {
  const broken = Buffer.from(RED);
  broken[1] = 0x51;
  return broken;
};
const smallStrike = (fire: Buffer = GREEN) =>
  sbixStrike(20, [null, glyphRecord("png ", fire), null, null, glyphRecord("jpg ", RED), glyphRecord("png ", GREEN)]);
const largeStrike = (fire: Buffer = RED) =>
  sbixStrike(160, [null, glyphRecord("png ", fire), glyphRecord("png ", BLUE), glyphRecord("dupe", new Bytes().u16(2).done()), glyphRecord("jpg ", RED), glyphRecord("png ", brokenPng())]);

type FontTable = "cmap" | "maxp" | "sbix";
type FontSpec = {
  collection?: boolean;
  /** The table directory's length for a table, when it should differ from the bytes written. */
  declared?: Partial<Record<FontTable, number>>;
  /** The format 12 and format 4 subtables' own length fields. */
  f12Length?: number;
  f4Length?: number;
  /** sbix strikes in table order. */
  strikes?: Buffer[];
};

/**
 * A minimal emoji font: fire (format 12) → red at 160 ppem; zap (format 4, glyph array) → blue;
 * sun (format 4, delta) → a `dupe` of zap; moon → JPEG only; rage → broken PNG at 160, green at 20.
 */
function emojiFont(spec: FontSpec = {}): Buffer {
  const { collection = true, declared = {}, strikes = [smallStrike(), largeStrike()] } = spec;
  const maxp = new Bytes().u32(0x00005000).u16(FONT_GLYPHS).done();
  const f12 = new Bytes().u16(12, 0).u32(spec.f12Length ?? 16 + 3 * 12, 0, 3).u32(0x1f319, 0x1f319, 4).u32(0x1f525, 0x1f525, 1).u32(0x1f92c, 0x1f92c, 5).done();
  const segs = 3;
  const f4 = new Bytes()
    .u16(4, spec.f4Length ?? 16 + segs * 8 + 2, 0, segs * 2, 4, 1, 2)
    .u16(0x2600, 0x26a1, 0xffff, 0)
    .u16(0x2600, 0x26a1, 0xffff)
    .u16((3 - 0x2600) & 0xffff, 0, 1)
    .u16(0, 4, 0)
    .u16(2)
    .done();
  const cmap = new Bytes().u16(0, 2).u16(0, 4).u32(20).u16(3, 1).u32(20 + f12.length).raw(f12).raw(f4).done();
  const sbixHead = 8 + strikes.length * 4;
  const strikeOffsets: number[] = [];
  let strikeAt = sbixHead;
  for (const s of strikes) {
    strikeOffsets.push(strikeAt);
    strikeAt += s.length;
  }
  const sbix = new Bytes().u16(1, 1).u32(strikes.length, ...strikeOffsets).raw(Buffer.concat(strikes)).done();

  const tables: [FontTable, Buffer][] = [["cmap", cmap], ["maxp", maxp], ["sbix", sbix]];
  const dirAt = collection ? 16 : 0;
  let at = dirAt + 12 + tables.length * 16;
  const dir = new Bytes().u32(0x00010000).u16(tables.length, 0, 0, 0);
  const body = new Bytes();
  for (const [name, data] of tables) {
    dir.tag(name).u32(0, at, declared[name] ?? data.length);
    const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
    body.raw(padded);
    at += padded.length;
  }
  const head = collection ? new Bytes().tag("ttcf").u16(1, 0).u32(1, dirAt).done() : Buffer.alloc(0);
  return Buffer.concat([head, dir.done(), body.done()]);
}

/** Codepoint → PNG from an in-memory font, for the keys the fixture can hold. */
const FIXTURE_KEYS = ["fire", "zap", "sun", "rage", "moon"] as const;
function fixturePngs(font: Buffer): Record<(typeof FIXTURE_KEYS)[number], Buffer | undefined> {
  const cps = { fire: 0x1f525, zap: 0x26a1, sun: 0x2600, rage: 0x1f92c, moon: 0x1f319 } as const;
  const pngs = extractSbixPngs(bufferReader(font), Object.values(cps));
  const get = (cp: number) => {
    const png = pngs.get(cp);
    return png === undefined ? undefined : Buffer.from(png);
  };
  return { fire: get(cps.fire), zap: get(cps.zap), sun: get(cps.sun), rage: get(cps.rage), moon: get(cps.moon) };
}

describe("emoji font", () => {
  const dir = join(root, "fonts");
  const saved = process.env.AIWRAP_EMOJI_FONT;
  const savedLegacy = process.env.AIWRAPPED_EMOJI_FONT;
  const useFont = (setting: string) => {
    process.env.AIWRAP_EMOJI_FONT = setting;
    resetEmojiCache();
  };
  const writeFont = (name: string, bytes: Uint8Array) => {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, name);
    writeFileSync(p, bytes);
    return p;
  };
  afterEach(() => {
    if (saved === undefined) delete process.env.AIWRAP_EMOJI_FONT;
    else process.env.AIWRAP_EMOJI_FONT = saved;
    if (savedLegacy === undefined) delete process.env.AIWRAPPED_EMOJI_FONT;
    else process.env.AIWRAPPED_EMOJI_FONT = savedLegacy;
    resetEmojiCache();
  });

  it("picks the font from AIWRAP_EMOJI_FONT (or the older AIWRAPPED_EMOJI_FONT), then Apple Color Emoji on macOS only", () => {
    expect(emojiFontSource({}, "darwin")).toEqual({ kind: "font", path: APPLE_EMOJI_FONT });
    expect(emojiFontSource({ AIWRAP_EMOJI_FONT: "" }, "darwin")).toEqual({ kind: "font", path: APPLE_EMOJI_FONT });
    expect(emojiFontSource({}, "linux")).toEqual({ kind: "bundled" });
    expect(emojiFontSource({}, "win32")).toEqual({ kind: "bundled" });
    expect(emojiFontSource({ AIWRAP_EMOJI_FONT: " NONE " }, "darwin")).toEqual({ kind: "bundled" });
    expect(emojiFontSource({ AIWRAP_EMOJI_FONT: "fallback" }, "darwin")).toEqual({ kind: "bundled" });
    expect(emojiFontSource({ AIWRAP_EMOJI_FONT: "/fonts/x.ttc" }, "linux")).toEqual({ kind: "font", path: "/fonts/x.ttc" });
    expect(emojiFontSource({ AIWRAPPED_EMOJI_FONT: "none" }, "darwin")).toEqual({ kind: "bundled" });
    expect(emojiFontSource({ AIWRAP_EMOJI_FONT: "/fonts/new.ttc", AIWRAPPED_EMOJI_FONT: "none" }, "darwin")).toEqual({ kind: "font", path: "/fonts/new.ttc" });
  });

  it("pulls the exact sbix PNGs out of a collection, reading the font once", () => {
    const path = writeFont("emoji.ttc", emojiFont());
    useFont(path);
    expect(emojiUrl("fire")).toBe(asUrl(RED)); // format 12, largest strike
    expect(emojiUrl("zap")).toBe(asUrl(BLUE)); // format 4 through the glyph id array
    expect(emojiUrl("sun")).toBe(asUrl(BLUE)); // format 4 delta, then a dupe of zap
    expect(emojiUrl("rage")).toBe(asUrl(GREEN)); // broken PNG at 160 ppem, so the 20 ppem one
    expect(emojiUrl("moon")).toBe(bundledFile("moon")); // JPEG only
    expect(emojiUrl("robot")).toBe(bundledFile("robot")); // not in the font
    rmSync(path);
    expect(emojiUrl("fire")).toBe(asUrl(RED));
    resetEmojiCache();
    expect(emojiUrl("fire")).toBe(bundledFile("fire"));
  });

  it("reads a single SFNT font and a buffer the same way", () => {
    const font = emojiFont({ collection: false });
    useFont(writeFont("emoji.ttf", font));
    expect(emojiUrl("fire")).toBe(asUrl(RED));
    expect(emojiUrl("zap")).toBe(asUrl(BLUE));
    const pngs = extractSbixPngs(bufferReader(emojiFont()), [0x1f525, 0x26a1, 0x2600, 0x1f92c, 0x1f319, 0x1f916]);
    expect([...pngs.keys()].sort()).toEqual([0x2600, 0x26a1, 0x1f525, 0x1f92c].sort());
    expect(Buffer.from(pngs.get(0x1f525) ?? [])).toEqual(RED);
  });

  it("falls back to the bundled Twemoji for missing, truncated or corrupt fonts", () => {
    const font = emojiFont();
    const garbage = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 2654435761) >>> 24));
    const settings = [
      "none",
      "fallback",
      join(dir, "no-such-font.ttc"),
      dir,
      writeFont("empty.ttc", Buffer.alloc(0)),
      writeFont("garbage.ttc", garbage),
      writeFont("header-only.ttc", font.subarray(0, 40)),
      writeFont("half.ttc", font.subarray(0, Math.floor(font.length / 2))),
    ];
    for (const setting of settings) {
      useFont(setting);
      for (const key of EMOJI) expect(emojiUrl(key), `${setting} ${key}`).toBe(bundledFile(key));
    }
  });

  it("never throws on randomly corrupted fonts", () => {
    const font = emojiFont();
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
    for (let i = 0; i < 150; i++) {
      const bad = Buffer.from(font);
      for (let j = 0; j < 1 + Math.floor(rand() * 6); j++) bad[Math.floor(rand() * bad.length)] = Math.floor(rand() * 256);
      useFont(writeFont("fuzz.ttc", bad));
      for (const key of EMOJI) expect(emojiUrl(key)).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    }
  });
  it("reads maxp only inside its declared length", () => {
    // The six maxp bytes are in the file, but the directory says the table is four bytes long.
    const font = emojiFont({ declared: { maxp: 4 } });
    expect(() => extractSbixPngs(bufferReader(font), [0x1f525])).toThrow(RangeError);
    useFont(writeFont("short-maxp.ttc", font));
    for (const key of EMOJI) expect(emojiUrl(key), key).toBe(bundledFile(key));
  });

  it("drops cmap subtables whose declared length doesn't hold their arrays", () => {
    // Format 12 claims room for one group but lists three: fire is unmapped, format 4 still works.
    expect(fixturePngs(emojiFont({ f12Length: 16 + 12 }))).toMatchObject({ fire: undefined, zap: BLUE, sun: BLUE });
    expect(fixturePngs(emojiFont({ f12Length: 15 }))).toMatchObject({ fire: undefined, zap: BLUE });
    expect(fixturePngs(emojiFont({ f12Length: 0xfff0 }))).toMatchObject({ fire: undefined, zap: BLUE });
    // Format 4 shorter than its header, or than its segment arrays: zap and sun are unmapped, fire still works.
    expect(fixturePngs(emojiFont({ f4Length: 13 }))).toMatchObject({ fire: RED, zap: undefined, sun: undefined });
    expect(fixturePngs(emojiFont({ f4Length: 30 }))).toMatchObject({ fire: RED, zap: undefined, sun: undefined });
    // Format 4 whose glyph id array entry for zap sits past the declared end; sun's delta mapping still works.
    expect(fixturePngs(emojiFont({ f4Length: 14 + 3 * 8 + 2 }))).toMatchObject({ fire: RED, zap: undefined, sun: BLUE });
    // Declared lengths shorter than the header that holds the count fields: dropped before the counts are read.
    expect(fixturePngs(emojiFont({ f12Length: 12 }))).toMatchObject({ fire: undefined, zap: BLUE, sun: BLUE });
    expect(fixturePngs(emojiFont({ f4Length: 4 }))).toMatchObject({ fire: RED, zap: undefined, sun: undefined });
    // The same undersized format 4 with the cmap table ending at its declared length.
    expect(fixturePngs(emojiFont({ f4Length: 4, declared: { cmap: 20 + 16 + 3 * 12 + 4 } }))).toMatchObject({ fire: RED, zap: undefined });
    // A cmap table declared too short to reach the format 4 subtable.
    const f12Bytes = 16 + 3 * 12;
    expect(fixturePngs(emojiFont({ declared: { cmap: 20 + f12Bytes } }))).toMatchObject({ fire: RED, zap: undefined });
    // Neither subtable usable: the font is rejected.
    expect(() => fixturePngs(emojiFont({ f12Length: 15, f4Length: 13 }))).toThrow();
  });

  it("keeps sbix glyphs inside their strike and the table", () => {
    // Rage at 160 ppem points past its strike into the next strike's bytes, which hold a whole red PNG record.
    const intruder = glyphRecord("png ", RED);
    const large = largeStrike();
    const crossing = setGlyphRange(large, 5, large.length, large.length + intruder.length);
    expect(fixturePngs(emojiFont({ strikes: [crossing, intruder, smallStrike()] }))).toMatchObject({ rage: GREEN, fire: RED });
    // A glyph whose end comes before its start. Offsets are shared, so zap's start moves too.
    expect(fixturePngs(emojiFont({ strikes: [smallStrike(), setGlyphRange(largeStrike(), 1, 100, 50)] }))).toMatchObject({ fire: GREEN, moon: undefined });
    // sbix declared too short to hold the 160 ppem strike's offsets: that strike is skipped.
    const small = smallStrike();
    const largeAt = 8 + 2 * 4 + small.length;
    expect(fixturePngs(emojiFont({ declared: { sbix: largeAt + 10 } }))).toMatchObject({ fire: GREEN, zap: undefined, rage: GREEN });
    // sbix ending inside the 160 ppem fire glyph.
    expect(fixturePngs(emojiFont({ declared: { sbix: largeAt + 4 + 7 * 4 + 20 } }))).toMatchObject({ fire: GREEN, zap: undefined });
  });

  it("checks the PNG's chunks, not just its signature", () => {
    expect(isWellFormedPng(RED)).toBe(true);
    expect(isWellFormedPng(truncatedPng(RED))).toBe(false);
    expect(isWellFormedPng(RED.subarray(0, 8))).toBe(false);
    expect(isWellFormedPng(Buffer.concat([RED, Buffer.alloc(1)]))).toBe(false);
    const badCrc = Buffer.from(RED);
    badCrc[29] ^= 0xff; // last byte of the IHDR CRC
    expect(isWellFormedPng(badCrc)).toBe(false);
    const zeroWidth = Buffer.from(RED);
    zeroWidth.writeUInt32BE(0, 16);
    expect(isWellFormedPng(zeroWidth)).toBe(false);
    expect(isWellFormedPng(brokenPng())).toBe(false);

    // A truncated 160 ppem PNG (good signature, no IEND) falls back to the 20 ppem one, then to the bundled file.
    expect(fixturePngs(emojiFont({ strikes: [smallStrike(), largeStrike(truncatedPng(RED))] }))).toMatchObject({ fire: GREEN, zap: BLUE });
    const bothTruncated = emojiFont({ strikes: [smallStrike(truncatedPng(GREEN)), largeStrike(truncatedPng(RED))] });
    expect(fixturePngs(bothTruncated)).toMatchObject({ fire: undefined, zap: BLUE });
    useFont(writeFont("truncated-png.ttc", bothTruncated));
    expect(emojiUrl("fire")).toBe(bundledFile("fire"));
    expect(emojiUrl("zap")).toBe(asUrl(BLUE));
  });

  it("follows a symlink to a font file", () => {
    const target = writeFont("linked.ttc", emojiFont());
    const link = join(dir, "link.ttc");
    rmSync(link, { force: true });
    symlinkSync(target, link);
    useFont(link);
    expect(emojiUrl("fire")).toBe(asUrl(RED));
  });

  it.skipIf(process.platform === "win32")("doesn't block on a FIFO or a symlink to one", () => {
    mkdirSync(dir, { recursive: true });
    const fifo = join(dir, "emoji.fifo");
    const link = join(dir, "fifo-link.ttc");
    rmSync(fifo, { force: true });
    rmSync(link, { force: true });
    execFileSync("mkfifo", [fifo]);
    symlinkSync(fifo, link);
    // A blocking open would wait for a writer forever. This helper becomes one after 10 s, so a regression fails
    // on the timing check below instead of hanging the run.
    const unblock = spawn("sh", ["-c", 'sleep 10 && exec 3<>"$1" && sleep 2', "sh", fifo], { stdio: "ignore" });
    try {
      for (const setting of [fifo, link]) {
        const started = Date.now();
        useFont(setting);
        for (const key of EMOJI) expect(emojiUrl(key), `${setting} ${key}`).toBe(bundledFile(key));
        expect(Date.now() - started, setting).toBeLessThan(5000);
      }
    } finally {
      unblock.kill();
    }
  });
});
