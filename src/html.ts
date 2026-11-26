import { createHash } from "node:crypto";
import type { Wrapped } from "./stats.js";
import { PALETTE } from "./cards/cards.js";

export interface Slide { file: string; title: string; png: Buffer }

const SCRIPT = `
const imgs = [...document.querySelectorAll(".stage img")];
const bars = document.getElementById("bars");
const save = document.getElementById("save");
const share = document.getElementById("share");
const count = document.getElementById("count");
imgs.forEach(() => bars.appendChild(document.createElement("i")));
let at = 0;
function show(i) {
  at = Math.max(0, Math.min(imgs.length - 1, i));
  imgs.forEach((im, k) => im.classList.toggle("on", k === at));
  [...bars.children].forEach((b, k) => { b.className = k < at ? "done" : k === at ? "now" : ""; });
  save.href = imgs[at].src;
  save.download = imgs[at].dataset.file;
  count.textContent = "sheet " + String(at + 1).padStart(2, "0") + " / " + String(imgs.length).padStart(2, "0");
}
document.querySelector(".prev").onclick = () => show(at - 1);
document.querySelector(".next").onclick = () => show(at + 1);
addEventListener("keydown", (e) => { if (e.key === "ArrowRight" || e.key === " ") show(at + 1); if (e.key === "ArrowLeft") show(at - 1); });
if (navigator.canShare) {
  share.hidden = false;
  share.onclick = async () => {
    const bytes = Uint8Array.from(atob(imgs[at].src.split(",")[1]), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: "image/png" });
    const file = new File([blob], imgs[at].dataset.file, { type: "image/png" });
    if (navigator.canShare({ files: [file] })) navigator.share({ files: [file] }).catch(() => {});
  };
}
show(0);
`;

const HASH = "sha256-" + createHash("sha256").update(SCRIPT).digest("base64");

const escHtml = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function viewer(w: Wrapped, slides: Slide[]): string {
  const data = slides.map((s) => ({ file: s.file, title: s.title, src: "data:image/png;base64," + s.png.toString("base64") }));
  const who = w.name ? w.name.toLowerCase() + "'s" : "your";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src '${HASH}'">
<title>${escHtml(who)} ${w.year} with ai</title>
<style>
:root { --paper: ${PALETTE.paper}; --ink: ${PALETTE.ink}; --signal: ${PALETTE.signal}; }
* { box-sizing: border-box; margin: 0; }
html, body { height: 100%; background: var(--ink); color: var(--paper); font: 500 14px/1.4 ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace; }
body { display: grid; place-items: center; overflow: hidden; }
.stage { position: relative; height: min(100dvh - 120px, (100vw - 32px) * 16 / 9); aspect-ratio: 9 / 16; }
.stage img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; opacity: 0; transform: scale(.985); transition: opacity .28s cubic-bezier(.2,.7,.2,1), transform .28s cubic-bezier(.2,.7,.2,1); border-radius: 6px; user-select: none; -webkit-user-drag: none; }
.stage img.on { opacity: 1; transform: none; }
.bars { position: absolute; top: -22px; left: 0; right: 0; display: flex; gap: 4px; }
.bars i { flex: 1; height: 3px; background: color-mix(in srgb, var(--paper) 22%, transparent); }
.bars i.done { background: var(--paper); }
.bars i.now { background: var(--signal); }
.zone { position: absolute; top: 0; bottom: 0; width: 50%; cursor: pointer; background: none; border: 0; }
.zone.prev { left: 0; } .zone.next { right: 0; }
.zone:focus-visible { outline: 2px solid var(--signal); outline-offset: 4px; }
nav { position: fixed; bottom: max(16px, env(safe-area-inset-bottom)); left: 0; right: 0; display: flex; justify-content: center; gap: 8px; }
nav button, nav a { font: inherit; text-transform: uppercase; letter-spacing: .08em; color: var(--ink); background: var(--paper); border: 0; padding: 12px 16px; min-height: 44px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; }
nav .primary { background: var(--signal); }
nav button:active, nav a:active { transform: translateY(1px); }
.count { position: fixed; top: 14px; left: 16px; letter-spacing: .08em; text-transform: uppercase; opacity: .7; }
@media (prefers-reduced-motion: reduce) { .stage img { transition: none; } }
</style>
</head>
<body>
<p class="count" id="count"></p>
<main class="stage" aria-live="polite">
  <div class="bars" id="bars"></div>
  ${data.map((d, i) => `<img src="${d.src}" alt="${escHtml(d.title)}" data-file="${escHtml(d.file)}"${i === 0 ? ' class="on"' : ""}>`).join("\n  ")}
  <button class="zone prev" aria-label="Previous sheet"></button>
  <button class="zone next" aria-label="Next sheet"></button>
</main>
<nav>
  <a id="save" class="primary" download>save sheet</a>
  <button id="share" hidden>share</button>
</nav>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
