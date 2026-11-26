import { dayLabel, hourLabel } from "../clock.js";
import { comma, compact, money } from "../format.js";
import type { Wrapped } from "../stats.js";
import { TOOL_LABEL, type ToolKind } from "../types.js";
import { fit, measure, wrap, type FontKey } from "./fonts.js";
import { CW, H, M, W, circle, doc, esc, lines, rect, seeded, text } from "./svg.js";

export interface Card { slug: string; title: string; svg: string }

export const PALETTE = { paper: "#E8DEC6", ink: "#151412", signal: "#FF4D17" } as const;
const P = PALETTE.paper;
const I = PALETTE.ink;
const S = PALETTE.signal;

type Sheet = "paper" | "ink" | "signal";
const BG: Record<Sheet, string> = { paper: P, ink: I, signal: S };
const FG: Record<Sheet, string> = { paper: I, ink: P, signal: I };
const ACCENT: Record<Sheet, string> = { paper: S, ink: S, signal: P };

const big = (n: number): string => (n >= 1e6 ? compact(n) : comma(n));
const upper = (s: string) => s.toUpperCase();

interface Frame { sheet: Sheet; body: string }

export function serial(w: Wrapped): string {
  let h = 0x811c9dc5;
  for (const ch of [w.year, w.prompts, w.replies, w.tokens.total, w.activeDays].join(":")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return "AW" + String(w.year).slice(2) + "-" + h.toString(16).toUpperCase().padStart(8, "0").slice(0, 6);
}

const hline = (y: number, color: string, op = 1, x1 = M, x2 = W - M) => rect(x1, y - 1, x2 - x1, 2, color, 'fill-opacity="' + op + '"');

function frame(w: Wrapped, f: Frame, index: number, total: number): string {
  const fg = FG[f.sheet];
  const ticks: string[] = [];
  for (let y = 200; y <= 1720; y += 40) ticks.push(rect(W - 36 - ((y - 200) % 200 === 0 ? 22 : 10), y, (y - 200) % 200 === 0 ? 22 : 10, 2, fg, 'fill-opacity="0.45"'));
  const owner = w.name ? w.name.toLowerCase() : "you";
  const chrome = [
    rect(36, 36, W - 72, H - 72, "none", 'stroke="' + fg + '" stroke-opacity="0.85" stroke-width="3"'),
    text("AI WRAPPED / " + w.year, { y: 112, size: 28, font: "monoBold", fill: fg, tracking: 0.08 }),
    text("SHEET " + String(index + 1).padStart(2, "0") + "/" + String(total).padStart(2, "0"), { x: W - M, y: 112, size: 28, font: "mono", fill: fg, anchor: "end", tracking: 0.08 }),
    hline(140, fg, 0.85),
    ticks.join(""),
    '<text transform="translate(66 ' + (H / 2) + ') rotate(-90)" text-anchor="middle" font-family="JetBrains Mono" font-weight="500" font-size="20" letter-spacing="3" fill="' + fg + '" fill-opacity="0.6">' + esc(serial(w) + " · ISSUED TO " + upper(owner) + " · " + w.timeZone.toUpperCase()) + "</text>",
    hline(1782, fg, 0.85),
    text("$ npx aiwrapped", { y: 1836, size: 28, font: "monoBold", fill: fg }),
    text("made locally. 0 bytes uploaded.", { x: W - M, y: 1836, size: 28, font: "mono", fill: fg, anchor: "end", opacity: 0.75 }),
  ].join("");
  return doc(BG[f.sheet], f.body + chrome);
}

const title = (s: string, sheet: Sheet, y = 300, size = 104) => text(s, { y, size, font: "serif", fill: FG[sheet] });

const HOLLERITH: Record<string, number[]> = { "-": [11], "/": [0, 1], ".": [12, 3, 8], $: [11, 3, 8], ":": [2, 8], "'": [5, 8] };
for (let d = 0; d <= 9; d++) HOLLERITH[String(d)] = [d];
"ABCDEFGHI".split("").forEach((c, i) => (HOLLERITH[c] = [12, i + 1]));
"JKLMNOPQR".split("").forEach((c, i) => (HOLLERITH[c] = [11, i + 1]));
"STUVWXYZ".split("").forEach((c, i) => (HOLLERITH[c] = [0, i + 2]));
const ROWS = [12, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function punchCard(x: number, y: number, w: number, h: number, message: string, card: string, hole: string, print: string): string {
  const cut = 36;
  const cols = 40;
  const chars = upper(message).slice(0, cols).padEnd(cols, " ").split("");
  const pitchX = (w - 40) / cols;
  const top = 78;
  const pitchY = (h - top - 26) / ROWS.length;
  const out = ['<path d="M' + (x + cut) + " " + y + " H" + (x + w) + " V" + (y + h) + " H" + x + " V" + (y + cut) + ' Z" fill="' + card + '"/>'];
  chars.forEach((ch, c) => {
    const cx = x + 20 + c * pitchX + pitchX / 2;
    if (ch !== " ") out.push(text(ch, { x: cx, y: y + 46, size: 22, font: "monoBold", fill: print, anchor: "middle" }));
    const punched = HOLLERITH[ch] ?? [];
    ROWS.forEach((row, r) => {
      const cy = y + top + r * pitchY + pitchY / 2;
      if (punched.includes(row)) out.push(rect(cx - 6, cy - 15, 12, 30, hole, 'rx="2"'));
      else if (row <= 9) out.push(text(String(row), { x: cx, y: cy + 7, size: 17, font: "mono", fill: print, anchor: "middle", opacity: 0.5 }));
    });
  });
  return out.join("");
}

function coverLine(w: Wrapped): string {
  const head = w.toolCount + (w.toolCount === 1 ? " TOOL" : " TOOLS") + " · " + w.accountCount + (w.accountCount === 1 ? " ACCOUNT" : " ACCOUNTS");
  const names = [...new Set(w.sources.map((s) => upper(s.label.replace(/ #\d+$/, ""))))].join(", ");
  const full = head + " · " + names;
  return fit(full, "mono", CW, 28, 0.04) >= 22 ? full : head;
}

function cover(w: Wrapped): Frame {
  const year = String(w.year);
  const msg = "AI WRAPPED " + w.year + (w.name ? " " + w.name : "") + " DAYS " + w.activeDays;
  return {
    sheet: "ink",
    body: [
      text(year, { y: 640, size: fit(year, "display", CW, 620, -0.01), font: "display", fill: P, tracking: -0.01 }),
      text(logWindow(w).partial ? comma(w.activeDays) + (w.activeDays === 1 ? " day" : " days") + " with ai," : "your year with ai,", { y: 790, size: 112, font: "serif", fill: S }),
      text("punched in.", { y: 900, size: 112, font: "serif", fill: S }),
      text(windowNote(w) || coverLine(w), { y: 990, size: Math.min(28, fit(coverLine(w), "mono", CW, 28, 0.04)), font: "mono", fill: P, opacity: 0.8, tracking: 0.04 }),
      punchCard(M, 1080, CW, 620, msg, P, I, I),
    ].join(""),
  };
}

function receipts(w: Wrapped): Frame {
  const rows: [string, string][] = [["DAYS WITH AI", comma(w.activeDays)]];
  rows.push(w.tokens.total > 0 ? [w.tokens.cacheRead > w.tokens.total / 2 ? "TOKENS, MOSTLY CACHE READS" : "TOKENS", compact(w.tokens.total)] : ["PROMPTS", big(w.prompts)]);
  rows.push(w.cost > 0 ? ["AT API PRICES, THAT WOULD COST", money(w.cost)] : ["WORDS READ BACK TO YOU", compact(w.wordsRead)]);
  const body = rows.map(([label, value], i) => {
    const y = 420 + i * 450;
    return [
      text(String(i + 1).padStart(2, "0") + "  " + label, { y, size: 30, font: "monoBold", fill: I, tracking: 0.06 }),
      text(value, { y: y + 345, size: fit(value, "display", CW, 320, -0.01), font: "display", fill: I, tracking: -0.01 }),
      i < 2 ? hline(y + 390, I, 0.85) : w.cost > 0 ? text("ESTIMATE FROM LOCAL LOGS. NOT A BILL.", { y: y + 410, size: 32, font: "monoBold", fill: I, tracking: 0.02 }) : "",
    ].join("");
  });
  return { sheet: "signal", body: title("the receipts.", "signal") + (windowNote(w) ? text(windowNote(w), { y: 352, size: 26, font: "monoBold", fill: I, tracking: 0.04 }) : "") + body.join("") };
}

export function logWindow(w: Wrapped): { from: number; partial: boolean; marks: boolean } {
  const from = w.activeIndexes.length > 0 ? w.firstIndex : 0;
  const partial = from > 7;
  return { from, partial, marks: partial && new Date(Date.UTC(w.year, 0, 1 + from)).getUTCDate() > 1 };
}

export function periodLabel(w: Wrapped): string {
  const { partial } = logWindow(w);
  const who = w.name ? w.name.toLowerCase() + "'s" : "my";
  return partial ? who + " ai logs, " + dayLabel(w.year, w.firstIndex) + " to " + dayLabel(w.year, w.lastIndex) : who + " " + w.year + " with ai";
}

function windowNote(w: Wrapped): string {
  return logWindow(w).partial ? upper(dayLabel(w.year, w.firstIndex) + " to " + dayLabel(w.year, w.lastIndex)) + " · LOCAL LOGS ONLY" : "";
}

function monthGrid(w: Wrapped, x0: number, y0: number, width: number, pitchY: number, holeH: number, labels: boolean, today: number): string {
  const active = new Set(w.activeIndexes);
  const { from, partial } = logWindow(w);
  const lab = labels ? 92 : 0;
  const pitchX = (width - lab) / 31;
  const ranked = w.days.map((n, i) => [n, i] as const).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const hot = new Set(ranked.slice(0, Math.ceil(ranked.length / 4)).map(([, i]) => i));
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const out: string[] = [];
  const first = partial ? new Date(Date.UTC(w.year, 0, 1 + from)).getUTCMonth() : 0;
  const k = Math.min(2.2, 12 / (12 - first));
  for (let m = first; m < 12; m++) {
    const cy = y0 + (m - first) * pitchY * k;
    if (labels) out.push(text(months[m]!, { x: x0, y: cy + 10, size: 26, font: "monoBold", fill: I }));
    const len = new Date(Date.UTC(w.year, m + 1, 0)).getUTCDate();
    for (let d = 1; d <= len; d++) {
      const idx = Math.round((Date.UTC(w.year, m, d) - Date.UTC(w.year, 0, 1)) / 86_400_000);
      const cx = x0 + lab + (d - 1) * pitchX + pitchX / 2;
      const n = w.days[idx] ?? 0;
      if (active.has(idx)) out.push(rect(cx - pitchX * 0.3, cy - (holeH * Math.min(k, 1.3)) / 2, pitchX * 0.6, holeH * Math.min(k, 1.3), hot.has(idx) && n > 0 ? S : I, 'rx="3"'));
      else if (partial && idx < from) out.push('<line x1="' + (cx - pitchX * 0.28).toFixed(1) + '" y1="' + (cy + holeH * 0.32).toFixed(1) + '" x2="' + (cx + pitchX * 0.28).toFixed(1) + '" y2="' + (cy - holeH * 0.32).toFixed(1) + '" stroke="' + I + '" stroke-opacity="0.22" stroke-width="2"/>');
      else if (idx > today) out.push(labels ? rect(cx - 6, cy - 6, 12, 12, "none", 'stroke="' + I + '" stroke-opacity="0.45" stroke-width="2"') : rect(cx - 4, cy - 4, 8, 8, "none", 'stroke="' + I + '" stroke-opacity="0.45" stroke-width="1.5"'));
      else out.push(circle(cx, cy, labels ? 5 : 3, I, 'fill-opacity="0.55"'));
    }
  }
  return out.join("");
}

function punched(w: Wrapped, today: number): Frame {
  const value = comma(w.activeDays);
  return {
    sheet: "paper",
    body: [
      title(logWindow(w).partial ? "your logged days." : "your year, punched.", "paper"),
      windowNote(w) ? text(windowNote(w), { y: 354, size: 26, font: "monoBold", fill: S, tracking: 0.04 }) : "",
      text(value, { y: 610, size: fit(value, "display", CW * 0.45, 260), font: "display", fill: I }),
      text("DAYS WITH AI", { x: M + Math.min(CW * 0.45, measure(value, "display", fit(value, "display", CW * 0.45, 260))) + 30, y: 520, size: 30, font: "monoBold", fill: I, tracking: 0.06 }),
      text("LONGEST STREAK " + w.longestStreak.days, { x: M + Math.min(CW * 0.45, measure(value, "display", fit(value, "display", CW * 0.45, 260))) + 30, y: 570, size: 30, font: "mono", fill: I, tracking: 0.06 }),
      text("BIGGEST DAY " + upper(dayLabel(w.year, w.busiestDay.index)), { x: M + Math.min(CW * 0.45, measure(value, "display", fit(value, "display", CW * 0.45, 260))) + 30, y: 610, size: 30, font: "mono", fill: I, tracking: 0.06 }),
      hline(670, I, 0.85),
      monthGrid(w, M, 750, CW, 80, 50, true, today),
      hline(1680, I, 0.85),
      rect(M, 1696, 14, 32, I, 'rx="2"'),
      text("ACTIVE", { x: M + 28, y: 1724, size: 30, font: "mono", fill: I }),
      rect(M + 190, 1696, 14, 32, S, 'rx="2"'),
      text("BUSIEST QUARTER OF PROMPT DAYS", { x: M + 218, y: 1724, size: 30, font: "mono", fill: I }),
      circle(M + 7, 1753, 5, I, 'fill-opacity="0.55"'),
      text("NO ACTIVITY", { x: M + 28, y: 1764, size: 30, font: "mono", fill: I }),
      rect(M + 290, 1747, 12, 12, "none", 'stroke="' + I + '" stroke-opacity="0.45" stroke-width="2"'),
      text("NOT YET", { x: M + 316, y: 1764, size: 30, font: "mono", fill: I }),
      logWindow(w).marks ? '<line x1="' + (M + 486) + '" y1="1766" x2="' + (M + 500) + '" y2="1740" stroke="' + I + '" stroke-opacity="0.5" stroke-width="3"/>' + text("BEFORE YOUR LOGS", { x: M + 514, y: 1764, size: 30, font: "mono", fill: I }) : "",
    ].join(""),
  };
}

function prompts(w: Wrapped): Frame {
  const value = big(w.prompts);
  const novels = w.wordsTyped / 90_000;
  const r = seeded(w.wordsTyped + 11);
  const books: string[] = [];
  const unit = [90_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 100].find((u) => w.wordsTyped / u >= 12) ?? 100;
  const count = Math.min(38, Math.max(1, Math.round(w.wordsTyped / unit)));
  const widths = Array.from({ length: count }, () => 14 + Math.floor(r() * 12));
  const heights = Array.from({ length: count }, () => 220 + Math.floor(r() * 140));
  const scale = Math.min(1.6, (CW - 6 * (count - 1)) / widths.reduce((a, b) => a + b, 0));
  const gap = count > 1 ? (CW - widths.reduce((a, b) => a + b * scale, 0)) / (count - 1) : 0;
  let x = M;
  widths.forEach((w0, i) => {
    const bw = w0 * scale;
    books.push(rect(x, 1700 - heights[i]!, bw, heights[i]!, i % 5 === 3 ? S : P, 'rx="2"'));
    x += bw + gap;
  });
  const pasted = w.prompts > 0 && w.wordsTyped / w.prompts > 80;
  const eq = [
    "= " + comma(w.wordsTyped) + (pasted ? " WORDS SENT" : " WORDS TYPED"),
    pasted ? "  (PASTES INCLUDED)" : "",
    "= " + (novels >= 1 ? novels.toFixed(novels >= 10 ? 0 : 1) + " NOVELS" : Math.max(1, Math.round(novels * 100)) + "% OF A NOVEL"),
    w.agentPrompts > 0 ? "+ " + big(w.agentPrompts) + " MORE SENT BY YOUR AGENTS" : "",
  ].filter(Boolean);
  return {
    sheet: "ink",
    body: [
      title("you sent", "ink"),
      text(value, { y: 760, size: fit(value, "display", CW, 470, -0.01), font: "display", fill: S, tracking: -0.01 }),
      text("PROMPTS", { y: 850, size: 44, font: "monoBold", fill: P, tracking: 0.2 }),
      lines(eq, { y: 1000, size: 38, font: "mono", fill: P, lineHeight: 62, tracking: 0.02 }),
      books.join(""),
      hline(1702, P, 0.85),
      text("EACH SPINE = " + comma(unit) + " WORDS" + (count < Math.round(w.wordsTyped / unit) ? " · SHELF SHOWS " + count + " OF " + comma(Math.round(w.wordsTyped / unit)) : ""), { x: W - M, y: 1748, size: Math.min(30, fit("EACH SPINE = " + comma(unit) + " WORDS · SHELF SHOWS 38 OF 9,999", "mono", CW, 30)), font: "mono", fill: P, anchor: "end", opacity: 0.8 }),
    ].join(""),
  };
}

function dial(w: Wrapped): Frame {
  const cx = W / 2;
  const cy = 940;
  const max = Math.max(1, ...w.hours);
  const out: string[] = [circle(cx, cy, 430, "none", 'stroke="' + I + '" stroke-width="3"'), circle(cx, cy, 110, "none", 'stroke="' + I + '" stroke-width="2" stroke-opacity="0.5"')];
  for (let t = 0; t < 96; t++) {
    const a = (t / 96) * Math.PI * 2 - Math.PI / 2;
    const r0 = t % 4 === 0 ? 400 : 414;
    out.push('<line x1="' + (cx + Math.cos(a) * r0).toFixed(1) + '" y1="' + (cy + Math.sin(a) * r0).toFixed(1) + '" x2="' + (cx + Math.cos(a) * 430).toFixed(1) + '" y2="' + (cy + Math.sin(a) * 430).toFixed(1) + '" stroke="' + I + '" stroke-width="' + (t % 4 === 0 ? 3 : 1.5) + '"/>');
  }
  w.hours.forEach((n, h) => {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const r1 = 140 + (n / max) * 200;
    out.push('<line x1="' + (cx + Math.cos(a) * 140).toFixed(1) + '" y1="' + (cy + Math.sin(a) * 140).toFixed(1) + '" x2="' + (cx + Math.cos(a) * r1).toFixed(1) + '" y2="' + (cy + Math.sin(a) * r1).toFixed(1) + '" stroke="' + (h === w.peakHour ? S : I) + '" stroke-width="22" stroke-linecap="butt"/>');
    out.push(text(String(h).padStart(2, "0"), { x: cx + Math.cos(a) * 372, y: cy + Math.sin(a) * 372 + 8, size: 22, font: "mono", fill: I, anchor: "middle", opacity: h % 6 === 0 ? 1 : 0.5 }));
  });
  const peak = upper(hourLabel(w.peakHour));
  const line = w.lateNightPct >= 10 ? w.lateNightPct + "% of your prompts came after midnight." : w.peakHour < 12 ? "a morning person. rare." : "most of it happened around " + hourLabel(w.peakHour) + ".";
  return {
    sheet: "paper",
    body: [
      title("your peak hour", "paper"),
      out.join(""),
      text(peak, { x: cx, y: cy + 36, size: fit(peak, "display", 190, 120), font: "display", fill: S, anchor: "middle" }),
      lines(wrap(line, "serif", 76, CW), { y: 1520, size: 76, font: "serif", fill: I, lineHeight: 84 }),
      text(w.weekendPct + "% ON WEEKENDS · " + (w.lateNightPct >= 10 ? "PEAK " + peak : w.lateNightPct + "% AFTER MIDNIGHT"), { y: 1720, size: 28, font: "mono", fill: I, tracking: 0.04 }),
    ].join(""),
  };
}

function meter(x: number, y: number, width: number, share: number, on: string, off: string): string {
  const segs = 24;
  const gap = 6;
  const sw = (width - gap * (segs - 1)) / segs;
  const lit = Math.max(1, Math.round(share * segs));
  return Array.from({ length: segs }, (_, i) => rect(x + i * (sw + gap), y, sw, 38, i < lit ? on : off, i < lit ? "" : 'fill-opacity="0.16"')).join("");
}

function tools(w: Wrapped): Frame {
  const head = w.toolCount + (w.toolCount === 1 ? " TOOL. " : " TOOLS. ") + w.accountCount + (w.accountCount === 1 ? " ACCOUNT." : " ACCOUNTS.");
  const rows = w.sources.slice(0, 5).map((s, i) => {
    const y = 680 + i * 200;
    return [
      text(upper(s.label), { y, size: 40, font: "monoBold", fill: P, tracking: 0.04 }),
      text(Math.round(s.share * 100) + "%", { x: W - M, y: y + 4, size: 80, font: "display", fill: S, anchor: "end" }),
      meter(M, y + 30, CW, s.share, S, P),
      text(big(s.prompts) + " PROMPTS · " + big(s.replies) + " REPLIES", { y: y + 112, size: 26, font: "mono", fill: P, opacity: 0.7 }),
    ].join("");
  });
  const ratio = w.prompts > 0 ? Math.round(w.replies / w.prompts) : 0;
  const bottomY = 680 + Math.min(5, w.sources.length) * 200 + 60;
  const extra = w.sources.length <= 3 && ratio >= 2
    ? hline(bottomY, P, 0.4) + text(ratio + "×", { y: bottomY + 300, size: 300, font: "display", fill: S }) + lines(wrap("replies from your ai for every prompt you sent.", "serif", 64, CW - measure(ratio + "×", "display", 300) - 40), { x: M + measure(ratio + "×", "display", 300) + 40, y: bottomY + 150, size: 64, font: "serif", fill: P, lineHeight: 72 })
    : "";
  return { sheet: "ink", body: title("where it happened", "ink") + text(head, { y: 500, size: fit(head, "display", CW, 170), font: "display", fill: P }) + text("SHARE OF ALL MESSAGES, PROMPTS + REPLIES", { y: 584, size: 30, font: "mono", fill: P, opacity: 0.8, tracking: 0.02 }) + rows.join("") + extra };
}

function models(w: Wrapped): Frame {
  const total = w.models.reduce((a, m) => a + m.replies, 0) || 1;
  const [first, ...rest] = w.models;
  const name = upper(first?.label ?? "");
  const size = Math.max(130, fit(name, "display", CW, 240));
  const nameLines = wrap(name, "display", size, CW).slice(0, 2);
  const after = 420 + nameLines.length * size * 0.9;
  const shown = w.models.slice(0, 6);
  const barY = 1500;
  let bx = M;
  const stack = shown.map((m, i) => {
    const bw = Math.max(6, (CW * m.replies) / total);
    const seg = rect(bx, barY, Math.min(bw, W - M - bx), 120, i === 0 ? S : I, i === 0 ? "" : 'fill-opacity="' + Math.max(0.15, 0.85 - i * 0.14).toFixed(2) + '"');
    bx += bw;
    return seg;
  });
  const rows = rest.slice(0, 5).map((m, i) => {
    const y = after + 230 + i * 110;
    return [
      text(String(i + 2).padStart(2, "0"), { y, size: 30, font: "monoBold", fill: S }),
      text(upper(m.label), { x: M + 80, y, size: fit(upper(m.label), "monoBold", CW - 360, 34), font: "monoBold", fill: I }),
      text(big(m.replies), { x: W - M, y, size: 34, font: "mono", fill: I, anchor: "end" }),
      hline(y + 36, I, 0.25),
    ].join("");
  });
  return {
    sheet: "paper",
    body: [
      title("your ride or die", "paper"),
      lines(nameLines, { y: 400 + size * 0.75, size, font: "display", fill: I, lineHeight: size * 0.9 }),
      text(big(first?.replies ?? 0) + " REPLIES · " + Math.round(((first?.replies ?? 0) / total) * 100) + "% OF ALL REPLIES", { y: after + 90, size: 30, font: "monoBold", fill: S, tracking: 0.04 }),
      hline(after + 140, I, 0.85),
      rows.join(""),
      text("SHARE OF REPLIES", { y: barY - 30, size: 26, font: "monoBold", fill: I, tracking: 0.06 }),
      stack.join(""),
      text(upper(first?.label ?? ""), { y: barY + 170, size: 26, font: "mono", fill: S }),
      text(shown.length > 1 ? "+ " + (shown.length - 1) + " MORE" : "", { x: W - M, y: barY + 170, size: 26, font: "mono", fill: I, anchor: "end", opacity: 0.7 }),
    ].join(""),
  };
}

function code(w: Wrapped): Frame {
  const value = "+" + (w.code.added >= 1e8 ? compact(w.code.added) : comma(w.code.added));
  const r = seeded(w.code.added + 3);
  const mini: string[] = [];
  for (let i = 0; i < 20; i++) {
    const y = 1230 + i * 24;
    const kind = r();
    const color = kind < 0.7 ? P : S;
    let x = M + 70 + Math.floor(r() * 4) * 36;
    mini.push(text(kind < 0.7 ? "+" : "-", { x: M, y: y + 13, size: 20, font: "monoBold", fill: color }));
    for (let s = 0; s < 1 + Math.floor(r() * 3); s++) {
      const len = 50 + r() * 220;
      if (x + len > W - M - 40) break;
      mini.push(rect(x, y, len, 13, color, 'fill-opacity="' + (kind < 0.7 ? 0.75 : 0.95) + '"'));
      x += len + 16;
    }
  }
  return {
    sheet: "ink",
    body: [
      title("your agents wrote", "ink"),
      text(value, { y: 720, size: fit(value, "display", CW, 430, -0.01), font: "display", fill: P, tracking: -0.01 }),
      text("LINES OF CODE", { y: 810, size: 44, font: "monoBold", fill: P, tracking: 0.2 }),
      text("-" + big(w.code.removed) + " DELETED", { y: 930, size: 36, font: "monoBold", fill: S }),
      text(big(w.code.toolCalls) + " TOOL CALLS · " + big(w.code.shell) + " SHELL COMMANDS", { y: 1000, size: 30, font: "mono", fill: P, opacity: 0.8 }),
      hline(1160, P, 0.4),
      mini.join(""),
    ].join(""),
  };
}

function vibes(w: Wrapped): Frame {
  const v = w.vibes;
  const fourth: [string, string] = v.absolutelyRight > 0 ? [big(v.absolutelyRight), "TIMES IT SAID \"YOU'RE ABSOLUTELY RIGHT\""] : [big(v.broken), "TIMES YOU SAID IT'S STILL NOT WORKING"];
  const tiles: [string, string][] = [[big(v.please), "TIMES YOU SAID PLEASE"], [big(v.thanks), "TIMES YOU SAID THANKS"], [big(v.swears), "TIMES YOU SWORE AT IT"], fourth];
  const tw = (CW - 24) / 2;
  const th = 600;
  const valueSize = Math.min(...tiles.map(([value]) => fit(value, "display", tw - 72, 300)));
  const body = tiles.map(([value, label], i) => {
    const x = M + (i % 2) * (tw + 24);
    const y = 420 + Math.floor(i / 2) * (th + 24);
    const inv = i === 3;
    return [
      rect(x, y, tw, th, inv ? I : "none", inv ? "" : 'stroke="' + I + '" stroke-width="3"'),
      text(String(i + 1).padStart(2, "0"), { x: x + 36, y: y + 64, size: 26, font: "monoBold", fill: inv ? S : I }),
      text(value, { x: x + 36, y: y + 380, size: valueSize, font: "display", fill: inv ? S : I }),
      lines(wrap(label, "monoBold", 26, tw - 72), { x: x + 36, y: y + 470, size: 26, font: "monoBold", fill: inv ? P : I, lineHeight: 36 }),
    ].join("");
  });
  return { sheet: "paper", body: title("the vibe check.", "paper") + body.join("") };
}

function projects(w: Wrapped): Frame {
  const [first, ...rest] = w.projects.slice(0, 5);
  const name = upper(first?.name ?? "");
  const size = Math.max(120, fit(name, "display", CW, 260));
  const wrapped = wrap(name, "display", size, CW);
  const nameLines = wrapped.length > 2 ? [wrapped[0]!, wrapped[1]!.replace(/[-_.]$/, "") + "..."] : wrapped;
  const after = 400 + nameLines.length * size * 0.9;
  const most = first?.prompts ?? 1;
  const rows = rest.slice(0, 4).map((p, i) => {
    const y = after + 270 + i * 160;
    return text(String(i + 2).padStart(2, "0"), { y, size: 30, font: "monoBold", fill: S }) + text(upper(p.name), { x: M + 80, y, size: fit(upper(p.name), "monoBold", CW - 330, 36), font: "monoBold", fill: P }) + text(big(p.prompts), { x: W - M, y, size: 34, font: "mono", fill: P, anchor: "end" }) + meter(M + 80, y + 30, CW - 80, p.prompts / most, P, P);
  });
  return {
    sheet: "ink",
    body: [
      title("you basically lived in", "ink"),
      lines(nameLines, { y: 400 + size * 0.75, size, font: "display", fill: S, lineHeight: size * 0.9 }),
      text(big(first?.prompts ?? 0) + " PROMPTS", { y: after + 90, size: 30, font: "monoBold", fill: P, tracking: 0.04 }),
      hline(after + 150, P, 0.85),
      rows.join(""),
    ].join(""),
  };
}

function persona(w: Wrapped): Frame {
  const p = w.persona;
  const name = upper(p.title);
  const size = Math.min(230, fit(name.split(" ").reduce((a, b) => (b.length > a.length ? b : a), ""), "display", CW - 140, 230));
  const nameLines = wrap(name, "display", size, CW - 140);
  const boxH = nameLines.length * size * 0.9 + 150;
  const boxY = 520;
  const desc = wrap(p.line, "serif", 80, CW);
  return {
    sheet: "signal",
    body: [
      text("CLASSIFICATION", { y: 300, size: 30, font: "monoBold", fill: I, tracking: 0.12 }),
      text("based on " + comma(w.prompts) + " prompts. no appeals.", { y: 350, size: 30, font: "mono", fill: I, opacity: 0.8 }),
      '<g transform="rotate(-4 540 ' + (boxY + boxH / 2) + ')">' +
        rect(M + 10, boxY, CW - 20, boxH, "none", 'stroke="' + I + '" stroke-width="10"') +
        rect(M + 30, boxY + 20, CW - 60, boxH - 40, "none", 'stroke="' + I + '" stroke-width="3"') +
        lines(nameLines, { x: W / 2, y: boxY + 75 + size * 0.75, size, font: "display", fill: I, lineHeight: size * 0.9, anchor: "middle" }) +
        "</g>",
      lines(desc, { y: boxY + boxH + 200, size: 80, font: "serif", fill: I, lineHeight: 88 }),
      p.traits.length > 0 ? text("ALSO: " + upper(p.traits.join(", ")), { y: 1720, size: 28, font: "monoBold", fill: I, tracking: 0.04 }) : "",
    ].join(""),
  };
}

function roast(w: Wrapped): Frame {
  const [lead, ...rest] = w.roasts;
  if (!lead) return { sheet: "ink", body: "" };
  const leadLines = wrap(lead.line, "bold", 76, CW);
  let y = 760 + 300 + leadLines.length * 80 + 90;
  const items = rest.map((r, i) => {
    const ls = wrap(r.stat + " " + r.line, "bold", 58, CW);
    const out = text("FINDING " + String(i + 2).padStart(2, "0"), { y, size: 26, font: "monoBold", fill: S, tracking: 0.1 }) + lines(ls, { y: y + 66, size: 58, font: "bold", fill: P, lineHeight: 62, opacity: 0.9 });
    y += 66 + ls.length * 62 + 56;
    return out;
  });
  return {
    sheet: "ink",
    body: [
      text("INCIDENT REPORT " + serial(w), { y: 260, size: 30, font: "monoBold", fill: S, tracking: 0.08 }),
      title("we need to talk.", "ink", 400, 130),
      hline(500, P, 0.85),
      text("FINDING 01", { y: 600, size: 28, font: "monoBold", fill: S, tracking: 0.1 }),
      text(lead.stat, { y: 900, size: fit(lead.stat, "display", CW, 330, -0.01), font: "display", fill: S, tracking: -0.01 }),
      lines(leadLines, { y: 1000, size: 76, font: "bold", fill: P, lineHeight: 80 }),
      items.join(""),
    ].join(""),
  };
}

function topTool(w: Wrapped): string {
  const byTool = new Map<ToolKind, number>();
  for (const s of w.sources) byTool.set(s.tool, (byTool.get(s.tool) ?? 0) + s.share);
  const best = [...byTool.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return best ? TOOL_LABEL[best[0]] : "-";
}

function spec(w: Wrapped, today: number): Frame {
  const who = w.name ? upper(w.name) : "SPEC SHEET";
  const rows: [string, string][] = [
    ["DAYS WITH AI", comma(w.activeDays)],
    ["PROMPTS", big(w.prompts)],
    [w.tokens.total > 0 ? "TOKENS" : "WORDS TYPED", w.tokens.total > 0 ? compact(w.tokens.total) : big(w.wordsTyped)],
    [w.cost > 0 ? "AT API PRICES, EST." : "REPLIES", w.cost > 0 ? money(w.cost) : big(w.replies)],
    ["TOP MODEL", upper(w.models[0]?.label ?? "-")],
    ["TOP TOOL", upper(topTool(w))],
    ["PEAK HOUR", upper(hourLabel(w.peakHour))],
    ["LINES OF CODE", w.code.added > 0 ? big(w.code.added) : "-"],
    ["CLASS", upper(w.persona.title)],
  ];
  const body = rows.map(([label, value], i) => {
    const y = 560 + i * 92;
    return text(label, { y, size: 28, font: "mono", fill: I, tracking: 0.04 }) + text(value, { x: W - M, y: y + 6, size: fit(value, "display", CW * 0.55, 66), font: "display", fill: i < 4 ? S : I, anchor: "end" }) + hline(y + 32, I, 0.3);
  });
  return {
    sheet: "paper",
    body: [
      text(who, { y: 330, size: fit(who, "display", CW * 0.7, 190), font: "display", fill: I }),
      text(periodLabel(w), { y: 430, size: Math.min(80, fit(periodLabel(w), "serif", CW, 80)), font: "serif", fill: I }),
      hline(480, I, 0.85),
      body.join(""),
      monthGrid(w, M, 1390, CW, 26, 16, logWindow(w).partial, today),
      rect(M, 1730, 12, 16, I, 'rx="2"'),
      text("ACTIVE", { x: M + 22, y: 1746, size: 26, font: "mono", fill: I }),
      rect(M + 150, 1730, 12, 16, S, 'rx="2"'),
      text("BUSIEST QUARTER", { x: M + 172, y: 1746, size: 26, font: "mono", fill: I }),
      circle(M + 6, 1766, 4, I, 'fill-opacity="0.55"'),
      text("NO ACTIVITY", { x: M + 22, y: 1775, size: 26, font: "mono", fill: I }),
      rect(M + 245, 1761, 10, 10, "none", 'stroke="' + I + '" stroke-opacity="0.45" stroke-width="1.5"'),
      text("NOT YET", { x: M + 265, y: 1775, size: 26, font: "mono", fill: I }),
      logWindow(w).marks ? '<line x1="' + (M + 410) + '" y1="1777" x2="' + (M + 422) + '" y2="1755" stroke="' + I + '" stroke-opacity="0.5" stroke-width="2.5"/>' + text("BEFORE YOUR LOGS", { x: M + 434, y: 1775, size: 26, font: "mono", fill: I }) : "",
    ].join(""),
  };
}

export function totalCard(w: Wrapped): Card {
  const side = W;
  const hero = w.cost > 0 ? money(w.cost) : w.tokens.total > 0 ? compact(w.tokens.total) : big(w.prompts);
  const heroLabel = w.cost > 0 ? "AT API PRICES, THAT WOULD COST" : w.tokens.total > 0 ? "TOKENS USED" : "PROMPTS SENT";
  const period = periodLabel(w);
  const stats: [string, string][] = [
    ["ACTIVE DAYS", comma(w.activeDays)],
    ["PROMPTS", big(w.prompts)],
    [w.tokens.total > 0 ? "TOKENS" : "REPLIES", w.tokens.total > 0 ? compact(w.tokens.total) : big(w.replies)],
  ];
  const colW = CW / 3;
  const row = stats.map(([label, value], i) => text(label, { x: M + i * colW, y: 652, size: 28, font: "monoBold", fill: P, opacity: 0.8, tracking: 0.06 }) + text(value, { x: M + i * colW, y: 744, size: fit(value, "display", colW - 30, 104), font: "display", fill: P }));
  const byTool = new Map<string, number>();
  for (const s of w.sources) {
    const name = upper(s.label.replace(/ #\d+$/, ""));
    byTool.set(name, (byTool.get(name) ?? 0) + s.share);
  }
  const toolRows = [...byTool.entries()].sort((a, b) => b[1] - a[1]);
  let x = M;
  const strip = toolRows.map(([, share], i) => {
    const bw = Math.max(8, CW * share);
    const seg = rect(x, 800, Math.min(bw, W - M - x) - (i < toolRows.length - 1 ? 4 : 0), 40, i === 0 ? S : P, i === 0 ? "" : 'fill-opacity="' + Math.max(0.2, 0.9 - i * 0.18).toFixed(2) + '"');
    x += bw;
    return seg;
  });
  const shown = toolRows.slice(0, 4);
  const list = shown.map(([name, share], i) => {
    const cx = M + (i % 2) * (CW / 2 + 12);
    const cy = 884 + Math.floor(i / 2) * 40;
    return rect(cx, cy - 22, 22, 22, i === 0 ? S : P, i === 0 ? "" : 'fill-opacity="' + Math.max(0.2, 0.9 - i * 0.18).toFixed(2) + '"') + text(name + " " + Math.round(share * 100) + "%", { x: cx + 36, y: cy, size: Math.min(30, fit(name + " 100%", "monoBold", CW / 2 - 60, 30)), font: "monoBold", fill: P });
  });
  const body = [
    rect(36, 36, W - 72, side - 72, "none", 'stroke="' + P + '" stroke-opacity="0.85" stroke-width="3"'),
    text("AI WRAPPED / " + w.year, { y: 112, size: 28, font: "monoBold", fill: P, tracking: 0.08 }),
    text("ONE TOTAL", { x: W - M, y: 112, size: 28, font: "mono", fill: P, anchor: "end", tracking: 0.08 }),
    hline(140, P, 0.85),
    text(period, { y: 222, size: Math.min(80, fit(period, "serif", CW, 80)), font: "serif", fill: P }),
    text(heroLabel, { y: 296, size: 46, font: "bold", fill: P, tracking: 0.02 }),
    text(hero, { y: 500, size: fit(hero, "display", CW, 205, -0.01), font: "display", fill: S, tracking: -0.01 }),
    text(w.cost > 0 ? "ESTIMATE FROM LOCAL LOGS. NOT A BILL." : "FROM LOCAL LOGS ON THIS MACHINE.", { y: 580, size: 32, font: "monoBold", fill: P, opacity: 0.85, tracking: 0.02 }),
    hline(610, P, 0.4),
    row.join(""),
    text("SHARE OF MESSAGES · " + w.accountCount + (w.accountCount === 1 ? " ACCOUNT" : " ACCOUNTS"), { y: 786, size: 24, font: "mono", fill: P, opacity: 0.75, tracking: 0.04 }),
    strip.join(""),
    list.join(""),
    hline(side - 128, P, 0.85),
    text("$ npx aiwrapped", { y: side - 78, size: 28, font: "monoBold", fill: P }),
    text("made locally. 0 bytes uploaded.", { x: W - M, y: side - 78, size: 28, font: "mono", fill: P, anchor: "end", opacity: 0.75 }),
  ].join("");
  return { slug: "total-square", title: "the total, for x", svg: doc(I, body, side) };
}

export function roastSquare(w: Wrapped): Card | null {
  const lead = w.roasts[0];
  if (!lead) return null;
  const side = W;
  const leadLines = wrap(lead.line, "bold", 64, CW).slice(0, 3);
  const note = windowNote(w) || String(w.year) + " · LOCAL LOGS ONLY";
  const body = [
    rect(36, 36, W - 72, side - 72, "none", 'stroke="' + P + '" stroke-opacity="0.85" stroke-width="3"'),
    text("INCIDENT REPORT " + serial(w), { y: 112, size: 28, font: "monoBold", fill: S, tracking: 0.08 }),
    text("FINDING 01", { x: W - M, y: 112, size: 28, font: "mono", fill: P, anchor: "end", tracking: 0.08 }),
    hline(140, P, 0.85),
    title("we need to talk.", "ink", 262, 110),
    text(lead.stat, { y: 600, size: fit(lead.stat, "display", CW, 320, -0.01), font: "display", fill: S, tracking: -0.01 }),
    lines(leadLines, { y: 720, size: 64, font: "bold", fill: P, lineHeight: 70 }),
    text(note, { y: side - 162, size: 26, font: "monoBold", fill: P, opacity: 0.8, tracking: 0.04 }),
    hline(side - 128, P, 0.85),
    text("$ npx aiwrapped --roast", { y: side - 78, size: 28, font: "monoBold", fill: P }),
    text("0 bytes uploaded.", { x: W - M, y: side - 78, size: 28, font: "mono", fill: P, anchor: "end", opacity: 0.75 }),
  ].join("");
  return { slug: "roast-square", title: "the roast, for x", svg: doc(I, body, side) };
}

export interface CardOptions { roast: boolean; hideProjects: boolean; today: number }

export function buildCards(w: Wrapped, o: CardOptions): Card[] {
  const plan: [string, string, () => Frame, boolean][] = [
    ["cover", "your year with ai", () => cover(w), true],
    ["receipts", "the receipts", () => receipts(w), true],
    ["punched", logWindow(w).partial ? "your logged days" : "your year, punched", () => punched(w, o.today), w.activeDays > 0],
    ["prompts", "prompts you sent", () => prompts(w), w.prompts > 0],
    ["peak-hour", "your peak hour", () => dial(w), w.prompts >= 10],
    ["tools", "where it happened", () => tools(w), w.sources.length > 0],
    ["models", "your top model", () => models(w), w.models.length > 0],
    ["code", "code your agents wrote", () => code(w), w.code.added > 0],
    ["vibes", "the vibe check", () => vibes(w), w.prompts > 0],
    ["projects", "where you lived", () => projects(w), !o.hideProjects && w.projects.length > 0],
    ["class", "your classification", () => persona(w), true],
    ["roast", "incident report", () => roast(w), o.roast && w.roasts.length > 0],
    ["spec-sheet", "your year, one sheet", () => spec(w, o.today), true],
  ];
  const chosen = plan.filter((p) => p[3]);
  return chosen.map(([slug, t, make], i) => ({ slug, title: t, svg: frame(w, make(), i, chosen.length) }));
}

export type { FontKey };
