import { closeSync, constants, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { crc32 } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Bundled fallback emoji: Twemoji artwork (CC-BY 4.0, see LICENSE-Twemoji.txt), 160×160 PNGs. */
export const EMOJI_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "emoji");

export const EMOJI = ["person", "robot", "skull", "fire", "moon", "brain", "zap", "pray", "memo", "speech", "calendar", "sun", "sparkles", "handshake", "rage"] as const;

export type Emoji = (typeof EMOJI)[number];

/** The Unicode scalar each key is drawn from when a system emoji font is available. */
export const CODEPOINTS = {
  person: 0x1f9d1,
  robot: 0x1f916,
  skull: 0x1f480,
  fire: 0x1f525,
  moon: 0x1f319,
  brain: 0x1f9e0,
  zap: 0x26a1,
  pray: 0x1f64f,
  memo: 0x1f4dd,
  speech: 0x1f4ac,
  calendar: 0x1f4c5,
  sun: 0x2600,
  sparkles: 0x2728,
  handshake: 0x1f91d,
  rage: 0x1f92c,
} as const satisfies Record<Emoji, number>;

export const APPLE_EMOJI_FONT = "/System/Library/Fonts/Apple Color Emoji.ttc";

export type EmojiFontSource = { kind: "bundled" } | { kind: "font"; path: string };

/**
 * Where emoji artwork comes from. `AIWRAP_EMOJI_FONT` (or the older `AIWRAPPED_EMOJI_FONT`) wins: a path to a `.ttc`/`.ttf` with an `sbix` table,
 * or `none`/`fallback` for the bundled Twemoji. Otherwise macOS uses its installed Apple Color Emoji.
 */
export function emojiFontSource(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): EmojiFontSource {
  const setting = (env.AIWRAP_EMOJI_FONT ?? env.AIWRAPPED_EMOJI_FONT)?.trim();
  if (setting !== undefined && setting !== "") {
    const lower = setting.toLowerCase();
    return lower === "none" || lower === "fallback" ? { kind: "bundled" } : { kind: "font", path: setting };
  }
  return platform === "darwin" ? { kind: "font", path: APPLE_EMOJI_FONT } : { kind: "bundled" };
}

const bundled = new Map<Emoji, string>();
let system: ReadonlyMap<Emoji, string> | undefined;

/** Forgets the loaded font and bundled PNGs so the next `emojiUrl` call re-reads `AIWRAP_EMOJI_FONT`. */
export function resetEmojiCache(): void {
  bundled.clear();
  system = undefined;
}

/**
 * The emoji as a PNG data URL: from the system emoji font when one is available and has the glyph as PNG,
 * else the bundled Twemoji PNG. The font is read once per process; a bad or missing font never throws.
 */
export function emojiUrl(key: Emoji): string {
  system ??= loadSystemEmoji(emojiFontSource());
  return system.get(key) ?? bundledUrl(key);
}

function bundledUrl(key: Emoji): string {
  const cached = bundled.get(key);
  if (cached !== undefined) return cached;
  const url = pngDataUrl(readFileSync(join(EMOJI_DIR, key + ".png")));
  bundled.set(key, url);
  return url;
}

