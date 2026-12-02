import { Resvg, type RenderedImage } from "@resvg/resvg-js";
import { FAMILY, fontFiles } from "./cards/fonts.js";

/** Rasterizes a card SVG with only the bundled fonts, so output never depends on the machine. */
export function rasterize(svg: string): RenderedImage {
  const r = new Resvg(svg, {
    font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: FAMILY },
    fitTo: { mode: "original" },
    shapeRendering: 2,
    textRendering: 2,
  });
  return r.render();
}

export function toPng(svg: string): Buffer {
  return Buffer.from(rasterize(svg).asPng());
}
