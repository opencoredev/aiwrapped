import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const FONT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "fonts");

export type FontKey = "display" | "bold" | "serif" | "mono" | "monoBold";

interface FontDef { family: string; weight: number; style: "normal" | "italic"; file: string }

export const FONTS: Record<FontKey, FontDef> = {
  display: { family: "Big Shoulders Display", weight: 900, style: "normal", file: "BigShouldersDisplay-900.ttf" },
  bold: { family: "Big Shoulders Display", weight: 700, style: "normal", file: "BigShouldersDisplay-700.ttf" },
  serif: { family: "Instrument Serif", weight: 400, style: "italic", file: "InstrumentSerif-Italic.ttf" },
  mono: { family: "JetBrains Mono", weight: 500, style: "normal", file: "JetBrainsMono-500.ttf" },
  monoBold: { family: "JetBrains Mono", weight: 700, style: "normal", file: "JetBrainsMono-700.ttf" },
};

export const fontFiles = (): string[] => [...new Set(Object.values(FONTS).map((f) => join(FONT_DIR, f.file)))];

interface Metrics { upm: number; advance: (cp: number) => number }

function parse(buf: Buffer): Metrics {
  const tables = new Map<string, number>();
  const n = buf.readUInt16BE(4);
  for (let i = 0; i < n; i++) tables.set(buf.toString("ascii", 12 + i * 16, 16 + i * 16), buf.readUInt32BE(20 + i * 16));
  const head = tables.get("head")!;
  const hhea = tables.get("hhea")!;
  const hmtx = tables.get("hmtx")!;
  const cmap = tables.get("cmap")!;
  const upm = buf.readUInt16BE(head + 18);
  const numH = buf.readUInt16BE(hhea + 34);
  let sub = -1;
  for (let i = 0; i < buf.readUInt16BE(cmap + 2); i++) {
    const platform = buf.readUInt16BE(cmap + 4 + i * 8);
    const off = cmap + buf.readUInt32BE(cmap + 8 + i * 8);
    if ((platform === 3 || platform === 0) && buf.readUInt16BE(off) === 4) {
      sub = off;
      break;
    }
  }
  const segX2 = buf.readUInt16BE(sub + 6);
  const ends = sub + 14;
  const starts = ends + segX2 + 2;
  const deltas = starts + segX2;
  const ranges = deltas + segX2;
  const glyph = (cp: number): number => {
    for (let i = 0; i < segX2 / 2; i++) {
      if (cp > buf.readUInt16BE(ends + i * 2)) continue;
      const start = buf.readUInt16BE(starts + i * 2);
      if (cp < start) return 0;
      const delta = buf.readInt16BE(deltas + i * 2);
      const ro = buf.readUInt16BE(ranges + i * 2);
      if (ro === 0) return (cp + delta) & 0xffff;
      const g = buf.readUInt16BE(ranges + i * 2 + ro + (cp - start) * 2);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
  const cache = new Map<number, number>();
  return {
    upm,
    advance: (cp) => {
      let a = cache.get(cp);
      if (a === undefined) {
        a = buf.readUInt16BE(hmtx + Math.min(glyph(cp), numH - 1) * 4);
        cache.set(cp, a);
      }
      return a;
    },
  };
}

const loaded = new Map<FontKey, Metrics>();

const metrics = (key: FontKey): Metrics => {
  let m = loaded.get(key);
  if (!m) {
    m = parse(readFileSync(join(FONT_DIR, FONTS[key].file)));
    loaded.set(key, m);
  }
  return m;
};

export function measure(text: string, font: FontKey, size: number, tracking = 0): number {
  const m = metrics(font);
  let units = 0;
  let count = 0;
  for (const ch of text) {
    units += m.advance(ch.codePointAt(0) ?? 32);
    count++;
  }
  return (units / m.upm) * size + tracking * size * Math.max(0, count - 1);
}

export const fit = (text: string, font: FontKey, maxWidth: number, maxSize: number, tracking = 0): number =>
  Math.floor(Math.min(maxSize, (maxSize * maxWidth) / Math.max(1, measure(text, font, maxSize, tracking))));

function splitLong(word: string, font: FontKey, size: number, maxWidth: number): string[] {
  if (measure(word, font, size) <= maxWidth) return [word];
  const out: string[] = [];
  let cur = "";
  for (const part of word.split(/(?<=[-_/.])/)) {
    if (cur && measure(cur + part, font, size) > maxWidth) {
      out.push(cur);
      cur = part;
    } else cur += part;
  }
  if (cur) out.push(cur);
  return out.flatMap((piece) => {
    if (measure(piece, font, size) <= maxWidth) return [piece];
    const chars: string[] = [];
    let c = "";
    for (const ch of piece) {
      if (c && measure(c + ch, font, size) > maxWidth) {
        chars.push(c);
        c = ch;
      } else c += ch;
    }
    return c ? [...chars, c] : chars;
  });
}

export function wrap(text: string, font: FontKey, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean).flatMap((w) => splitLong(w, font, size, maxWidth))) {
    const next = cur ? cur + " " + word : word;
    if (cur && measure(next, font, size) > maxWidth) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
