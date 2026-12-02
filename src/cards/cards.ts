import { dayLabel, hourLabel } from "../clock.js";
import { comma, compact, money } from "../format.js";
import { freshRoasts } from "../persona.js";
import { isGenericFolder, type Wrapped } from "../stats.js";
import { TOOL_LABEL, type ToolKind } from "../types.js";
import { fit, measure, wrap, type FontKey } from "./fonts.js";
import type { Emoji } from "./emoji.js";
import { CW, Defs, H, M, W, circle, doc, esc, kin, line, lines, path, rect, seeded, text, type Seg } from "./svg.js";

export interface Card { slug: string; title: string; svg: string }

/**
 * One flat surface: no gradients, glows or blurs. `ink3` is the faintest text and keeps 4.5:1 or better
 * on `bg`. `faint` and `mid` are for marks, never text: tracks, idle dots, inactive spokes. `ranked`
 * fills bars after the first, which always takes `accent`.
 */
interface Tone {
  bg: string;
  ink: string;
  ink2: string;
  ink3: string;
  accent: string;
  faint: string;
  mid: string;
  ranked: readonly string[];
}

type ToneKey = "dark" | "light" | "cobalt";

const TONES: Record<ToneKey, Tone> = {
  dark: { bg: "#0A0A0B", ink: "#F5F5F7", ink2: "#9A9AA6", ink3: "#8E8E9B", accent: "#4C82FF", faint: "#1A1A1F", mid: "#686876", ranked: ["#848492", "#767684", "#6B6B79", "#636371", "#5E5E6C"] },
  light: { bg: "#FFFFFF", ink: "#0A0A0B", ink2: "#5A5A66", ink3: "#6A6A76", accent: "#1B4DFF", faint: "#EDEDF1", mid: "#80808D", ranked: ["#52525E", "#62626E", "#6E6E7A", "#787885", "#80808D"] },
  cobalt: { bg: "#1B4DFF", ink: "#FFFFFF", ink2: "#E3E9FF", ink3: "#DAE2FF", accent: "#FFFFFF", faint: "#3A64FF", mid: "#6B8CFF", ranked: ["#9DB3FF"] },
};

export const PALETTE = { dark: TONES.dark, light: TONES.light, cobalt: TONES.cobalt } as const;

interface Ctx { w: Wrapped; d: Defs; t: Tone }

// ---------- type scale ----------
// Inter Display SemiBold for numerals and headlines, Inter Display Medium for lines at 40px and up,
// Inter Medium for captions below that. Five steps, nothing in between.

/** Captions, legends, the footer. Inter Medium. */
const CAPTION = 28;
/** Quiet labels, secondary lines, list rows. Inter Display Medium. */
const LINE = 40;
/** A sentence that carries the card's point. */
const LEAD = 56;
/** The word under a hero numeral. */
const SUB = 72;
/** Headlines that are words, not numbers. */
const HEADLINE = 104;

/** Tracking for display numerals and the biggest words. */
const HERO = -0.03;
/** Tracking for headlines and display lines. */
const HEAD = -0.025;

const TOP_Y = 140;
const footY = (h: number): number => h - 112;
/** Baseline of a card's quiet label, the first line when there is one. */
const LABEL_Y = 260;

// ---------- copy helpers ----------

const big = (n: number): string => (n >= 1e6 ? compact(n) : comma(n));
const plural = (n: number, one: string, many: string): string => comma(n) + " " + (n === 1 ? one : many);
const hour = (h: number): string => hourLabel(h).replace(/(am|pm)$/, " $1");
const percent = (share: number): string => Math.max(share > 0 ? 1 : 0, Math.round(share * 100)) + "%";

const BRAND = new Map<string, string>([["chatgpt", "ChatGPT"], ["gpt", "GPT"], ["ai", "AI"], ["api", "API"]]);

/** Product names keep their capitals: "claude opus 5.5" -> "Claude Opus 5.5", "gpt-6.1-sol" -> "GPT-6.1-sol". */
const nameCase = (s: string): string =>
  s.split(" ").map((word) => word.replace(/^[a-z]+/, (head) => BRAND.get(head) ?? (head.length >= 2 ? head.charAt(0).toUpperCase() + head.slice(1) : head))).join(" ");

/** Curly quotes and apostrophes; the copy stays lowercase. */
const typo = (s: string): string => s.replace(/"([^"]*)"/g, "“$1”").replace(/'/g, "’");

function clip(s: string, font: FontKey, size: number, max: number): string {
  if (measure(s, font, size) <= max) return s;
  let out = s;
  while (out.length > 1 && measure(out + "…", font, size) > max) out = out.slice(0, -1);
  return out.replace(/[-_. ]+$/, "") + "…";
}

/** Wrap to the same number of lines at the narrowest width that keeps that count, so no line ends with an orphan. */
function balance(s: string, font: FontKey, size: number, maxWidth: number, tracking = 0): string[] {
  const base = wrap(s, font, size, maxWidth, tracking);
  if (base.length < 2) return base;
  let lo = maxWidth * 0.4;
  let hi = maxWidth;
  let best = base;
  for (let k = 0; k < 14; k++) {
    const mid = (lo + hi) / 2;
    const ls = wrap(s, font, size, mid, tracking);
    if (ls.length === base.length) {
      best = ls;
      hi = mid;
    } else lo = mid;
  }
  return best;
}

/** Balanced wrap for text whose runs carry different fills; each word keeps the fill of its run. */
function balanceSegs(segs: readonly Seg[], font: FontKey, size: number, maxWidth: number, tracking = 0): Seg[][] {
  const words: { word: string; fill: string | undefined }[] = [];
  for (const seg of segs) for (const word of seg.text.split(/\s+/).filter(Boolean)) words.push({ word, fill: seg.fill });
  const plain = balance(words.map((x) => x.word).join(" "), font, size, maxWidth, tracking);
  let k = 0;
  return plain.map((l) => {
    const out: Seg[] = [];
    for (const word of l.split(" ")) {
      const fill = words[k]?.fill;
      k++;
      const last = out[out.length - 1];
      if (last && last.fill === fill) last.text += " " + word;
      else out.push({ text: (out.length > 0 ? " " : "") + word, fill });
    }
    return out;
  });
}

// ---------- window ----------

