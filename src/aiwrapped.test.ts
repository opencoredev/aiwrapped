import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCards, totalCard } from "./cards/cards.js";
import { shareText } from "./share.js";
import { Clock } from "./clock.js";
import { Collector } from "./collector.js";
import { collect, discover } from "./discover.js";
import { toPng } from "./render.js";
import { cleanProject, computeStats } from "./stats.js";
import { analyze, countPatchLines, isInjected, lineCount, projectName } from "./text.js";
import { mergeWrapped } from "./merge.js";
import { viewer } from "./html.js";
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

async function run(ids?: string[]) {
  const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], imports: [join(root, "chatgpt.zip"), join(root, "claude-export")], homes: [] });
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
  });
});

describe("discovery", () => {
  it("finds every tool and every account", async () => {
    const { found } = await run();
    expect(found.sources.map((s) => s.id)).toEqual(["claude-code", "claude-code-2", "codex", "cursor", "chatgpt", "claude-ai"]);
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
    const found = await discover({ claudeDirs: [], codexDirs: [join(root, "codex-a"), join(root, "codex-b")], cursorDbs: [], imports: [], homes: [] });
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
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], imports: [], homes: [other] });
    const mine = found.sources.filter((s) => s.path.startsWith(other));
    expect(mine.map((s) => s.account)).toEqual(["me@work.dev", "me@work.dev"]);
    const c = new Collector(window);
    await collect(mine, found.bundles, c, () => {});
    const w = computeStats(c, mine, { year: 2026, timeZone: TZ, name: null, roast: false, now: Date.parse("2026-11-26T12:00:00Z") });
    expect([w.prompts, w.months[6], w.accountCount]).toEqual([2, 2, 1]);
    writeFileSync(join(other, ".claude-two", ".claude.json"), JSON.stringify({ theme: "dark" }));
    expect((await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], imports: [], homes: [other] })).sources.filter((s) => s.path.startsWith(other)).map((s) => s.account)).toEqual(["me@work.dev", join(other, ".claude-two")]);
    await expect(discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], imports: [], homes: [join(root, "missing-box")] })).rejects.toThrow(/no folder/);
    writeFileSync(join(root, "backup.tar.gz"), "x");
    await expect(discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], imports: [], homes: [join(root, "backup.tar.gz")] })).rejects.toThrow(/no folder/);
  });
  it("keeps account identity apart from path labels", async () => {
    const box = join(root, "archive@box.test");
    const row = (uuid: string) => ({ type: "user", uuid, sessionId: "id-" + uuid, timestamp: "2026-07-06T15:00:00Z", message: { role: "user", content: "go" } });
    writeClaude(join(box, ".claude"), "i1", [row("i1")]);
    writeClaude(join(box, ".claude-b"), "i2", [row("i2")]);
    writeFileSync(join(box, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "me@root.dev" } }));
    writeFileSync(join(box, ".claude", ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: " " } }));
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [], imports: [], homes: [box] });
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
      const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: order, imports: [], homes: [] });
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
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: [hollow, whole], imports: [], homes: [] });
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
      const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: order, imports: [], homes: [] });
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
      const found = await discover({ claudeDirs: order, codexDirs: [], cursorDbs: [], imports: [], homes: [] });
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
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: dbs, imports: [], homes: [] });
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
    const found = await discover({ claudeDirs: [], codexDirs: dirs, cursorDbs: [], imports: [], homes: [] });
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
    const found = await discover({ claudeDirs: [], codexDirs: homes.map((h) => h.dir), cursorDbs: [], imports: [], homes: [] });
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
      const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: order, imports: [], homes: [] });
      const mine = found.sources.filter((s) => order.includes(s.path));
      const c = new Collector(window);
      await collect(mine, found.bundles, c, () => {});
      const w = stats(c, mine);
      expect([w.prompts, w.replies, w.sessions, c.usage.reduce((n, u) => n + u.input, 0)]).toEqual([2, 4, 1, 1500]);
    }
  });
  const cursorRun = async (dbs: string[]) => {
    const found = await discover({ claudeDirs: [], codexDirs: [], cursorDbs: dbs, imports: [], homes: [] });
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
    expect(() => mergeWrapped([a, { ...b, accountKeys: [] }], { roast: false, now: 0, name: null })).toThrow(/older aiwrapped/);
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
  it("renders every card to a png", async () => {
    const { w } = await run();
    const cards = buildCards(w, { roast: true, hideProjects: false, today: 334 });
    expect(cards.length).toBeGreaterThanOrEqual(10);
    for (const card of cards) {
      expect(card.svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(toPng(card.svg).subarray(1, 4).toString()).toBe("PNG");
    }
    expect(toPng(totalCard(w).svg).subarray(1, 4).toString()).toBe("PNG");
    expect(shareText(w)).toContain("npx aiwrapped");
    expect(buildCards(w, { roast: false, hideProjects: true, today: 0 }).map((c) => c.slug)).not.toContain("projects");
  });
});
