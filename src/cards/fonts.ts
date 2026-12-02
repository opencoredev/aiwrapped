import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const FONT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "fonts");

/** A weight. The optical size (Inter for text, Inter Display for display) follows from the font size. */
export type FontKey = "regular" | "medium" | "semibold" | "bold";

export type Family = "Inter" | "Inter Display";

export interface Face { family: Family; weight: 400 | 500 | 600 | 700; file: string }

/** Sizes at or above this render in Inter Display, whose counters and spacing are tuned for large type. */
export const DISPLAY_SIZE = 40;

export const FAMILY: Family = "Inter";

const TEXT: Record<FontKey, Face> = {
  regular: { family: "Inter", weight: 400, file: "Inter-Regular.ttf" },
  medium: { family: "Inter", weight: 500, file: "Inter-Medium.ttf" },
  semibold: { family: "Inter", weight: 600, file: "Inter-SemiBold.ttf" },
  // No text-size bold ships; small bold falls through to Inter Display Bold.
  bold: { family: "Inter Display", weight: 700, file: "InterDisplay-Bold.ttf" },
};

const DISPLAY: Record<FontKey, Face> = {
  regular: { family: "Inter Display", weight: 400, file: "InterDisplay-Regular.ttf" },
  medium: { family: "Inter Display", weight: 500, file: "InterDisplay-Medium.ttf" },
  semibold: { family: "Inter Display", weight: 600, file: "InterDisplay-SemiBold.ttf" },
  bold: { family: "Inter Display", weight: 700, file: "InterDisplay-Bold.ttf" },
};

export const face = (font: FontKey, size: number): Face => (size >= DISPLAY_SIZE ? DISPLAY : TEXT)[font];

/** Every bundled face, text and display. */
export const FACES: readonly Face[] = [...new Set([...Object.values(TEXT), ...Object.values(DISPLAY)])];

export const fontFiles = (): string[] => [...new Set([...Object.values(TEXT), ...Object.values(DISPLAY)].map((f) => join(FONT_DIR, f.file)))];

/** `glyph` returns 0 (.notdef) for a code point the font does not map. */
interface Metrics { upm: number; glyph: (cp: number) => number; advance: (cp: number) => number }

function parse(buf: Buffer): Metrics {
  const tables = new Map<string, number>();
  const n = buf.readUInt16BE(4);
  for (let i = 0; i < n; i++) tables.set(buf.toString("ascii", 12 + i * 16, 16 + i * 16), buf.readUInt32BE(20 + i * 16));
  const table = (tag: string): number => {
    const off = tables.get(tag);
    if (off === undefined) throw new Error("font is missing its " + tag + " table");
    return off;
  };
  const head = table("head");
  const hhea = table("hhea");
  const hmtx = table("hmtx");
  const cmap = table("cmap");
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
  if (sub < 0) throw new Error("font has no format 4 Unicode cmap");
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
    glyph,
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

const loaded = new Map<string, Metrics>();

const metrics = (file: string): Metrics => {
  let m = loaded.get(file);
  if (!m) {
    m = parse(readFileSync(join(FONT_DIR, file)));
    loaded.set(file, m);
  }
  return m;
};

/** Advance width in pixels. Kerning is left out, so this runs a few pixels wide on long display lines. */
export function measure(text: string, font: FontKey, size: number, tracking = 0): number {
  const m = metrics(face(font, size).file);
  let ems = 0;
  let count = 0;
  for (const ch of text) {
    ems += m.advance(ch.codePointAt(0) ?? 32) / m.upm;
    count++;
  }
  return ems * size + tracking * size * Math.max(0, count - 1);
}

/** True when both optical sizes of the weight have a real glyph for every character. */
export function covers(text: string, font: FontKey): boolean {
  const files = [TEXT[font].file, DISPLAY[font].file];
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 32;
    if (files.some((f) => metrics(f).glyph(cp) === 0)) return false;
  }
  return true;
}

/** The largest size, up to `maxSize`, at which `text` fits `maxWidth`. */
export function fit(text: string, font: FontKey, maxWidth: number, maxSize: number, tracking = 0): number {
  let size = Math.floor(Math.min(maxSize, (maxSize * maxWidth) / Math.max(1, measure(text, font, maxSize, tracking))));
  // Crossing the optical-size threshold swaps fonts, so step down until the chosen face fits too.
  while (size > 1 && measure(text, font, size, tracking) > maxWidth) size--;
  return size;
}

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

export function wrap(text: string, font: FontKey, size: number, maxWidth: number, tracking = 0): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean).flatMap((w) => splitLong(w, font, size, maxWidth))) {
    const next = cur ? cur + " " + word : word;
    if (cur && measure(next, font, size, tracking) > maxWidth) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