export function serial(w: Wrapped): string {
  let h = 0x811c9dc5;
  for (const ch of [w.year, w.prompts, w.replies, w.tokens.total, w.activeDays].join(":")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return "AW" + String(w.year).slice(2) + "-" + h.toString(16).toUpperCase().padStart(8, "0").slice(0, 6);
}

export function logWindow(w: Wrapped): { from: number; partial: boolean; marks: boolean } {
  const from = w.activeIndexes.length > 0 ? w.firstIndex : 0;
  const partial = from > 7;
  return { from, partial, marks: partial && new Date(Date.UTC(w.year, 0, 1 + from)).getUTCDate() > 1 };
}

/** Plain-text period label used in share.txt. */
export function periodLabel(w: Wrapped): string {
  const { partial } = logWindow(w);
  const who = w.name ? w.name.toLowerCase() + "'s" : "my";
  return partial ? who + " ai logs, " + dayLabel(w.year, w.firstIndex) + " to " + dayLabel(w.year, w.lastIndex) : who + " " + w.year + " with ai";
}

const windowText = (w: Wrapped): string => (logWindow(w).partial ? dayLabel(w.year, w.firstIndex) + " to " + dayLabel(w.year, w.lastIndex) : String(w.year));

// ---------- frame ----------

/** The card's one quiet label: Inter Display Medium in the secondary ink. */
const label = (c: Ctx, s: string, y = LABEL_Y): string => text(s, { y, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade") });

const caption = (c: Ctx, s: string, o: { x?: number; y: number; anchor?: "start" | "middle" | "end"; d?: number }): string =>
  text(s, { x: o.x, y: o.y, size: CAPTION, font: "medium", fill: c.t.ink3, anchor: o.anchor, kin: o.d !== undefined ? kin("fade", o.d) : undefined });

/** A card is one statement on a flat color, with only the command at the bottom edge. */
function compose(w: Wrapped, tone: ToneKey, make: (c: Ctx) => string, h = H, command = "npx aiwrapped"): string {
  const c: Ctx = { w, d: new Defs(), t: TONES[tone] };
  const body = make(c) + caption(c, command, { y: footY(h) });
  return doc(c.t.bg, body, h, c.d.toString());
}

// ---------- marks ----------

/** A rounded horizontal bar on a faint track; the fill glides out from the left. */
function bar(c: Ctx, x: number, y: number, width: number, share: number, fill: string, d: number, height = 8): string {
  const r = height / 2;
  const fillW = Math.max(height, width * Math.min(1, Math.max(0, share)));
  return rect(x, y, width, height, c.t.faint, `rx="${r}"`) + rect(x, y, fillW, height, fill, `rx="${r}" ${kin("grow-x", d)}`);
}

/** One bar split into ranked segments with small gaps; the outer ends are rounded. */
function segments(c: Ctx, x: number, y: number, width: number, height: number, shares: number[], colors: readonly string[], d: number): string {
  const clipUrl = c.d.clip(x, y, width, height, height / 2);
  const gap = 4;
  const total = shares.reduce((a, b) => a + b, 0) || 1;
  const minW = 8;
  let cx = x;
  const parts = shares.map((s, i) => {
    const last = i === shares.length - 1;
    const segW = last ? x + width - cx : Math.max(minW, (width * s) / total);
    const out = rect(cx, y, Math.max(0, segW - (last ? 0 : gap)), height, colors[Math.min(i, colors.length - 1)] ?? c.t.mid);
    cx += segW;
    return out;
  });
  return `<g clip-path="${clipUrl}"><g ${kin("grow-x", d)}>${parts.join("")}</g></g>`;
}

const rankFill = (c: Ctx, i: number): string => (i === 0 ? c.t.accent : (c.t.ranked[Math.min(i - 1, c.t.ranked.length - 1)] ?? c.t.mid));

/** Prompt counts for the chart, one value per day or per week, picked once from the slice shown. */
export interface PromptSeries { interval: "day" | "week"; values: number[] }

/** The most bars the chart draws one per day; longer slices are summed into weeks. */
const MAX_DAILY_BARS = 120;

export function promptSeries(w: Wrapped): PromptSeries {
  const { from, partial } = logWindow(w);
  const end = Math.max(from, w.lastIndex);
  const daily = w.days.slice(partial ? from : 0, end + 1);
  if (daily.length <= MAX_DAILY_BARS) return { interval: "day", values: daily };
  const weeks: number[] = [];
  for (let i = 0; i < daily.length; i += 7) weeks.push(daily.slice(i, i + 7).reduce((a, b) => a + b, 0));
  return { interval: "week", values: weeks };
}

/** Thin rounded bars, one per value; the busiest quarter in the accent, an empty slot as a faint dot. Bars rise left to right. */
function pulse(c: Ctx, series: PromptSeries, x: number, top: number, width: number, height: number, d: number, spread: number): string {
  const { values } = series;
  if (values.length === 0) return "";
  const max = Math.max(1, ...values);
  const pitch = width / values.length;
  const bw = Math.max(2, Math.min(6, pitch * 0.55));
  const ranked = values.filter((v) => v > 0).sort((a, b) => b - a);
  const hot = ranked[Math.max(0, Math.ceil(ranked.length / 4) - 1)] ?? Infinity;
  const bottom = top + height;
  const marks = values
    .map((v, i) => {
      const cx = x + i * pitch + pitch / 2;
      const at = d + (i / values.length) * spread;
      if (v <= 0) return circle(cx, bottom - bw / 2, bw / 2, c.t.faint, kin("fade", at));
      const bh = Math.max(bw, (v / max) * height);
      return rect(cx - bw / 2, bottom - bh, bw, bh, v >= hot ? c.t.accent : c.t.mid, `rx="${(bw / 2).toFixed(1)}" ${kin("grow-y", at)}`);
    })
    .join("");
  return `<g data-interval="${series.interval}">${marks}</g>`;
}

/** The largest size for a display name: one line, or up to two wrapped lines. */
function displayName(name: string, maxSize: number, minSize: number): { size: number; nameLines: string[] } {
  const single = fit(name, "semibold", CW, maxSize, HERO);
  if (single >= maxSize * 0.72 || !name.includes(" ")) return { size: Math.max(minSize, single), nameLines: [single >= minSize ? name : clip(name, "semibold", minSize, CW)] };
  for (let size = maxSize; size > single * 1.15; size -= 4) {
    const ls = wrap(name, "semibold", size, CW, HERO);
    if (ls.length <= 2 && ls.every((l) => measure(l, "semibold", size, HERO) <= CW)) return { size, nameLines: ls };
  }
  return { size: Math.max(minSize, single), nameLines: [single >= minSize ? name : clip(name, "semibold", minSize, CW)] };
}

/** Cap height of Inter Display as a share of the font size. */
const CAP = 0.727;

// ---------- story cards ----------

function cover(c: Ctx): string {
  const w = c.w;
  const cx = W / 2;
  const year = String(w.year);
  const size = fit(year, "semibold", CW, 420, HERO);
  const sub: Seg[] = [{ text: plural(w.activeDays, "day", "days"), fill: c.t.accent }, { text: " with ai" }];
  const subSize = Math.min(SUB, fit(sub.map((s) => s.text).join(""), "medium", CW, SUB, HEAD));
  const partial = logWindow(w).partial;
  // Year, line and dates as one block, centered a touch above the middle of the card.
  const tail = partial ? 230 : 150;
  const yearY = Math.round(920 - (size * CAP + tail) / 2 + size * CAP);
  return [
    text(year, { x: cx, y: yearY, size, font: "semibold", fill: c.t.ink, anchor: "middle", tracking: HERO, kin: kin("rise") }),
    text(sub, { x: cx, y: yearY + 150, size: subSize, font: "medium", fill: c.t.ink, anchor: "middle", tracking: HEAD, kin: kin("rise", 500) }),
    partial ? text(windowText(w), { x: cx, y: yearY + 230, size: LINE, font: "medium", fill: c.t.ink3, anchor: "middle", kin: kin("fade", 1000) }) : "",
  ].join("");
}

/** Three totals as big numbers, each with its word and, where it helps, one quiet footnote. */
function receipts(c: Ctx): string {
  const w = c.w;
  type Row = { value: string; note: string; hot: boolean; fine: string };
  const rows: Row[] = [];
  if (w.sessions > 0) rows.push({ value: comma(w.sessions), note: w.sessions === 1 ? "session" : "sessions", hot: false, fine: "" });
  else rows.push({ value: comma(w.activeDays), note: w.activeDays === 1 ? "day" : "days", hot: false, fine: "" });
  if (w.tokens.total > 0) {
    const t = w.tokens;
    const top = [
      { n: t.cacheRead, label: "cache reads" },
      { n: t.input, label: "fresh input" },
      { n: t.cacheWrite, label: "cache writes" },
      { n: t.output, label: "output" },
    ].sort((a, b) => b.n - a.n)[0];
    rows.push({ value: compact(t.total), note: "tokens", hot: false, fine: top && top.n > 0 ? percent(top.n / t.total) + " " + top.label : "" });
  } else rows.push({ value: big(w.prompts), note: w.prompts === 1 ? "prompt" : "prompts", hot: false, fine: "" });
  if (w.cost > 0) rows.push({ value: money(w.cost), note: "at api prices", hot: true, fine: "estimate, not a bill" });
  else rows.push({ value: compact(w.wordsRead), note: "words read", hot: false, fine: "" });
  const size = Math.min(...rows.map((r) => fit(r.value, "semibold", CW, 220, HERO)));
  const pitch = 470;
  const blockH = (rows.length - 1) * pitch + size * CAP + 140;
  const top = Math.round((H - 120 - blockH) / 2);
  return rows
    .map((r, i) => {
      const y = top + i * pitch + size * CAP;
      const d = i * 650;
      return [
        text(r.value, { y, size, font: "semibold", fill: r.hot ? c.t.accent : c.t.ink, tracking: HERO, kin: kin("rise", d, true) }),
        text(r.note, { y: y + 80, size: LEAD, font: "medium", fill: c.t.ink2, tracking: HEAD, kin: kin("fade", d + 250) }),
        r.fine ? caption(c, r.fine, { y: y + 140, d: d + 450 }) : "",
      ].join("");
    })
    .join("");
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Month blocks of dots. Dots cascade in by date over `spread` ms, starting at `d`. */
function calendar(c: Ctx, x0: number, y0: number, width: number, height: number, today: number, d: number, spread: number): string {
  const w = c.w;
  const active = new Set(w.activeIndexes);
  const { from, partial } = logWindow(w);
  const ranked = w.days.map((n, i) => [n, i] as const).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const hot = new Set(ranked.slice(0, Math.ceil(ranked.length / 4)).map(([, i]) => i));
  const first = partial ? new Date(Date.UTC(w.year, 0, 1 + from)).getUTCMonth() : 0;
  const count = 12 - first;
  const cols = count <= 2 ? count : count <= 4 ? 2 : count <= 9 ? 3 : 4;
  const rows = Math.ceil(count / cols);
  const gapX = 56;
  const gapY = 40;
  const head = 48;
  const cellW = (width - gapX * (cols - 1)) / cols;
  const pitch = Math.min(cellW / 7, (height - gapY * (rows - 1) - rows * head) / rows / 6);
  const r = Math.min(13, pitch * 0.22);
  const startIdx = Math.round((Date.UTC(w.year, first, 1) - Date.UTC(w.year, 0, 1)) / 86_400_000);
  const span = Math.max(1, Math.round((Date.UTC(w.year + 1, 0, 1) - Date.UTC(w.year, first, 1)) / 86_400_000));
  const out: string[] = [];
  for (let k = 0; k < count; k++) {
    const m = first + k;
    const bx = x0 + (k % cols) * (cellW + gapX);
    const by = y0 + Math.floor(k / cols) * (head + pitch * 6 + gapY);
    const name = MONTHS[m] ?? "";
    out.push(text(cellW < 300 ? name.slice(0, 3) : name, { x: bx, y: by + 26, size: CAPTION, font: "medium", fill: c.t.ink3, kin: kin("fade", d) }));
    const startDow = (new Date(Date.UTC(w.year, m, 1)).getUTCDay() + 6) % 7;
    const len = new Date(Date.UTC(w.year, m + 1, 0)).getUTCDate();
    for (let day = 1; day <= len; day++) {
      const slot = startDow + day - 1;
      const cx = bx + r + (slot % 7) * pitch;
      const cy = by + head + Math.floor(slot / 7) * pitch + pitch / 2;
      const idx = Math.round((Date.UTC(w.year, m, day) - Date.UTC(w.year, 0, 1)) / 86_400_000);
      const motion = kin("dot", d + ((idx - startIdx) / span) * spread);
      const peak = hot.has(idx) && (w.days[idx] ?? 0) > 0;
      if (active.has(idx)) out.push(circle(cx, cy, peak ? r * 1.18 : r, peak ? c.t.accent : c.t.ink2, motion));
      else if (partial && idx < from) out.push(circle(cx, cy, r * 0.45, "none", `stroke="${c.t.mid}" stroke-width="1.5" ${motion}`));
      else if (idx > today) out.push(circle(cx, cy, r * 0.78, "none", `stroke="${c.t.mid}" stroke-width="1.5" stroke-dasharray="3 3" ${motion}`));
      else out.push(circle(cx, cy, r * 0.42, c.t.mid, motion));
    }
  }
  return out.join("");
}

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const WEEKDAY_NAMES = ["mondays", "tuesdays", "wednesdays", "thursdays", "fridays", "saturdays", "sundays"];

function punched(c: Ctx, today: number): string {
  const w = c.w;
  const win = logWindow(w);
  const value = comma(w.activeDays);
  const size = fit(value, "semibold", CW * 0.45, 240, HERO);
  const valueY = 240 + size * CAP;
  const sx = M + measure(value, "semibold", size, HERO) + 32;
  const peakY = valueY + 180;
  const peak: Seg[] = [
    { text: "peak day " },
    { text: dayLabel(w.year, w.busiestDay.index), fill: c.t.accent },
    { text: " · " },
    { text: comma(w.busiestDay.count), fill: c.t.accent },
    { text: w.busiestDay.count === 1 ? " prompt" : " prompts" },
  ];
  const peakSize = Math.min(LEAD, fit(peak.map((p) => p.text).join(""), "medium", CW, LEAD, HEAD));
  // Mon to Sun: shown only when there are user prompts; the busiest weekday stands tall in the accent.
  const hasWeekdays = w.weekdays.some((n) => n > 0);
  const busiest = w.weekdays.reduce((best, n, i) => (n > (w.weekdays[best] ?? 0) ? i : best), 0);
  const maxDay = Math.max(1, ...w.weekdays);
  const headY = peakY + 100;
  const chartTop = headY + 70;
  const chartH = 140;
  const chartBottom = chartTop + chartH;
  const pitch = CW / 7;
  const bw = Math.min(72, pitch * 0.56);
  const week = hasWeekdays
    ? w.weekdays.map((n, i) => {
        const hot = i === busiest && n > 0;
        const h = Math.max(bw / 4, (n / maxDay) * chartH);
        const x = M + i * pitch + (pitch - bw) / 2;
        const d = 700 + i * 90;
        return [
          rect(x, chartBottom - h, bw, h, hot ? c.t.accent : c.t.mid, `rx="8" ${kin("grow-y", d)}`),
          text(WEEKDAYS[i] ?? "", { x: x + bw / 2, y: chartBottom + 44, size: CAPTION, font: "medium", fill: hot ? c.t.ink : c.t.ink3, anchor: "middle", kin: kin("fade", d) }),
          hot ? text(compact(n), { x: x + bw / 2, y: chartBottom - h - 16, size: CAPTION, font: "medium", fill: c.t.accent, anchor: "middle", kin: kin("fade", d + 250) }) : "",
        ].join("");
      })
    : [];
  const legendY = 1712;
  const calTop = hasWeekdays ? chartBottom + 110 : valueY + 180;
  const beforeLegend = win.marks
    ? circle(M + 280, legendY - 9, 5, "none", `stroke="${c.t.mid}" stroke-width="1.5"`) + caption(c, "before logs", { x: M + 298, y: legendY, d: 2200 })
    : "";
  return [
    text(value, { y: valueY, size, font: "semibold", fill: c.t.ink, tracking: HERO, kin: kin("rise", 0, true) }),
    text(w.activeDays === 1 ? "day" : "days", { x: sx, y: valueY, size: SUB, font: "medium", fill: c.t.ink2, tracking: HEAD, kin: kin("fade", 300) }),
    text(plural(w.longestStreak.days, "day", "day") + " streak", { y: valueY + 80, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 450) }),
    win.partial ? text(windowText(w), { x: W - M, y: valueY + 80, size: LINE, font: "medium", fill: c.t.ink3, anchor: "end", kin: kin("fade", 450) }) : "",
    w.busiestDay.count > 0 ? text(peak, { y: peakY, size: peakSize, font: "medium", fill: c.t.ink2, tracking: HEAD, kin: kin("rise", 550) }) : "",
    hasWeekdays ? text([{ text: "busiest on " }, { text: WEEKDAY_NAMES[busiest] ?? "", fill: c.t.ink }], { y: headY, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 650) }) : "",
    hasWeekdays ? `<g data-weekdays="">${week.join("")}</g>` : "",
    calendar(c, M, calTop, CW, legendY - 80 - calTop, today, 1100, 1300),
    circle(M + 9, legendY - 9, 9, c.t.ink2),
    caption(c, "active", { x: M + 30, y: legendY, d: 2200 }),
    circle(M + 150, legendY - 9, 10.6, c.t.accent),
    caption(c, "peak", { x: M + 171, y: legendY, d: 2200 }),
    beforeLegend,
  ].join("");
}

function prompts(c: Ctx): string {
  const w = c.w;
  const value = big(w.prompts);
  const novels = w.wordsTyped / 90_000;
  const size = fit(value, "semibold", CW, 300, HERO);
  const valueY = 300 + size * CAP;
  const series = promptSeries(w);
  const book = novels >= 1 ? (novels >= 10 ? comma(novels) : novels.toFixed(1)) + (novels >= 1.05 ? " novels" : " novel") : Math.max(1, Math.round(novels * 100)) + "% of a novel";
  const chartTop = valueY + 330;
  return [
    text(value, { y: valueY, size, font: "semibold", fill: c.t.accent, tracking: HERO, kin: kin("rise", 0, true) }),
    text(w.prompts === 1 ? "prompt" : "prompts", { y: valueY + 110, size: SUB, font: "medium", fill: c.t.ink, tracking: HEAD, kin: kin("fade", 250) }),
    text(compact(w.wordsTyped) + " words · " + book, { y: valueY + 200, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 450) }),
    pulse(c, series, M, chartTop, CW, 1640 - chartTop, 400, 1100),
    caption(c, series.interval === "week" ? "prompts per week" : "prompts per day", { y: 1712, d: 1400 }),
  ].join("");
}

function dial(c: Ctx): string {
  const w = c.w;
  const cx = W / 2;
  const cy = 880;
  const inner = 190;
  const reach = 150;
  const max = Math.max(1, ...w.hours);
  const out: string[] = [];
  w.hours.forEach((n, h) => {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const len = 26 + (n / max) * reach;
    const x1 = cx + Math.cos(a) * inner;
    const y1 = cy + Math.sin(a) * inner;
    const peak = h === w.peakHour;
    const motion = peak ? kin("pop", 1250) : kin("fade", 100 + h * 45);
    out.push(line(x1, y1, cx + Math.cos(a) * (inner + len), cy + Math.sin(a) * (inner + len), peak ? c.t.accent : c.t.mid, `stroke-width="${peak ? 10 : 6}" stroke-linecap="round" ${motion}`));
  });
  const marks: [number, string][] = [[0, "12 am"], [6, "6 am"], [12, "12 pm"], [18, "6 pm"]];
  for (const [h, s] of marks) {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const r = inner + reach + 76;
    out.push(caption(c, s, { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r + 9, anchor: "middle", d: 100 }));
  }
  const peak = hour(w.peakHour);
  const punch: Seg[] =
    w.lateNightPct >= 10
      ? [{ text: w.lateNightPct + "%", fill: c.t.ink }, { text: " after midnight." }]
      : w.peakHour < 12
        ? [{ text: "a morning person.", fill: c.t.ink }]
        : [{ text: "busiest around " }, { text: peak + ".", fill: c.t.ink }];
  const punchLines = balanceSegs(punch, "medium", SUB, CW, HEAD);
  return [
    out.join(""),
    text(peak, { x: cx, y: cy + 40, size: fit(peak, "semibold", inner * 1.5, 120, HEAD), font: "semibold", fill: c.t.ink, anchor: "middle", tracking: HEAD, kin: kin("pop", 1250) }),
    lines(punchLines, { x: cx, y: 1520, size: SUB, font: "medium", fill: c.t.ink2, lineHeight: 86, anchor: "middle", tracking: HEAD, kin: kin("rise", 1700) }),
  ].join("");
}

interface ToolRow { tool: ToolKind; share: number; installs: number; note: string }

/** One row per tool. Several config dirs of one tool add up; a quiet note says how many installs or accounts fed it. */
export function toolRows(w: Wrapped): ToolRow[] {
  const by = new Map<ToolKind, { share: number; installs: number }>();
  for (const s of w.sources) {
    const cur = by.get(s.tool) ?? { share: 0, installs: 0 };
    by.set(s.tool, { share: cur.share + s.share, installs: cur.installs + 1 });
  }
  return [...by.entries()]
    .map(([tool, v]) => {
      const keys = w.accountKeys.filter((k) => k.startsWith(tool + ":"));
      const known = keys.filter((k) => !k.endsWith(":?")).length;
      const unknown = keys.length > known;
      const note = !unknown && known > 1 ? known + " accounts" : v.installs > 1 ? v.installs + " installs" : "";
      return { tool, share: v.share, installs: v.installs, note };
    })
    .sort((a, b) => b.share - a.share || a.tool.localeCompare(b.tool));
}

/** "2 tools, 3 accounts" only when every account is known; copies without an identity can't be counted as accounts. */
export function toolsHeadline(w: Wrapped): { lead: string; rest: string } {
  const lead = plural(w.toolCount, "tool", "tools");
  if (w.accountKeys.some((k) => k.endsWith(":?"))) return { lead, rest: w.sources.length > w.toolCount ? " · " + plural(w.sources.length, "source", "sources") : "" };
  return { lead: lead + ",", rest: " " + plural(w.accountCount, "account", "accounts") };
}

/** The most robot slots the ratio draws; past that the last slot says how many more. */
const ROBOT_SLOTS = 28;
const ROBOTS_PER_ROW = 7;

/** The lowest baseline the replies-per-prompt metric may take, well clear of the footer. */
const RATIO_FLOOR = 1720;
/** The closest the ratio figure may sit under the last tool bar. */
const RATIO_MIN_LEAD = 64;
const RATIO_GAP = 170;
const RATIO_MIN_GAP = 96;
const RATIO_STAT = 160;
const RATIO_MIN_STAT = 96;
const RATIO_UNIT = "replies per prompt";

interface RatioGrid { over: boolean; robots: number; you: number; startX: number; pitch: number; size: number; rowsH: number; blockH: number; h: number }

/**
 * One person for you, an arrow, then one robot per reply, seven to a row, so the ratio reads as a picture.
 * Past 28 the last slot turns into "+N". `blockH` covers whichever is taller, the person or the robot rows,
 * and `h` adds the captions under it.
 */
function ratioGrid(ratio: number): RatioGrid {
  const over = ratio > ROBOT_SLOTS;
  const slots = over ? ROBOT_SLOTS : ratio;
  const you = 112;
  const startX = M + 240;
  const pitch = (W - M - startX) / ROBOTS_PER_ROW;
  const size = Math.round(pitch * 0.8);
  const rowsH = (Math.ceil(slots / ROBOTS_PER_ROW) - 1) * pitch + size;
  const blockH = Math.max(you, rowsH);
  return { over, robots: over ? ROBOT_SLOTS - 1 : ratio, you, startX, pitch, size, rowsH, blockH, h: blockH + 56 };
}

function ratioFigure(c: Ctx, g: RatioGrid, ratio: number, y: number, d: number): { svg: string; h: number } {
  const { over, robots, you, startX, pitch, size, rowsH, blockH, h } = g;
  const mid = y + blockH / 2;
  // Robot rows and the person both center on `mid`, so neither pokes above `y` or into the captions.
  const robotsY = mid - rowsH / 2;
  const ax = M + you + 34;
  const arrow = `M${ax} ${mid}H${startX - 34}M${startX - 48} ${mid - 14}L${startX - 34} ${mid}L${startX - 48} ${mid + 14}`;
  const out = [
    c.d.emoji("person", M, mid - you / 2, you, kin("pop", d)),
    path(arrow, c.t.mid, `stroke-width="3" stroke-linecap="round" stroke-linejoin="round" ${kin("fade", d + 200)}`),
  ];
  for (let i = 0; i < robots; i++) {
    const x = startX + (i % ROBOTS_PER_ROW) * pitch + (pitch - size) / 2;
    out.push(c.d.emoji("robot", x, robotsY + Math.floor(i / ROBOTS_PER_ROW) * pitch, size, kin("pop", d + 350 + i * 70)));
  }
  if (over) {
    const last = ROBOT_SLOTS - 1;
    const more = "+" + comma(ratio - robots);
    const cx = startX + (last % ROBOTS_PER_ROW) * pitch + pitch / 2;
    const fs = Math.min(LINE, fit(more, "semibold", pitch - 8, LINE));
    out.push(text(more, { x: cx, y: robotsY + Math.floor(last / ROBOTS_PER_ROW) * pitch + size / 2 + fs * CAP / 2, size: fs, font: "semibold", fill: c.t.accent, anchor: "middle", kin: kin("fade", d + 350 + robots * 70) }));
  }
  const capY = y + blockH + 56;
  out.push(caption(c, "you", { x: M + you / 2, y: capY, anchor: "middle", d: d + 200 }));
  out.push(caption(c, "ai", { x: startX + (pitch - size) / 2, y: capY, d: d + 400 }));
  return { svg: `<g data-ratio="${ratio}">${out.join("")}</g>`, h };
}

/**
 * Places the ratio figure and its stat under the tool rows. With room to spare it keeps the roomy layout:
 * a 170px gap, the full stat, and the block a little above center. Otherwise the block sits on the floor and
 * the space left splits between the lead above the figure and the gap above the stat; the stat shrinks only
 * when both are at their minimum.
 */
function ratioLayout(rowsEnd: number, figureH: number, statMax: number): { top: number; gap: number; size: number; y: number } {
  const block = (gap: number, size: number): number => figureH + gap + size * CAP;
  const roomy = block(RATIO_GAP, statMax);
  const lead = Math.max(140, (1700 - rowsEnd - roomy) * 0.5);
  if (rowsEnd + lead + roomy <= RATIO_FLOOR) return { top: rowsEnd + lead, gap: RATIO_GAP, size: statMax, y: rowsEnd + lead + roomy };
  const free = RATIO_FLOOR - rowsEnd - figureH;
  const size = Math.max(RATIO_MIN_STAT, Math.min(statMax, (free - RATIO_MIN_LEAD - RATIO_MIN_GAP) / CAP));
  const slack = free - size * CAP;
  const gap = Math.min(RATIO_GAP, Math.max(RATIO_MIN_GAP, slack * 0.55));
  const top = RATIO_FLOOR - block(gap, size);
  return { top, gap, size, y: RATIO_FLOOR };
}

function tools(c: Ctx): string {
  const w = c.w;
  const h = toolsHeadline(w);
  const head: Seg[] = [{ text: h.lead }, ...(h.rest ? [{ text: h.rest, fill: c.t.ink2 }] : [])];
  const headSize = fit(head.map((s) => s.text).join(""), "semibold", CW, HEADLINE, HEAD);
  const shown = toolRows(w).slice(0, 5);
  // Four or five rows pack tighter so the ratio block below still fits above the footer.
  const { rowTop, pitch } = shown.length >= 5 ? { rowTop: 500, pitch: 116 } : shown.length === 4 ? { rowTop: 520, pitch: 136 } : { rowTop: 560, pitch: 180 };
  const rows = shown.map((s, i) => {
    const y = rowTop + i * pitch;
    const d = 400 + i * 160;
    const name = nameCase(TOOL_LABEL[s.tool]);
    const nameW = measure(name, "medium", LINE);
    return [
      text(name, { y, size: LINE, font: "medium", fill: c.t.ink, kin: kin("fade", d) }),
      s.note ? caption(c, s.note, { x: M + nameW + 20, y, d: d + 120 }) : "",
      text(percent(s.share), { x: W - M, y, size: LINE, font: "semibold", fill: c.t.ink, anchor: "end", kin: kin("fade", d) }),
      bar(c, M, y + 32, CW, s.share, rankFill(c, i), d + 100),
    ].join("");
  });
  const rowsEnd = rowTop + (shown.length - 1) * pitch + 40;
  const ratio = w.prompts > 0 ? Math.round(w.replies / w.prompts) : 0;
  const callout = (() => {
    if (ratio < 2) return "";
    const stat = comma(ratio) + "×";
    const unitX = 36;
    const statMax = fit(stat, "semibold", CW - measure(RATIO_UNIT, "medium", LINE) - unitX, RATIO_STAT, HERO);
    const grid = ratioGrid(ratio);
    const { top, size, y } = ratioLayout(rowsEnd, grid.h, statMax);
    const figure = ratioFigure(c, grid, ratio, top, 1300);
    const sw = measure(stat, "semibold", size, HERO);
    return (
      figure.svg +
      text(stat, { y, size, font: "semibold", fill: c.t.accent, tracking: HERO, kin: kin("rise", 1500, true) }) +
      text(RATIO_UNIT, { x: M + sw + unitX, y, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 1700) })
    );
  })();
  return [text(head, { y: 380, size: headSize, font: "semibold", fill: c.t.ink, tracking: HEAD, kin: kin("rise") }), rows.join(""), callout].join("");
}

