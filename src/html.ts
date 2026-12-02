import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Wrapped } from "./stats.js";
import { PALETTE } from "./cards/cards.js";
import { FACES, FONT_DIR } from "./cards/fonts.js";
import { shareText } from "./share.js";
import { VIDEO_BEATS } from "./video.js";

/** A rendered card. `svg` is the same drawing as `png`; when present the viewer animates it live. */
export interface Slide { file: string; title: string; png: Buffer; svg?: string }

/**
 * How long each chapter stays up in autoplay, long enough to read every mark. The cover and the class are one
 * statement each; the busy cards and the punchlines get the longest.
 */
const DWELL: Record<string, number> = { cover: 4800, class: 4800, punched: 6600, vibes: 6600, roast: 6600, "spec-sheet": 6600 };
const DEFAULT_DWELL = 5800;

const slugOf = (file: string): string => file.replace(/^\d\d-/, "").replace(/\.png$/, "");


const SCRIPT = `
(() => {
const data = JSON.parse(document.getElementById("aw-data").textContent);
const $ = (id) => document.getElementById(id);
const slides = [...document.querySelectorAll(".slide")];
const files = data.files.filter((f) => !f.square);
const squares = data.files.filter((f) => f.square);
const stage = $("stage"), deck = $("deck"), bars = $("bars"), grid = $("grid"), list = $("thumbs"), xlist = $("xthumbs"), savex = $("savex");
const toggle = $("toggle"), save = $("save"), share = $("share"), copy = $("copy"), video = $("video"), play = $("play");
const count = $("count"), label = $("label"), closeBtn = $("close");
const behind = [document.querySelector("main"), document.querySelector("header"), document.querySelector(".dock")];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const narrow = matchMedia("(max-width: 560px)");
const controls = [...document.querySelectorAll(".dock .btn")];
if (slides.length === 0) {
  controls.forEach((b) => { if (b.tagName === "A") b.removeAttribute("href"); else b.disabled = true; b.setAttribute("aria-disabled", "true"); });
  document.body.classList.add("empty");
  return;
}

// ---------- counters: numbers roll up from zero on the chapter clock ----------
function parse(s) {
  const m = /^([^0-9]*)([0-9][0-9,]*(?:\\.[0-9]+)?)(.*)$/.exec(s);
  if (!m) return null;
  return { pre: m[1], post: m[3], value: parseFloat(m[2].replace(/,/g, "")), dec: (m[2].split(".")[1] || "").length, commas: m[2].includes(",") };
}
function format(p, v) {
  const n = p.commas ? v.toLocaleString("en-US", { minimumFractionDigits: p.dec, maximumFractionDigits: p.dec }) : v.toFixed(p.dec);
  return p.pre + n + p.post;
}
const COUNT_MS = 1200;
// Entrances stagger a little wider than the card's own delays, so each mark has a beat to land.
const CALM = 1.15;
const counters = slides.map((s) => [...s.querySelectorAll("[data-count]")].map((el) => ({ el, final: el.textContent, p: parse(el.textContent), d: Number(el.dataset.d || 0) * CALM })));
slides.forEach((s) => s.querySelectorAll("[data-d]").forEach((el) => { el.style.animationDelay = Math.round(Number(el.dataset.d) * CALM) + "ms"; }));
function paintCounters(i, t) {
  for (const c of counters[i]) {
    if (!c.p || still.matches) { c.el.textContent = c.final; continue; }
    const k = Math.max(0, Math.min(1, (t - c.d) / COUNT_MS));
    const e = 1 - Math.pow(1 - k, 4);
    c.el.textContent = k >= 1 ? c.final : format(c.p, Math.round(c.p.value * e * Math.pow(10, c.p.dec)) / Math.pow(10, c.p.dec));
  }
}

// ---------- progress bars ----------
const fills = slides.map(() => {
  const seg = document.createElement("i");
  const b = document.createElement("b");
  seg.appendChild(b);
  bars.appendChild(seg);
  return b;
});

// ---------- grid ----------
const thumbs = files.map((f, k) => {
  const b = document.createElement("button");
  b.className = "thumb";
  b.type = "button";
  b.setAttribute("aria-label", "Open card " + (k + 1) + ": " + f.title);
  const frame = document.createElement("span");
  frame.className = "frame";
  const t = document.createElement("img");
  t.src = f.src;
  t.alt = "";
  t.loading = "lazy";
  frame.appendChild(t);
  const cap = document.createElement("span");
  cap.className = "cap";
  cap.textContent = f.title;
  b.append(frame, cap);
  b.onclick = () => { show(k, true); openGrid(false); };
  list.appendChild(b);
  return b;
});
// The squares for X sit outside the story: each tile is the image itself, a link that saves the PNG.
const xsaves = squares.map((f) => {
  const a = document.createElement("a");
  a.className = "thumb square";
  a.href = f.src;
  a.download = f.file;
  a.setAttribute("aria-label", "Save " + f.title + " as PNG");
  const frame = document.createElement("span");
  frame.className = "frame";
  const t = document.createElement("img");
  t.src = f.src;
  t.alt = "";
  t.loading = "lazy";
  frame.appendChild(t);
  const cap = document.createElement("span");
  cap.className = "cap";
  cap.textContent = f.title;
  const act = document.createElement("span");
  act.className = "act";
  act.textContent = "save png";
  a.append(frame, cap, act);
  xlist.appendChild(a);
  return a;
});
$("xsection").hidden = squares.length === 0;
const totalSquare = squares.find((f) => f.file.includes("total-square")) || squares[0];
if (totalSquare) { savex.href = totalSquare.src; savex.download = totalSquare.file; }

// ---------- the chapter clock ----------
// anim: ms since the chapter appeared; freezes only while held. prog: autoplay progress; also stops when paused.
let at = 0, anim = 0, prog = 0, playing = true, held = false, last = 0;
const dwell = (i) => Number(slides[i].dataset.dur) || 5800;
const isOpen = () => grid.classList.contains("open");
function syncPlay() {
  play.setAttribute("aria-label", playing ? "Pause" : "Play");
  play.setAttribute("aria-pressed", playing ? "false" : "true");
  play.classList.toggle("paused", !playing);
}
function show(i, instant, animate) {
  const next = Math.max(0, Math.min(slides.length - 1, i));
  const reveal = animate !== undefined ? animate : !instant;
  deck.classList.toggle("instant", !!instant);
  at = next;
  anim = reveal ? 0 : 1e9;
  prog = 0;
  slides.forEach((s, k) => {
    s.classList.toggle("on", k === at);
    s.classList.toggle("before", k < at);
    s.classList.toggle("after", k > at);
    s.setAttribute("aria-hidden", k === at ? "false" : "true");
    if (k !== at) s.classList.remove("run");
  });
  const s = slides[at];
  s.classList.remove("run");
  if (reveal) {
    void s.getBoundingClientRect();
    s.classList.add("run");
  }
  paintCounters(at, anim);
  fills.forEach((b, k) => { b.style.transform = "scaleX(" + (k < at ? 1 : 0) + ")"; });
  thumbs.forEach((t, k) => t.classList.toggle("on", k === at));
  const f = files[at];
  save.href = f.src;
  save.download = f.file;
  count.textContent = (at + 1) + " / " + slides.length;
  label.textContent = f.title;
  $("prev").disabled = at === 0;
  $("next").disabled = at === slides.length - 1;
  // The last card offers the square for X right in the dock.
  savex.hidden = !totalSquare || at !== slides.length - 1;
}
function frame(now) {
  const dt = last ? Math.min(100, now - last) : 0;
  last = now;
  if (!held) anim += dt;
  if (playing && !held && !isOpen() && !document.hidden) prog += dt;
  paintCounters(at, anim);
  fills[at].style.transform = "scaleX(" + Math.min(1, prog / dwell(at)).toFixed(4) + ")";
  if (prog >= dwell(at)) {
    if (at < slides.length - 1) show(at + 1, false);
    else { playing = false; prog = dwell(at); syncPlay(); }
  }
  requestAnimationFrame(frame);
}
function setPlaying(p) {
  playing = p;
  if (playing && at === slides.length - 1 && prog >= dwell(at)) show(0, true);
  syncPlay();
}

// ---------- taps, holds, swipes ----------
let holdTimer = 0, swallow = false;
function hold(on) {
  held = on;
  stage.classList.toggle("held", on);
}
stage.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => hold(true), 220);
});
const release = () => {
  clearTimeout(holdTimer);
  if (held) { hold(false); swallow = true; setTimeout(() => { swallow = false; }, 0); }
};
["pointerup", "pointercancel", "pointerleave"].forEach((t) => stage.addEventListener(t, release));
stage.addEventListener("contextmenu", (e) => e.preventDefault());
const tap = (d) => (e) => { if (swallow) { swallow = false; return; } show(at + d, e.detail === 0); };
$("tap-prev").onclick = tap(-1);
$("tap-next").onclick = tap(1);
$("prev").onclick = (e) => show(at - 1, e.detail === 0);
$("next").onclick = (e) => show(at + 1, e.detail === 0);
play.onclick = () => setPlaying(!playing);
let sx = 0, sy = 0, tracking = false;
stage.addEventListener("touchstart", (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; tracking = true; }, { passive: true });
stage.addEventListener("touchend", (e) => {
  if (!tracking) return;
  tracking = false;
  const t = e.changedTouches[0];
  const dx = t.clientX - sx, dy = t.clientY - sy;
  if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.2) { e.preventDefault(); swallow = false; show(at + (dx < 0 ? 1 : -1)); }
});

// ---------- grid open/close with a focus trap ----------
function openGrid(open) {
  grid.classList.toggle("open", open);
  grid.setAttribute("aria-hidden", open ? "false" : "true");
  grid.inert = !open;
  document.body.classList.toggle("grid-open", open);
  behind.forEach((el) => { el.inert = open; });
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) { thumbs[at].focus({ preventScroll: true }); thumbs[at].scrollIntoView({ block: "nearest" }); }
  else toggle.focus({ preventScroll: true });
}
toggle.onclick = () => openGrid(!isOpen());
closeBtn.onclick = () => openGrid(false);
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "g" || e.key === "G") { openGrid(!isOpen()); return; }
  if (e.key === "Escape") { if (isOpen()) openGrid(false); return; }
  if (isOpen()) {
    if (e.key === "Tab") {
      const focusables = [closeBtn, ...thumbs, ...xsaves];
      const first = focusables[0], lastF = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || !grid.contains(document.activeElement))) { e.preventDefault(); lastF.focus(); }
      else if (!e.shiftKey && (document.activeElement === lastF || !grid.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    }
    return;
  }
  if (e.key === "p" || e.key === "P" || e.key === "k" || e.key === "K") { setPlaying(!playing); return; }
  if (e.key === "ArrowRight" || (e.key === " " && !e.target.closest("button, a"))) { e.preventDefault(); show(at + 1, true); }
  if (e.key === "ArrowLeft") { e.preventDefault(); show(at - 1, true); }
});

// ---------- copy, share ----------
let copyTimer = 0;
const copyLabel = copy.querySelector(".t").innerHTML;
const videoLabel = video.querySelector(".t").innerHTML;
copy.onclick = async () => {
  let ok = false;
  try { await navigator.clipboard.writeText(data.share); ok = true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = data.share;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
  }
  copy.querySelector(".t").textContent = ok ? "copied" : "copy failed";
  $("status").textContent = ok ? "Post copied" : "Couldn't copy the post";
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { copy.querySelector(".t").innerHTML = copyLabel; }, 1600);
};
const pngFile = (f) => {
  const bytes = Uint8Array.from(atob(f.src.split(",")[1]), (c) => c.charCodeAt(0));
  return new File([new Blob([bytes], { type: "image/png" })], f.file, { type: "image/png" });
};
const canSharePng = (() => {
  try { return !!navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], "card.png", { type: "image/png" })] }); }
  catch { return false; }
})();
if (canSharePng) {
  share.hidden = false;
  share.onclick = () => {
    const file = pngFile(files[at]);
    if (navigator.canShare({ files: [file] })) navigator.share({ files: [file], text: data.share }).catch(() => {});
  };
}

// ---------- export video: the real cards, cut to a beat, recorded in the browser ----------
const MIME = (() => {
  if (typeof MediaRecorder !== "function" || typeof HTMLCanvasElement.prototype.captureStream !== "function") return "";
  for (const t of ["video/mp4;codecs=avc1.42E01F", "video/mp4", "video/webm;codecs=vp9", "video/webm"]) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch {}
  }
  return "";
})();
if (MIME) video.hidden = false;
const slug = (f) => f.file.replace(/^\\d\\d-/, "").replace(/\\.png$/, "");
function beats() {
  const picked = data.beats.map((b) => files.find((f) => slug(f) === b)).filter(Boolean);
  return picked.length >= 4 ? picked : files.slice(0, 10);
}
let exporting = false;
video.onclick = async () => {
  if (exporting) return;
  exporting = true;
  video.disabled = true;
  const text = video.querySelector(".t");
  const say = (s) => { text.textContent = s; };
  try {
    const list = beats();
    const imgs = await Promise.all(list.map((f) => { const img = new Image(); img.src = f.src; return img.decode().then(() => img); }));
    const W = 1080, H = 1920, BEAT = 1900, END = 2800, IN = 340;
    const total = BEAT * (imgs.length - 1) + END;
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext("2d");
    const place = (img, scale, dy, alpha) => {
      const w = W * scale, h = (img.height / img.width) * w;
      g.globalAlpha = alpha;
      g.drawImage(img, (W - w) / 2, (H - h) / 2 + dy, w, h);
      g.globalAlpha = 1;
    };
    const draw = (t) => {
      const k = Math.min(imgs.length - 1, Math.floor(t / BEAT));
      const local = t - k * BEAT;
      g.fillStyle = "${PALETTE.dark.bg}";
      g.fillRect(0, 0, W, H);
      const e = k === 0 ? 1 : 1 - Math.pow(1 - Math.min(1, local / IN), 3);
      if (k > 0 && e < 1) place(imgs[k - 1], 1 - 0.04 * e, 0, 1);
      place(imgs[k], 1.04 - 0.04 * e, 90 * (1 - e), e);
    };
    draw(0);
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: MIME, videoBitsPerSecond: 10000000 });
    const chunks = [];
    rec.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data); };
    const done = new Promise((r) => { rec.onstop = r; });
    rec.start(250);
    const t0 = performance.now();
    await new Promise((resolve) => {
      const step = () => {
        const t = performance.now() - t0;
        draw(Math.min(t, total));
        const pct = Math.min(99, Math.floor((t / total) * 100));
        say(narrow.matches ? pct + "%" : "exporting " + pct + "%");
        if (t >= total) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    rec.stop();
    stream.getTracks().forEach((tr) => tr.stop());
    await done;
    const blob = new Blob(chunks, { type: MIME.split(";")[0] });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aiwrapped-" + data.year + (MIME.startsWith("video/mp4") ? ".mp4" : ".webm");
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    say("saved");
    $("status").textContent = "Video saved";
  } catch {
    say("export failed");
    $("status").textContent = "Couldn't export the video";
  }
  setTimeout(() => { text.innerHTML = videoLabel; video.disabled = false; exporting = false; }, 1800);
};

grid.inert = true;
syncPlay();
show(0, true, !still.matches);
requestAnimationFrame(frame);
})();
`;

