export type ToolKind = "claude-code" | "codex" | "cursor" | "chatgpt" | "claude-ai" | "vibe";

export const TOOL_LABEL: Record<ToolKind, string> = {
  "claude-code": "claude code",
  codex: "codex",
  cursor: "cursor",
  chatgpt: "chatgpt",
  "claude-ai": "claude",
  vibe: "mistral vibe",
};

export interface Source {
  id: string;
  tool: ToolKind;
  account: string;
  email?: string;
  path: string;
  files: number;
  lastActive: number | null;
}

export interface TextCounts {
  words: number;
  please: number;
  thanks: number;
  swears: number;
  broken: number;
  caps: number;
  absolutelyRight: number;
  apologies: number;
}

export interface Message extends TextCounts {
  ts: number;
  sourceId: string;
  session: string;
  role: "user" | "assistant";
  byAgent: boolean;
  counted: boolean;
  model: string | null;
  project: string | null;
}

export interface Usage {
  ts: number;
  sourceId: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface CodeEdit {
  ts: number;
  sourceId: string;
  added: number;
  removed: number;
}

export interface ToolCall {
  ts: number;
  sourceId: string;
  shell: boolean;
}

export interface Window {
  start: number;
  end: number;
}