function models(c: Ctx): string {
  const w = c.w;
  const total = w.models.reduce((a, m) => a + m.replies, 0) || 1;
  const [first, ...rest] = w.models;
  const { size, nameLines } = displayName(nameCase(first?.label ?? ""), 160, 80);
  const lh = size * 1.02;
  const listed = Math.min(4, rest.length);
  const blockH = size * CAP + (nameLines.length - 1) * lh + 170 + (listed > 0 ? 200 + (listed - 1) * 130 : 0);
  const nameY = Math.max(400, 960 - blockH / 2) + size * CAP;
  const after = nameY + (nameLines.length - 1) * lh;
  // Slivers under 2% would draw as dashes, so they join the faint remainder.
  const shown = w.models.slice(0, 6).filter((m, i) => i === 0 || m.replies / total >= 0.02);
  const shares = shown.map((m) => m.replies);
  const other = total - shares.reduce((a, b) => a + b, 0);
  const barY = after + 170;
  const rows = rest.slice(0, 4).map((m, i) => {
    const y = barY + 200 + i * 130;
    const d = 900 + i * 120;
    return [
      text(String(i + 2), { y, size: LINE, font: "medium", fill: c.t.ink3, kin: kin("fade", d) }),
      text(clip(nameCase(m.label), "medium", LINE, CW - 240), { x: M + 72, y, size: LINE, font: "medium", fill: c.t.ink, kin: kin("fade", d) }),
      text(percent(m.replies / total), { x: W - M, y, size: LINE, font: "medium", fill: c.t.ink2, anchor: "end", kin: kin("fade", d) }),
    ].join("");
  });
  const colors = shares.map((_, i) => rankFill(c, i));
  return [
    label(c, "top model", nameY - size * CAP - 90),
    lines(nameLines, { y: nameY, size, font: "semibold", fill: c.t.ink, lineHeight: lh, tracking: HERO, kin: kin("rise", 150) }),
    text(percent((first?.replies ?? 0) / total) + " of replies", { y: after + 90, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 400) }),
    segments(c, M, barY, CW, 10, other > 0 ? [...shares, other] : shares, other > 0 ? [...colors, c.t.faint] : colors, 550),
    rows.join(""),
  ].join("");
}

