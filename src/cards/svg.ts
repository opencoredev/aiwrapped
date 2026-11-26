import { FONTS, type FontKey } from "./fonts.js";

export const W = 1080;
export const H = 1920;
export const M = 88;
export const CW = W - M * 2;

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

interface TextOpts { x?: number; y: number; size: number; font: FontKey; fill: string; anchor?: "start" | "middle" | "end"; opacity?: number; tracking?: number }

export function text(s: string, o: TextOpts): string {
  const f = FONTS[o.font];
  const attrs = [
    `x="${o.x ?? M}"`,
    `y="${o.y}"`,
    `font-family="${f.family}"`,
    `font-weight="${f.weight}"`,
    f.style === "italic" ? `font-style="italic"` : "",
    `font-size="${o.size}"`,
    `fill="${o.fill}"`,
    o.anchor && o.anchor !== "start" ? `text-anchor="${o.anchor}"` : "",
    o.opacity !== undefined ? `fill-opacity="${o.opacity}"` : "",
    o.tracking ? `letter-spacing="${(o.tracking * o.size).toFixed(1)}"` : "",
  ].filter(Boolean);
  return `<text ${attrs.join(" ")}>${esc(s)}</text>`;
}

export function lines(ls: string[], o: TextOpts & { lineHeight: number }): string {
  return ls.map((l, i) => text(l, { ...o, y: o.y + i * o.lineHeight })).join("");
}

export const rect = (x: number, y: number, w: number, h: number, fill: string, extra = ""): string =>
  `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, w).toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" fill="${fill}" ${extra}/>`;

export const circle = (cx: number, cy: number, r: number, fill: string, extra = ""): string =>
  `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${fill}" ${extra}/>`;

export const doc = (bg: string, body: string, h = H): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}"><rect width="${W}" height="${h}" fill="${bg}"/>${body}</svg>`;

export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