function pngDataUrl(bytes: Uint8Array): string {
  return "data:image/png;base64," + Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

function loadSystemEmoji(source: EmojiFontSource): ReadonlyMap<Emoji, string> {
  const out = new Map<Emoji, string>();
  if (source.kind === "bundled") return out;
  let fd: number | undefined;
  try {
    // Non-blocking so a FIFO (or a symlink to one) can't stall the open; `fileReader` then rejects anything
    // that isn't a regular file. Symlinks to regular fonts still resolve.
    fd = openSync(source.path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const pngs = extractSbixPngs(fileReader(fd), Object.values(CODEPOINTS));
    for (const key of EMOJI) {
      const png = pngs.get(CODEPOINTS[key]);
      if (png !== undefined) out.set(key, pngDataUrl(png));
    }
  } catch {
    // Missing, unreadable or malformed font: every key uses the bundled PNG.
    out.clear();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return out;
}

/** Reads `length` bytes at `offset`, throwing a RangeError when the source is shorter. */
export type ByteReader = (offset: number, length: number) => Uint8Array;

function fileReader(fd: number): ByteReader {
  const stat = fstatSync(fd);
  if (!stat.isFile()) throw new Error("emoji font is not a regular file");
  const size = stat.size;
  return (offset, length) => {
    checkRange(offset, length, size);
    const buf = Buffer.alloc(length);
    let done = 0;
    while (done < length) {
      const n = readSync(fd, buf, done, length - done, offset + done);
      if (n === 0) throw new RangeError("font file ended early");
      done += n;
    }
    return buf;
  };
}

/** A reader over bytes already in memory. */
export function bufferReader(bytes: Uint8Array): ByteReader {
  return (offset, length) => {
    checkRange(offset, length, bytes.byteLength);
    return bytes.subarray(offset, offset + length);
  };
}

function checkRange(offset: number, length: number, size: number): void {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > size) {
    throw new RangeError(`read of ${length} bytes at ${offset} is outside the font (${size} bytes)`);
  }
}

const TAG_TTCF = 0x74746366; // 'ttcf'
const TAG_PNG = 0x706e6720; // 'png '
const TAG_DUPE = 0x64757065; // 'dupe'
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
/** Sanity limits so a hostile file can't make us allocate or loop without bound. */
const MAX_TABLES = 512;
const MAX_CMAP_BYTES = 16 << 20;
const MAX_STRIKES = 256;
const MAX_GLYPH_BYTES = 8 << 20;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function tag(s: string): number {
  return ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;
}

type TableRecord = { offset: number; length: number };


/** A Unicode cmap subtable whose declared length and arrays were checked against the cmap table. */
type CmapSubtable =
  | { kind: "format12"; at: number; groups: number }
  | { kind: "format4"; at: number; end: number; segCount: number };

/** A strike in absolute file offsets: `end` is the next strike's offset or the end of `sbix`. */
type Strike = { at: number; end: number; ppem: number };

/**
 * Pulls the PNG bitmap for each codepoint out of an SFNT or TrueType Collection (first font) with an `sbix`
 * table, using the largest strike that has a PNG for the glyph. Codepoints without a PNG glyph are left out.
 * Every read stays inside the table, subtable or strike that declares it, and each PNG's chunk structure is
 * checked before it is returned. Throws RangeError or Error on malformed input; callers treat any throw as
 * "no system emoji".
 */
export function extractSbixPngs(read: ByteReader, codepoints: readonly number[]): Map<number, Uint8Array> {
  const tables = tableDirectory(read, fontOffset(read));
  const cmap = tables.get(tag("cmap"));
  const sbix = tables.get(tag("sbix"));
  const maxp = tables.get(tag("maxp"));
  if (cmap === undefined || sbix === undefined || maxp === undefined) throw new Error("font has no cmap, sbix or maxp table");
  const numGlyphs = view(readTable(read, maxp, 0, 6)).getUint16(4);
  const lookup = cmapLookup(read, cmap);
  const strikes = sbixStrikes(read, sbix, numGlyphs);
  const out = new Map<number, Uint8Array>();
  for (const cp of codepoints) {
    const gid = lookup(cp);
    if (gid === 0 || gid >= numGlyphs) continue;
    for (const strike of strikes) {
      const png = strikePng(read, strike, gid, numGlyphs);
      if (png !== undefined) {
        out.set(cp, png);
        break;
      }
    }
  }
  return out;
}

/** Reads `length` bytes at `rel` within a table, throwing when that range crosses the table's declared length. */
function readTable(read: ByteReader, table: TableRecord, rel: number, length: number): Uint8Array {
  checkRange(rel, length, table.length);
  return read(table.offset + rel, length);
}

function fontOffset(read: ByteReader): number {
  const head = view(read(0, 12));
  if (head.getUint32(0) !== TAG_TTCF) return 0;
  if (head.getUint32(8) < 1) throw new Error("collection holds no fonts");
  return view(read(12, 4)).getUint32(0);
}

function tableDirectory(read: ByteReader, at: number): Map<number, TableRecord> {
  const head = view(read(at, 12));
  const version = head.getUint32(0);
  if (version !== 0x00010000 && version !== tag("true") && version !== tag("OTTO")) throw new Error("not an SFNT font");
  const numTables = head.getUint16(4);
  if (numTables > MAX_TABLES) throw new Error("too many tables");
  const dir = view(read(at + 12, numTables * 16));
  const out = new Map<number, TableRecord>();
  for (let i = 0; i < numTables; i++) {
    out.set(dir.getUint32(i * 16), { offset: dir.getUint32(i * 16 + 8), length: dir.getUint32(i * 16 + 12) });
  }
  return out;
}

/** Builds a codepoint → glyph id lookup from the Unicode format 12 and format 4 subtables, in that order. */
function cmapLookup(read: ByteReader, cmap: TableRecord): (cp: number) => number {
  if (cmap.length > MAX_CMAP_BYTES) throw new Error("cmap table too large");
  const t = view(readTable(read, cmap, 0, cmap.length));
  const cmapEnd = t.byteLength;
  if (cmapEnd < 4) throw new Error("cmap header is truncated");
  const count = t.getUint16(2);
  if (4 + count * 8 > cmapEnd) throw new Error("cmap encoding records run past the table");
  const format12: CmapSubtable[] = [];
  const format4: CmapSubtable[] = [];
  for (let i = 0; i < count; i++) {
    const platform = t.getUint16(4 + i * 8);
    const encoding = t.getUint16(6 + i * 8);
    const offset = t.getUint32(8 + i * 8);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode || offset + 2 > cmapEnd) continue;
    const sub = cmapSubtable(t, offset);
    if (sub?.kind === "format12") format12.push(sub);
    else if (sub?.kind === "format4") format4.push(sub);
  }
  if (format12.length === 0 && format4.length === 0) throw new Error("no usable Unicode cmap subtable");
  return (cp) => {
    for (const sub of format12) {
      const gid = lookupSubtable(t, sub, cp);
      if (gid !== 0) return gid;
    }
    if (cp > 0xffff) return 0;
    for (const sub of format4) {
      const gid = lookupSubtable(t, sub, cp);
      if (gid !== 0) return gid;
    }
    return 0;
  };
}

/**
 * Parses the format 12 or format 4 subtable at `at`, or undefined for other formats and for subtables whose
 * declared length is too short, runs past the cmap table, or can't hold the arrays it declares.
 */
function cmapSubtable(t: DataView, at: number): CmapSubtable | undefined {
  const cmapEnd = t.byteLength;
  const format = t.getUint16(at);
  // Check the declared length before reading any header field past it.
  if (format === 12) {
    if (at + 8 > cmapEnd) return undefined;
    const length = t.getUint32(at + 4);
    if (length < 16 || at + length > cmapEnd) return undefined;
    const groups = t.getUint32(at + 12);
    if (16 + groups * 12 > length) return undefined;
    return { kind: "format12", at, groups };
  }
  if (format === 4) {
    if (at + 4 > cmapEnd) return undefined;
    const length = t.getUint16(at + 2);
    if (length < 14 || at + length > cmapEnd) return undefined;
    const segCount = t.getUint16(at + 6) >>> 1;
    if (14 + segCount * 8 + 2 > length) return undefined;
    return { kind: "format4", at, end: at + length, segCount };
  }
  return undefined;
}

function lookupSubtable(t: DataView, sub: CmapSubtable, cp: number): number {
  switch (sub.kind) {
    case "format12":
      return lookupFormat12(t, sub.at, sub.groups, cp);
    case "format4":
      return lookupFormat4(t, sub.at, sub.end, sub.segCount, cp);
    default: {
      const _exhaustive: never = sub;
      return _exhaustive;
    }
  }
}

function lookupFormat12(t: DataView, at: number, groups: number, cp: number): number {
  let lo = 0;
  let hi = groups - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const g = at + 16 + mid * 12;
    const start = t.getUint32(g);
    const end = t.getUint32(g + 4);
    if (cp < start) hi = mid - 1;
    else if (cp > end) lo = mid + 1;
    else return t.getUint32(g + 8) + (cp - start);
  }
  return 0;
}