function code(c: Ctx): string {
  const w = c.w;
  const value = "+" + (w.code.added >= 1e8 ? compact(w.code.added) : comma(w.code.added));
  const size = fit(value, "semibold", CW, 260, HERO);
  const heroY = 300 + size * CAP;
  const statY = heroY + 190;
  const r = seeded(w.code.added + 3);
  const removedShare = w.code.added + w.code.removed > 0 ? w.code.removed / (w.code.added + w.code.removed) : 0;
  const py = statY + 150;
  const rowPitch = 44;
  const rowsN = Math.max(6, Math.floor((1700 - py) / rowPitch));
  const removedRows = new Set<number>();
  if (w.code.removed > 0) {
    // Rows 2 through rowsN - 2 can show a deletion; draw from a finite pool without replacement, so any mix ends.
    const pool = Array.from({ length: Math.max(0, rowsN - 3) }, (_, k) => k + 2);
    const n = Math.min(pool.length, Math.max(1, Math.round(removedShare * rowsN)));
    for (let k = 0; k < n; k++) {
      const [row] = pool.splice(Math.floor(r() * pool.length), 1);
      if (row !== undefined) removedRows.add(row);
    }
  }
  const diff: string[] = [];
  for (let i = 0; i < rowsN; i++) {
    const y = py + i * rowPitch;
    const removed = removedRows.has(i);
    const d = 500 + i * 45;
    let x = M + Math.floor(r() * 4) * 40;
    const segs = 1 + Math.floor(r() * 3);
    const hot = r() < 0.3 ? Math.floor(r() * segs) : -1;
    for (let s = 0; s < segs; s++) {
      const len = 40 + r() * 220;
      if (x + len > W - M) break;
      const fill = removed ? c.t.ranked[3] ?? c.t.faint : s === hot ? c.t.accent : c.t.mid;
      diff.push(rect(x, y - 5, len, 10, fill, `rx="5" ${kin("grow-x", d + s * 60)}`));
      x += len + 16;
    }
  }
  return [
    text(value, { y: heroY, size, font: "semibold", fill: c.t.ink, tracking: HERO, kin: kin("rise", 0, true) }),
    text("lines written", { y: heroY + 100, size: SUB, font: "medium", fill: c.t.ink2, tracking: HEAD, kin: kin("fade", 250) }),
    text("−" + compact(w.code.removed) + " deleted · " + compact(w.code.toolCalls) + " tool calls", { y: statY, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 450) }),
    diff.join(""),
  ].join("");
}