const HASH = "sha256-" + createHash("sha256").update(SCRIPT).digest("base64");

const escHtml = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** JSON that is safe inside a script element: no `</script>`, no comment openers, no line separators. */
const scriptJson = (v: unknown): string =>
  JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const icon = (d: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** Only the faces the cards use, as data URLs, so the live cards draw with the same fonts as the PNGs. */
function fontFaces(svgs: readonly string[]): string {
  const used = new Set<string>();
  for (const svg of svgs) for (const m of svg.matchAll(/font-family="([^"]+)" font-weight="(\d+)"/g)) used.add(m[1] + "|" + m[2]);
  // The page chrome sets in Inter Medium.
  used.add("Inter|500");
  return FACES.filter((f) => used.has(f.family + "|" + f.weight))
    .map((f) => `@font-face { font-family: "${f.family}"; font-weight: ${f.weight}; font-display: block; src: url(data:font/ttf;base64,${readFileSync(join(FONT_DIR, f.file)).toString("base64")}) format("truetype"); }`)
    .join("\n");
}

/** One card's SVG, ready to sit inline: ids made unique to the slide, labelled for screen readers. */
function inline(svg: string, i: number, title: string): string {
  return svg
    .replace(/id="([a-z]\d+)"/g, `id="s${i}-$1"`)
    .replace(/url\(#([a-z]\d+)\)/g, `url(#s${i}-$1)`)
    .replace(/href="#([a-z]\d+)"/g, `href="#s${i}-$1"`)
    .replace("<svg ", () => `<svg class="card" role="img" aria-label="${escHtml(title)}" preserveAspectRatio="xMidYMid meet" `);
}

const { dark } = PALETTE;

/** `slides` are the story, in order; `squares` are the cards for X, offered in the grid and never played. */
export function viewer(w: Wrapped, slides: Slide[], squares: Slide[] = []): string {
  const asFile = (s: Slide, square: boolean) => ({ file: s.file, title: s.title, square, src: "data:image/png;base64," + s.png.toString("base64") });
  const files = [...slides.map((s) => asFile(s, false)), ...squares.map((s) => asFile(s, true))];
  const who = w.name ? w.name.toLowerCase() + "’s" : "your";
  const payload = {
    year: w.year,
    name: w.name,
    share: shareText(w),
    beats: VIDEO_BEATS,
    stats: { days: w.activeDays, prompts: w.prompts, replies: w.replies, tokens: w.tokens.total, cost: Math.round(w.cost), peakHour: w.peakHour, linesAdded: w.code.added, class: w.persona.title },
    files,
  };
  const stage = slides
    .map((s, i) => {
      const art = s.svg ? inline(s.svg, i, s.title) : `<img src="${files[i]?.src ?? ""}" alt="${escHtml(s.title)}" width="1080" height="1920">`;
      return `<figure class="slide${i === 0 ? " on" : " after"}" data-file="${escHtml(s.file)}" data-dur="${DWELL[slugOf(s.file)] ?? DEFAULT_DWELL}">${art}</figure>`;
    })
    .join("\n      ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src '${HASH}'">
<title>${escHtml(who)} ${w.year} with ai</title>
<style>
${fontFaces(slides.map((s) => s.svg ?? ""))}
:root {
  --bg: #08080A; --ink: ${dark.ink}; --ink2: ${dark.ink2}; --ink3: ${dark.ink3}; --accent: ${dark.accent};
  --panel: #141417; --edge: rgba(255, 255, 255, 0.08);
  --ease: cubic-bezier(0.22, 1, 0.36, 1);
  --chrome: 176px;
}
* { box-sizing: border-box; margin: 0; }
html, body { height: 100%; overflow: hidden; }
body {
  background: var(--bg); color: var(--ink); overflow: hidden;
  font: 500 14px/1.4 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  letter-spacing: -0.006em; -webkit-font-smoothing: antialiased; -webkit-tap-highlight-color: transparent;
}
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
header { position: fixed; top: 0; left: 0; right: 0; z-index: 3; display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: max(14px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) 0 max(20px, env(safe-area-inset-left)); height: 52px; color: var(--ink3); }
#label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#count { font-variant-numeric: tabular-nums; flex: none; }
main { position: relative; z-index: 1; height: 100%; overflow: hidden; display: grid; place-items: center; padding-top: 24px; padding-bottom: 72px; }
.deck { width: min(calc((100dvh - var(--chrome)) * 9 / 16), calc(100vw - 32px)); display: grid; gap: 12px; }
.bars { display: flex; gap: 3px; }
.bars i { flex: 1; height: 2px; border-radius: 2px; background: rgba(255, 255, 255, 0.16); overflow: hidden; }
.bars b { display: block; height: 100%; background: var(--ink); transform: scaleX(0); transform-origin: left center; }
.stage { position: relative; aspect-ratio: 9 / 16; touch-action: pan-y; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.slide { position: absolute; inset: 0; display: grid; place-items: center; opacity: 0; visibility: hidden;
  transition: opacity 0.18s var(--ease), transform 0.22s var(--ease), visibility 0s linear 0.22s; }
.slide.before { transform: translateX(-16px); }
.slide.after { transform: translateX(16px); }
.slide.on { opacity: 1; visibility: visible; transform: none; transition: opacity 0.18s var(--ease), transform 0.22s var(--ease), visibility 0s; }
.deck.instant .slide { transition: none; }
.slide svg.card, .slide img { display: block; width: 100%; height: auto; max-height: 100%; border-radius: 18px; box-shadow: 0 0 0 1px var(--edge); }
.tap { position: absolute; top: 0; bottom: 0; background: none; border: 0; cursor: pointer; z-index: 2; border-radius: 18px; }
.tap.prev { left: 0; width: 34%; } .tap.next { right: 0; width: 66%; }
.tap:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }

/* Kinetic layer. Every mark ends where the PNG has it; motion only decides how it gets there. */
.k { transform-box: fill-box; transform-origin: center; }
.k-grow-x { transform-origin: left center; }
.k-grow-y { transform-origin: center bottom; }
.run .k { animation-duration: 760ms; animation-timing-function: var(--ease); animation-fill-mode: both; }
.run .k-rise { animation-name: k-rise; }
.run .k-fade { animation-name: k-fade; animation-duration: 600ms; }
.run .k-pop { animation-name: k-pop; animation-duration: 620ms; }
.run .k-drop { animation-name: k-drop; animation-duration: 680ms; }
.run .k-grow-x { animation-name: k-grow-x; animation-duration: 900ms; }
.run .k-grow-y { animation-name: k-grow-y; animation-duration: 640ms; }
.run .k-dot { animation-name: k-dot; animation-duration: 400ms; }
.run .k-stretch { animation-name: k-stretch; animation-duration: 520ms; }
.held .k { animation-play-state: paused; }
@keyframes k-rise { from { opacity: 0; transform: translateY(56px); } }
@keyframes k-fade { from { opacity: 0; } }
@keyframes k-pop { from { opacity: 0; transform: scale(0.92); } }
@keyframes k-drop { from { opacity: 0; transform: translateY(-72px); } }
@keyframes k-grow-x { from { transform: scaleX(0); } }
@keyframes k-grow-y { from { transform: scaleY(0); } }
@keyframes k-dot { from { opacity: 0; transform: scale(0.2); } }
@keyframes k-stretch { from { opacity: 0; transform: scaleY(0); } }

.dock { position: fixed; z-index: 3; left: 50%; bottom: max(16px, env(safe-area-inset-bottom)); transform: translateX(-50%);
  display: flex; align-items: center; gap: 2px; padding: 5px; border-radius: 999px; background: var(--panel); border: 1px solid var(--edge);
  max-width: calc(100vw - 24px); transition: opacity 0.18s var(--ease), visibility 0s; }
.grid-open .dock { opacity: 0; visibility: hidden; transition: opacity 0.18s var(--ease), visibility 0s linear 0.18s; }
/* The grid has its own title; the story header would sit on top of scrolled thumbnails. */
.grid-open header { visibility: hidden; }
.sep { width: 1px; height: 20px; background: var(--edge); margin: 0 4px; flex: none; }
.btn { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; height: 44px; padding: 0 14px; border-radius: 999px;
  border: 0; background: transparent; color: var(--ink); font: inherit; text-decoration: none; cursor: pointer; white-space: nowrap; font-variant-numeric: tabular-nums;
  transition: background-color 0.16s ease-out, transform 0.14s ease-out, opacity 0.16s ease-out; }
.btn[hidden] { display: none; }
.btn.icon { padding: 0; color: var(--ink2); }
.btn svg { width: 20px; height: 20px; flex: none; }
#play span { display: flex; }
#play .on-play { display: none; }
#play.paused .on-play { display: block; }
#play.paused .on-pause { display: none; }
@media (hover: hover) and (pointer: fine) {
  .btn:hover { background: rgba(255, 255, 255, 0.07); }
  .btn.icon:hover { color: var(--ink); }
  .btn.primary:hover { background: #FFFFFF; }
}
.btn:active { transform: scale(0.97); }
.btn:disabled { opacity: 0.3; cursor: default; background: transparent; transform: none; }
.btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.btn.primary { background: var(--ink); color: #0A0A0C; }
.btn[aria-expanded="true"] { background: rgba(255, 255, 255, 0.1); }
.grid { position: fixed; inset: 0; z-index: 2; overflow-y: auto; overscroll-behavior: contain; background: var(--bg); opacity: 0; visibility: hidden;
  transition: opacity 0.18s var(--ease), visibility 0s linear 0.18s;
  padding: calc(64px + env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) calc(48px + env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left)); }
.grid.open { opacity: 1; visibility: visible; transition: opacity 0.18s var(--ease), visibility 0s; }
.grid-head { max-width: 1180px; margin: 0 auto 20px; display: flex; align-items: center; justify-content: space-between; }
.grid-head h2 { font-size: 15px; font-weight: 500; color: var(--ink2); }
.thumbs { max-width: 1180px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 20px 14px; }
.thumb { display: grid; gap: 8px; padding: 0; border: 0; background: none; color: var(--ink3); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.thumb .frame { display: grid; place-items: center; aspect-ratio: 9 / 16; border-radius: 12px; overflow: hidden; background: #0E0E11;
  box-shadow: 0 0 0 1px var(--edge); transition: transform 0.16s var(--ease), box-shadow 0.16s var(--ease); }
.thumb img { max-width: 100%; max-height: 100%; display: block; }
@media (hover: hover) and (pointer: fine) {
  .thumb:hover .frame { transform: translateY(-2px); box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.2); }
}
.thumb:active .frame { transform: scale(0.98); }
.thumb.on .frame { box-shadow: 0 0 0 2px var(--accent); }
.thumb.on .cap { color: var(--ink); }
.thumb:focus-visible { outline: none; }
.thumb:focus-visible .frame { outline: 2px solid rgba(255, 255, 255, 0.6); outline-offset: 4px; }
.cap { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.grid-sub { max-width: 1180px; margin: 36px auto 16px; font-size: 15px; font-weight: 500; color: var(--ink2); }
.grid-sub[hidden], .xsection[hidden] { display: none; }
.xthumbs { max-width: 1180px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 280px)); gap: 20px 14px; }
.thumb.square { text-decoration: none; }
.thumb.square .frame { aspect-ratio: 1 / 1; }
.thumb .act { color: var(--ink); font-size: 13px; }
@media (hover: hover) and (pointer: fine) {
  .thumb.square:hover .act { color: var(--accent); }
}
.empty-note { display: none; color: var(--ink3); }
.empty .empty-note { display: block; position: absolute; inset: 0; display: grid; place-items: center; }
@media (max-width: 560px) {
  :root { --chrome: 168px; }
  .btn { padding: 0 11px; }
  .btn.icon { padding: 0; }
  .lg, #prev, #next, .sep { display: none; }
  .thumbs, .xthumbs { grid-template-columns: repeat(2, 1fr); gap: 16px 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .run .k { animation: none; }
  .slide, .slide.on, .grid, .grid.open, .btn, .thumb .frame, .dock, .grid-open .dock { transition: none; }
  .slide.before, .slide.after { transform: none; }
}
</style>
</head>
<body>
<header>
  <span id="label"></span>
  <span id="count"></span>
</header>
<p class="sr" id="status" aria-live="polite"></p>
<main>
  <div class="deck" id="deck">
    <div class="bars" id="bars" aria-hidden="true"></div>
    <div class="stage" id="stage">
      ${stage}
      <p class="empty-note">no cards yet</p>
      <button class="tap prev" id="tap-prev" type="button" aria-label="Previous card"></button>
      <button class="tap next" id="tap-next" type="button" aria-label="Next card"></button>
    </div>
  </div>
</main>
<section class="grid" id="grid" aria-label="All cards" aria-hidden="true">
  <div class="grid-head"><h2>all cards</h2><button class="btn icon" id="close" type="button" aria-label="Close all cards">${icon("M6 6l12 12M18 6L6 18")}</button></div>
  <div class="thumbs" id="thumbs"></div>
  <div class="xsection" id="xsection">
    <h3 class="grid-sub">share for x</h3>
    <div class="xthumbs" id="xthumbs"></div>
  </div>
</section>
<nav class="dock" aria-label="Card controls">
  <button class="btn icon" id="prev" type="button" aria-label="Previous card">${icon("M15 18l-6-6 6-6")}</button>
  <button class="btn icon" id="play" type="button" aria-label="Pause" aria-pressed="false"><span class="on-pause">${icon("M9 6v12M15 6v12")}</span><span class="on-play">${icon("M8 5.5v13l10-6.5z")}</span></button>
  <button class="btn icon" id="next" type="button" aria-label="Next card">${icon("M9 6l6 6-6 6")}</button>
  <span class="sep" aria-hidden="true"></span>
  <button class="btn" id="toggle" type="button" aria-expanded="false" aria-controls="grid"><span class="lg">all&nbsp;</span>cards</button>
  <a class="btn primary" id="save" download>save<span class="lg">&nbsp;png</span></a>
  <a class="btn" id="savex" download hidden><span class="lg">save&nbsp;</span>for&nbsp;x</a>
  <button class="btn" id="copy" type="button"><span class="t">copy<span class="lg">&nbsp;post</span></span></button>
  <button class="btn" id="video" type="button" hidden><span class="t"><span class="lg">export&nbsp;</span>video</span></button>
  <button class="btn" id="share" type="button" hidden>share</button>
</nav>
<script type="application/json" id="aw-data">${scriptJson(payload)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