/** `subEnd` is the subtable's declared end; a glyph id array entry past it reads as "no glyph". */
function lookupFormat4(t: DataView, at: number, subEnd: number, segCount: number, cp: number): number {
  const ends = at + 14;
  const starts = ends + segCount * 2 + 2;
  const deltas = starts + segCount * 2;
  const ranges = deltas + segCount * 2;
  for (let i = 0; i < segCount; i++) {
    if (t.getUint16(ends + i * 2) < cp) continue;
    const start = t.getUint16(starts + i * 2);
    if (start > cp) return 0;
    const delta = t.getUint16(deltas + i * 2);
    const rangeAt = ranges + i * 2;
    const range = t.getUint16(rangeAt);
    if (range === 0) return (cp + delta) & 0xffff;
    const entry = rangeAt + range + (cp - start) * 2;
    if (entry + 2 > subEnd) return 0;
    const gid = t.getUint16(entry);
    return gid === 0 ? 0 : (gid + delta) & 0xffff;
  }
  return 0;
}

/**
 * The strikes that fit inside `sbix`, largest ppem first. Each strike ends at the next strike offset or the end
 * of the table, and must hold its header and all `numGlyphs + 1` glyph offsets.
 */
function sbixStrikes(read: ByteReader, sbix: TableRecord, numGlyphs: number): Strike[] {
  const head = view(readTable(read, sbix, 0, 8));
  const numStrikes = head.getUint32(4);
  if (numStrikes === 0 || numStrikes > MAX_STRIKES) throw new Error("sbix has no usable strikes");
  const offsets = view(readTable(read, sbix, 8, numStrikes * 4));
  const rels: number[] = [];
  for (let i = 0; i < numStrikes; i++) rels.push(offsets.getUint32(i * 4));
  const bounds = [...new Set(rels.filter((rel) => rel < sbix.length)), sbix.length].sort((a, b) => a - b);
  const headerBytes = 4 + (numGlyphs + 1) * 4;
  const strikes: Strike[] = [];
  for (const rel of new Set(rels)) {
    if (rel >= sbix.length) continue;
    const next = bounds.find((b) => b > rel) ?? sbix.length;
    const endRel = Math.min(next, sbix.length);
    if (endRel - rel < headerBytes) continue;
    const at = sbix.offset + rel;
    strikes.push({ at, end: sbix.offset + endRel, ppem: view(read(at, 2)).getUint16(0) });
  }
  return strikes.sort((a, b) => b.ppem - a.ppem);
}