function vibes(c: Ctx): string {
  const v = c.w.vibes;
  const fourth: { value: number; label: string; icon: Emoji } =
    v.absolutelyRight > 0 ? { value: v.absolutelyRight, label: "“you’re absolutely right”", icon: "sparkles" } : { value: v.broken, label: "“still not working”", icon: "skull" };
  const tiles: { value: number; label: string; icon: Emoji }[] = [
    { value: v.please, label: "please", icon: "pray" },
    { value: v.thanks, label: "thanks", icon: "handshake" },
    { value: v.swears, label: "swears", icon: "rage" },
    fourth,
  ];
  const half = CW / 2;
  const gap = 48;
  const icon = 96;
  // The last beat lands after a pause, so the punchline gets its own moment.
  const beats = [0, 550, 1100, 2300];
  const valueSize = Math.min(...tiles.map((t) => fit(comma(t.value), "semibold", half - gap, 220, HERO)));
  return tiles
    .map((t, i) => {
      const x = i % 2 === 0 ? M : M + half + gap / 2;
      const vy = 800 + Math.floor(i / 2) * 620;
      const d = beats[i] ?? 0;
      const labelSize = Math.min(LINE, fit(t.label, "medium", half - gap / 2, LINE));
      return [
        c.d.emoji(t.icon, x, vy - valueSize * CAP - 48 - icon, icon, kin("pop", d)),
        text(comma(t.value), { x, y: vy, size: valueSize, font: "semibold", fill: i === 3 ? c.t.accent : c.t.ink, tracking: HERO, kin: kin(i === 3 ? "pop" : "rise", d, true) }),
        text(t.label, { x, y: vy + 80, size: labelSize, font: "medium", fill: i === 3 ? c.t.ink : c.t.ink2, kin: kin("fade", d + 150) }),
      ].join("");
    })
    .join("");
}

