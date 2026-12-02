import { emojiUrl, type Emoji } from "./emoji.js";
import { face, type FontKey } from "./fonts.js";

export const W = 1080;
export const H = 1920;
export const M = 96;
export const CW = W - M * 2;

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const n = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/**
 * Motion hooks for the live viewer, written as `class` and `data-*` attributes. resvg ignores both, so
 * the PNGs are unaffected; the viewer's stylesheet and script read them to choreograph each card.
 */
export type Motion = "rise" | "fade" | "pop" | "drop" | "grow-x" | "grow-y" | "dot" | "stretch";

/** `d` delays the motion by that many milliseconds; `count` rolls the text up from zero to its final value. */
export const kin = (motion: Motion, d = 0, count = false): string =>
  `class="k k-${motion}"` + (d > 0 ? ` data-d="${Math.round(d)}"` : "") + (count ? ' data-count=""' : "");

export interface TextOpts { x?: number; y: number; size: number; font: FontKey; fill: string; anchor?: "start" | "middle" | "end"; opacity?: number; tracking?: number; kin?: string }

/** One run inside a line of text. Runs without a fill or font inherit the line's. */
export interface Seg { text: string; fill?: string; font?: FontKey }

const fontAttrs = (font: FontKey, size: number): string => {
  const f = face(font, size);
  return `font-family="${f.family}" font-weight="${f.weight}"`;
};

/** A line of text. Pass runs to color part of it, so the renderer, not our metrics, places each run. */
export function text(s: string | readonly Seg[], o: TextOpts): string {
  const attrs = [
    `x="${n(o.x ?? M)}"`,
    `y="${n(o.y)}"`,
    fontAttrs(o.font, o.size),
    `font-size="${n(o.size)}"`,
    `fill="${o.fill}"`,
    o.anchor && o.anchor !== "start" ? `text-anchor="${o.anchor}"` : "",
    o.opacity !== undefined ? `fill-opacity="${o.opacity}"` : "",
    o.tracking ? `letter-spacing="${(o.tracking * o.size).toFixed(2)}"` : "",
    o.kin ?? "",
  ].filter(Boolean);
  const body =
    typeof s === "string"
      ? esc(s)
      : s
          .map((seg) => {
            const extra = [seg.fill && seg.fill !== o.fill ? `fill="${seg.fill}"` : "", seg.font && seg.font !== o.font ? fontAttrs(seg.font, o.size) : ""].filter(Boolean);
            return extra.length > 0 ? `<tspan ${extra.join(" ")}>${esc(seg.text)}</tspan>` : esc(seg.text);
          })
          .join("");
  // Runs often start with a space; without preserve the renderer drops it at the tspan boundary.
  if (typeof s !== "string") attrs.push('xml:space="preserve"');
  return `<text ${attrs.join(" ")}>${body}</text>`;
}

export function lines(ls: readonly (string | readonly Seg[])[], o: TextOpts & { lineHeight: number }): string {
  return ls.map((l, i) => text(l, { ...o, y: o.y + i * o.lineHeight })).join("");
}

export const rect = (x: number, y: number, w: number, h: number, fill: string, extra = ""): string =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(0, w))}" height="${n(Math.max(0, h))}" fill="${fill}" ${extra}/>`;

export const circle = (cx: number, cy: number, r: number, fill: string, extra = ""): string =>
  `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${fill}" ${extra}/>`;

export const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, extra = ""): string =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${stroke}" ${extra}/>`;

export const path = (d: string, stroke: string, extra = ""): string => `<path d="${d}" fill="none" stroke="${stroke}" ${extra}/>`;

export const doc = (bg: string, body: string, h = H, defs = ""): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}">${defs ? "<defs>" + defs + "</defs>" : ""}<rect width="${W}" height="${h}" fill="${bg}"/>${body}</svg>`;

/**
 * Collects clip paths and emoji images for one SVG document and hands back unique ids. Cards are flat:
 * no gradients, no filters. Each emoji's PNG is stored once per size, so fourteen robots cost one image.
 */
export class Defs {
  private readonly items: string[] = [];
  private readonly emojis = new Map<string, string>();
  private count = 0;

  private next(prefix: string): string {
    this.count += 1;
    return prefix + this.count;
  }

  /** A rounded-rect clip path; returns a `url(#id)` reference. */
  clip(x: number, y: number, w: number, h: number, r: number): string {
    const id = this.next("c");
    this.items.push(`<clipPath id="${id}">${rect(x, y, w, h, "#000", `rx="${r}"`)}</clipPath>`);
    return `url(#${id})`;
  }

  /** Places an emoji as a square `size` wide with its top left at (x, y); repeats reuse one `<image>`. */
  emoji(key: Emoji, x: number, y: number, size: number, extra = ""): string {
    const k = key + "@" + n(size);
    let id = this.emojis.get(k);
    if (id === undefined) {
      id = this.next("e");
      this.emojis.set(k, id);
      this.items.push(`<image id="${id}" width="${n(size)}" height="${n(size)}" href="${emojiUrl(key)}"/>`);
    }
    return `<use href="#${id}" x="${n(x)}" y="${n(y)}" data-emoji="${key}" ${extra}/>`;
  }

  toString(): string {
    return this.items.join("");
  }
}

export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