/** The glyph's PNG in one strike, following a single `dupe` reference; undefined when it isn't a valid PNG. */
function strikePng(read: ByteReader, strike: Strike, gid: number, numGlyphs: number, hops = 0): Uint8Array | undefined {
  const offsets = view(read(strike.at + 4 + gid * 4, 8));
  const g0 = offsets.getUint32(0);
  const g1 = offsets.getUint32(4);
  if (g0 > g1 || strike.at + g1 > strike.end) return undefined;
  const size = g1 - g0;
  if (size < 8 || size > MAX_GLYPH_BYTES) return undefined;
  const glyph = read(strike.at + g0, size);
  const type = view(glyph).getUint32(4);
  if (type === TAG_DUPE && hops === 0 && size >= 10) {
    const target = view(glyph).getUint16(8);
    return target < numGlyphs ? strikePng(read, strike, target, numGlyphs, 1) : undefined;
  }
  if (type !== TAG_PNG) return undefined;
  const png = glyph.subarray(8);
  return isWellFormedPng(png) ? Uint8Array.from(png) : undefined;
}

const PNG_IHDR = 0x49484452; // 'IHDR'
const PNG_IDAT = 0x49444154; // 'IDAT'
const PNG_IEND = 0x49454e44; // 'IEND'
const PNG_MAX_U31 = 0x7fffffff;

/**
 * True when `png` is a structurally complete PNG: the signature, then `IHDR` first with a 13-byte body and
 * positive dimensions, at least one `IDAT`, every chunk (length, type, data, CRC) inside the payload with a
 * matching CRC, and `IEND` as the last chunk ending exactly at the end of the payload.
 */
export function isWellFormedPng(png: Uint8Array): boolean {
  if (png.byteLength < PNG_MAGIC.length || PNG_MAGIC.some((b, i) => png[i] !== b)) return false;
  const v = view(png);
  let pos = PNG_MAGIC.length;
  let first = true;
  let sawData = false;
  while (pos + 12 <= png.byteLength) {
    const len = v.getUint32(pos);
    if (len > PNG_MAX_U31 || pos + 12 + len > png.byteLength) return false;
    const type = v.getUint32(pos + 4);
    if (crc32(png.subarray(pos + 4, pos + 8 + len)) !== v.getUint32(pos + 8 + len)) return false;
    if (first) {
      if (type !== PNG_IHDR || len !== 13) return false;
      const width = v.getUint32(pos + 8);
      const height = v.getUint32(pos + 12);
      if (width === 0 || height === 0 || width > PNG_MAX_U31 || height > PNG_MAX_U31) return false;
      first = false;
    } else if (type === PNG_IHDR) {
      return false;
    }
    if (type === PNG_IDAT) sawData = true;
    pos += 12 + len;
    if (type === PNG_IEND) return len === 0 && sawData && pos === png.byteLength;
  }
  return false;
}