/** Projects worth naming: an older wrapped.json can still list a parent folder such as "projects". */
const namedProjects = (w: Wrapped): Wrapped["projects"] => w.projects.filter((p) => !isGenericFolder(p.name));

function projects(c: Ctx): string {
  const w = c.w;
  const [first, ...rest] = namedProjects(w).slice(0, 5);
  const { size, nameLines } = displayName(first?.name ?? "", 220, 92);
  const lh = size * 1.02;
  const blockH = size * CAP + (nameLines.length - 1) * lh + (rest.length > 0 ? 300 + (rest.length - 1) * 150 + 40 : 100);
  const nameY = Math.max(400, 960 - blockH / 2) + size * CAP;
  const after = nameY + (nameLines.length - 1) * lh;
  const most = first?.prompts ?? 1;
  const rows = rest.map((p, i) => {
    const y = after + 300 + i * 150;
    const d = 800 + i * 160;
    return [
      text(clip(p.name, "medium", LINE, CW - 200), { y, size: LINE, font: "medium", fill: c.t.ink, kin: kin("fade", d) }),
      text(big(p.prompts), { x: W - M, y, size: LINE, font: "medium", fill: c.t.ink2, anchor: "end", kin: kin("fade", d) }),
      bar(c, M, y + 30, CW, p.prompts / most, rankFill(c, i + 1), d + 100, 6),
    ].join("");
  });
  return [
    label(c, "top projects", nameY - size * CAP - 90),
    lines(nameLines, { y: nameY, size, font: "semibold", fill: c.t.ink, lineHeight: lh, tracking: HERO, kin: kin("rise", 150) }),
    text(plural(first?.prompts ?? 0, "prompt", "prompts"), { y: after + 100, size: LINE, font: "medium", fill: c.t.accent, kin: kin("fade", 450) }),
    rows.join(""),
  ].join("");
}

