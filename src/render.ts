import { Resvg } from "@resvg/resvg-js";
import { fontFiles } from "./cards/fonts.js";

export function toPng(svg: string): Buffer {
  const r = new Resvg(svg, {
    font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: "JetBrains Mono" },
    fitTo: { mode: "original" },
    shapeRendering: 2,
    textRendering: 2,
  });
  return Buffer.from(r.render().asPng());
}
