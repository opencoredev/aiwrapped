import type { CodeEdit, Message, Source, TextCounts, ToolCall, Usage, Window } from "./types.js";
import { analyze } from "./text.js";

export class Collector {
  readonly messages: Message[] = [];
  readonly usage: Usage[] = [];
  readonly edits: CodeEdit[] = [];
  readonly toolCalls: ToolCall[] = [];
  private readonly seen = new Set<string>();
  readonly present = new Set<string>();

  readonly window: Window;

  constructor(window: Window) {
    this.window = window;
  }

  inWindow(ts: number): boolean {
    return Number.isFinite(ts) && ts >= this.window.start && ts < this.window.end;
  }

  once(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  message(source: Source, m: { ts: number; session: string; role: "user" | "assistant"; byAgent: boolean; text: string; model?: string | null; project?: string | null; counts?: TextCounts; counted?: boolean }): void {
    if (!this.inWindow(m.ts)) return;
    this.present.add(source.id);
    const counts = m.counts ?? analyze(m.text, m.role);
    this.messages.push({ ...counts, ts: m.ts, sourceId: source.id, session: source.id + ":" + m.session, role: m.role, byAgent: m.byAgent, counted: m.counted ?? true, model: m.model ?? null, project: m.project ?? null });
  }

  addUsage(source: Source, u: Omit<Usage, "sourceId">): void {
    if (!this.inWindow(u.ts)) return;
    this.present.add(source.id);
    if (u.input + u.output + u.cacheRead + u.cacheWrite <= 0) return;
    this.usage.push({ ...u, sourceId: source.id });
  }

  edit(source: Source, ts: number, added: number, removed: number): void {
    if (!this.inWindow(ts) || added + removed === 0) return;
    this.edits.push({ ts, sourceId: source.id, added, removed });
  }

  tool(source: Source, ts: number, shell: boolean): void {
    if (!this.inWindow(ts)) return;
    this.toolCalls.push({ ts, sourceId: source.id, shell });
  }
}