/** The emoji above each class title; any other key, including "regular", gets sparkles. */
const CLASS_EMOJI = new Map<string, Emoji>([
  ["furnace", "fire"],
  ["night", "moon"],
  ["manager", "brain"],
  ["builder", "zap"],
  ["polite", "pray"],
  ["essay", "memo"],
  ["terse", "speech"],
  ["weekend", "calendar"],
  ["daily", "sun"],
]);

function persona(c: Ctx): string {
  const p = c.w.persona;
  const cx = W / 2;
  const longest = p.title.split(" ").reduce((a, b) => (measure(b, "semibold", 100) > measure(a, "semibold", 100) ? b : a), "");
  const size = Math.min(220, fit(longest, "semibold", CW, 220, HERO));
  const nameLines = measure(p.title, "semibold", size, HERO) <= CW ? [p.title] : wrap(p.title, "semibold", size, CW, HERO);
  const lh = size;
  const block = size * CAP + (nameLines.length - 1) * lh;
  const nameY = 980 - block / 2 + size * CAP;
  const desc = balance(typo(p.line), "medium", LEAD, CW - 80, HEAD);
  const descY = nameY + (nameLines.length - 1) * lh + 150;
  const labelY = nameY - size * CAP - 120;
  const icon = 176;
  return [
    `<g data-emblem="${esc(p.key)}">${c.d.emoji(CLASS_EMOJI.get(p.key) ?? "sparkles", cx - icon / 2, Math.max(TOP_Y + 40, labelY - 76 - icon), icon, kin("pop", 100))}</g>`,
    text("your class", { x: cx, y: labelY, size: LINE, font: "medium", fill: c.t.ink2, anchor: "middle", kin: kin("fade", 300) }),
    lines(nameLines, { x: cx, y: nameY, size, font: "semibold", fill: c.t.ink, lineHeight: lh, anchor: "middle", tracking: HERO, kin: kin("pop", 500) }),
    lines(desc, { x: cx, y: descY, size: LEAD, font: "medium", fill: c.t.ink, lineHeight: 70, anchor: "middle", tracking: HEAD, kin: kin("rise", 1100) }),
  ].join("");
}

/**
 * Off the record: the lead finding as a big cobalt number with its line, then up to two more findings as
 * white numerals with muted captions. The open space above, between and below them is shared evenly.
 */
function roast(c: Ctx): string {
  const [lead, ...rest] = freshRoasts(c.w);
  if (!lead) return "";
  const skull = 64;
  const size = fit(lead.stat, "semibold", CW, 260, HERO);
  const statY = 400 + size * CAP;
  const leadLines = balance(typo(lead.line), "medium", LEAD, CW, HEAD);
  const leadEnd = statY + 140 + (leadLines.length - 1) * 70;
  const statSize = Math.min(120, ...rest.slice(0, 2).map((r) => fit(r.stat, "semibold", CW, 120, HERO)));
  const items = rest.slice(0, 2).map((r) => ({ stat: r.stat, ls: balance(typo(r.line), "medium", LINE, CW).slice(0, 2) }));
  const itemH = (ls: string[]): number => statSize * CAP + 72 + (ls.length - 1) * 54;
  const stack = items.reduce((a, r) => a + itemH(r.ls), 0);
  // Equal gaps above and between the follow-ups; the bottom gap is a little tighter, since the command sits under it.
  const room = 1690 - leadEnd - stack;
  const gapN = items.length + 0.6;
  const gap = Math.max(96, Math.min(220, room / gapN));
  let y = leadEnd + gap;
  const follow = items.map(({ stat, ls }, i) => {
    const d = 2400 + i * 450;
    const top = y + statSize * CAP;
    y += itemH(ls) + gap;
    return (
      text(stat, { y: top, size: statSize, font: "semibold", fill: c.t.ink, tracking: HERO, kin: kin("rise", d) }) +
      lines(ls, { y: top + 72, size: LINE, font: "medium", fill: c.t.ink2, lineHeight: 54, kin: kin("fade", d + 150) })
    );
  });
  return [
    c.d.emoji("skull", M, LABEL_Y - 15 - skull / 2, skull, kin("pop", 200)),
    text("off the record", { x: M + skull + 20, y: LABEL_Y, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade") }),
    text(lead.stat, { y: statY, size, font: "semibold", fill: c.t.accent, tracking: HERO, kin: kin("drop", 900) }),
    lines(leadLines, { y: statY + 140, size: LEAD, font: "medium", fill: c.t.ink, lineHeight: 70, tracking: HEAD, kin: kin("fade", 1400) }),
    follow.join(""),
  ].join("");
}

function topTool(w: Wrapped): string {
  const byTool = new Map<ToolKind, number>();
  for (const s of w.sources) byTool.set(s.tool, (byTool.get(s.tool) ?? 0) + s.share);
  const best = [...byTool.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return best ? nameCase(TOOL_LABEL[best[0]]) : "none";
}

function spec(c: Ctx): string {
  const w = c.w;
  const who = w.name ?? "your year";
  const series = promptSeries(w);
  const metrics: { label: string; value: string; hot: boolean }[] = [
    { label: "days", value: comma(w.activeDays), hot: false },
    { label: "prompts", value: big(w.prompts), hot: false },
    { label: w.tokens.total > 0 ? "tokens" : "words typed", value: w.tokens.total > 0 ? compact(w.tokens.total) : big(w.wordsTyped), hot: false },
    { label: w.cost > 0 ? "at api prices" : "replies", value: w.cost > 0 ? money(w.cost) : big(w.replies), hot: w.cost > 0 },
  ];
  const half = CW / 2;
  const valueSize = Math.min(...metrics.map((m) => fit(m.value, "semibold", half - 40, 112, HERO)));
  const nameSize = fit(who, "semibold", CW, 180, HERO);
  const nameY = 200 + nameSize * CAP;
  const gridTop = nameY + 170;
  const grid = metrics.map((m, i) => {
    const x = M + (i % 2) * half;
    const y = gridTop + Math.floor(i / 2) * 210 + valueSize * CAP;
    const d = 200 + i * 150;
    return [
      text(m.value, { x, y, size: valueSize, font: "semibold", fill: m.hot ? c.t.accent : c.t.ink, tracking: HERO, kin: kin("rise", d, true) }),
      caption(c, m.label, { x, y: y + 52, d }),
    ].join("");
  });
  const rows: [string, string][] = [
    ["top model", nameCase(w.models[0]?.label ?? "none")],
    ["top tool", topTool(w)],
    ["peak hour", hour(w.peakHour)],
    ["lines of code", w.code.added > 0 ? big(w.code.added) : "none"],
    ["class", w.persona.title],
  ];
  const kvTop = gridTop + 420 + valueSize * CAP;
  const kv = rows.map(([k, value], i) => {
    const y = kvTop + i * 76;
    const d = 800 + i * 90;
    return [
      text(k, { y, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", d) }),
      text(clip(value, "semibold", LINE, CW * 0.6), { x: W - M, y, size: LINE, font: "semibold", fill: c.t.ink, anchor: "end", kin: kin("fade", d) }),
    ].join("");
  });
  const pulseTop = kvTop + 4 * 76 + 80;
  return [
    text(who, { y: nameY, size: nameSize, font: "semibold", fill: c.t.ink, tracking: HERO, kin: kin("rise") }),
    text(windowText(w) === String(w.year) ? w.year + " with ai" : windowText(w), { y: nameY + 72, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 150) }),
    grid.join(""),
    kv.join(""),
    pulse(c, series, M, pulseTop, CW, Math.max(80, 1640 - pulseTop), 1300, 700),
    caption(c, series.interval === "week" ? "weekly prompts" : "daily prompts", { y: 1712, d: 1300 }),
  ].join("");
}

// ---------- squares for X ----------

export function totalCard(w: Wrapped): Card {
  const side = W;
  const svg = compose(
    w,
    "dark",
    (c) => {
      const hero = w.cost > 0 ? money(w.cost) : w.tokens.total > 0 ? compact(w.tokens.total) : big(w.prompts);
      const heroLabel = w.cost > 0 ? "at api prices" : w.tokens.total > 0 ? "tokens" : "prompts";
      // The year sits top right, so the left names only the person and, for a partial log, its dates.
      const who = [w.name, logWindow(w).partial ? windowText(w) : null].filter((x) => x !== null).join(" · ") || "aiwrapped";
      const size = fit(hero, "semibold", CW, 240, HERO);
      const heroY = 270 + size * CAP;
      const stats: [string, string][] = [
        [comma(w.activeDays), "days"],
        [big(w.prompts), "prompts"],
        w.tokens.total > 0 ? [compact(w.tokens.total), "tokens"] : [big(w.replies), "replies"],
      ];
      const colW = CW / 3;
      const statSize = Math.min(...stats.map(([v]) => fit(v, "semibold", colW - 30, 80, HEAD)));
      const statY = heroY + 220;
      const row = stats.map(([value, l], i) => {
        const d = 600 + i * 150;
        return text(value, { x: M + i * colW, y: statY, size: statSize, font: "semibold", fill: c.t.ink, tracking: HEAD, kin: kin("rise", d, true) }) + caption(c, l, { x: M + i * colW, y: statY + 48, d });
      });
      const byTool = new Map<string, number>();
      for (const s of w.sources) {
        const name = nameCase(TOOL_LABEL[s.tool]);
        byTool.set(name, (byTool.get(name) ?? 0) + s.share);
      }
      const toolRows = [...byTool.entries()].sort((a, b) => b[1] - a[1]);
      const barY = statY + 130;
      const legend: Seg[] = toolRows.slice(0, 4).map(([name, share], i) => ({ text: (i > 0 ? "   " : "") + name + " " + percent(share), fill: i === 0 ? c.t.ink : c.t.ink2 }));
      const colors = toolRows.map((_, i) => (i === 0 ? c.t.accent : (c.t.ranked[Math.min(i - 1, c.t.ranked.length - 1)] ?? c.t.mid)));
      const yearStr = String(w.year);
      const whoFit = clip(who, "medium", CAPTION, CW - measure(yearStr, "medium", CAPTION) - 36);
      return [
        caption(c, whoFit, { y: TOP_Y }),
        caption(c, yearStr, { x: W - M, y: TOP_Y, anchor: "end" }),
        text(hero, { y: heroY, size, font: "semibold", fill: c.t.accent, tracking: HERO, kin: kin("rise", 0, true) }),
        text(heroLabel, { y: heroY + 76, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade", 300) }),
        row.join(""),
        toolRows.length > 0 ? segments(c, M, barY, CW, 8, toolRows.map(([, s]) => s), colors, 1000) : "",
        toolRows.length > 0 ? text(legend, { y: barY + 60, size: CAPTION, font: "medium", fill: c.t.ink2, kin: kin("fade", 1100) }) : "",
      ].join("");
    },
    side,
  );
  return { slug: "total-square", title: "the total, for x", svg };
}

export function roastSquare(w: Wrapped): Card | null {
  const lead = freshRoasts(w)[0];
  if (!lead) return null;
  const side = W;
  const svg = compose(
    w,
    "dark",
    (c) => {
      const size = fit(lead.stat, "semibold", CW, 280, HERO);
      const leadLines = balance(typo(lead.line), "medium", 48, CW, HEAD).slice(0, 3);
      const block = 60 + 70 + size * CAP + 110 + (leadLines.length - 1) * 60;
      const titleY = Math.round(TOP_Y + (footY(side) - TOP_Y - block) / 2 + 44);
      const statY = titleY + 70 + size * CAP;
      return [
        c.d.emoji("skull", M, titleY - 15 - 32, 64, kin("pop", 200)),
        text("off the record", { x: M + 84, y: titleY, size: LINE, font: "medium", fill: c.t.ink2, kin: kin("fade") }),
        text(lead.stat, { y: statY, size, font: "semibold", fill: c.t.accent, tracking: HERO, kin: kin("drop", 800) }),
        lines(leadLines, { y: statY + 110, size: 48, font: "medium", fill: c.t.ink, lineHeight: 60, tracking: HEAD, kin: kin("fade", 1200) }),
      ].join("");
    },
    side,
    "npx aiwrapped --roast",
  );
  return { slug: "roast-square", title: "the roast, for x", svg };
}

export interface CardOptions { roast: boolean; hideProjects: boolean; today: number }

export function buildCards(w: Wrapped, o: CardOptions): Card[] {
  const plan: [string, string, ToneKey, (c: Ctx) => string, boolean][] = [
    ["cover", "your year with ai", "dark", cover, true],
    ["receipts", "the totals", "light", receipts, true],
    ["punched", "active days", "dark", (c) => punched(c, o.today), w.activeDays > 0],
    ["prompts", "you sent", "light", prompts, w.prompts > 0],
    ["peak-hour", "peak hour", "dark", dial, w.prompts >= 10],
    ["tools", "where you worked", "light", tools, w.sources.length > 0],
    ["models", "top model", "dark", models, w.models.length > 0],
    ["code", "your agents wrote", "light", code, w.code.added > 0],
    ["vibes", "vibe check", "dark", vibes, w.prompts > 0],
    ["projects", "top projects", "light", projects, !o.hideProjects && namedProjects(w).length > 0],
    ["class", "your class", "cobalt", persona, true],
    ["roast", "off the record", "dark", roast, o.roast && w.roasts.length > 0],
    ["spec-sheet", "your year on one sheet", "light", spec, true],
  ];
  return plan.filter((p) => p[4]).map(([slug, title, tone, make]) => ({ slug, title, svg: compose(w, tone, make) }));
}

export type { FontKey };
