// Packs aiwrap the way npm publishes it, installs the tarball into a fresh project, and runs the
// installed bin on sample data. Run after `pnpm build`: `pnpm run check-package`.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
// SHA-256 of the approved Twemoji PNGs (jdecked/twemoji b6b55fe, rasterized at 160x160). Changing an emoji means
// updating its hash here on purpose.
const EMOJI_SHA256 = {
  brain: "e6f9b8950b424884184f88da330833acf111886c5dee360eec1749a48306ae74",
  calendar: "505d89aa5931dc40319377a6c1ceafe992eed3923071ca3b4e74d4e44c7de9af",
  fire: "cb170f1c75c29dec1881b5a87b424632bed62cb712143a56557fe3dc4810f0ff",
  handshake: "7b393896eb26d9873a8dc5b38087e577092a97ba9382b5de3a0e8622dd98130f",
  memo: "fc44c64f161e8cbdedf3413f8fa02bfe83f71d2fb95030390063584aec4bbe5d",
  moon: "08b7be7690f96b468ace4b56bc25823072c1fc7dc7cf10891a7319c6d89f05d8",
  person: "9924258cea95555be0c51ed8417c4586485bc978a1a9a23ae1e68e03c36ec36e",
  pray: "af3231151f4bba903d8430fb08f20dc6d5ed899c9c1cc8473d6c42eb310b6a86",
  rage: "12fb162d665e8c227ab9e62510e291a3d1bb9c2d38bf147e3292ebf089efd62c",
  robot: "990545f1a8a7d28de29c5ba43212077e279cc9802d40f9b5d436a9aa917423e1",
  skull: "42b65e06757670bda044ccf2b2e0198bfdba1a5f5a5f7941f0a232a9424447eb",
  sparkles: "4e5d7aa1fe04e67128799a65eedd22a1e24228d997c9f49c686852a8604ba7b6",
  speech: "cba063187f889cbb4c6c167c6b86d769dca34039bd44ebdb178f31651002cf4a",
  sun: "7fc6cdcf957d2ff261c590cf3c78779136339b5015a5be7f734e82b7da888895",
  zap: "e096afd296cb3b5574ecafb6e7a1f2a90372265e8490d38205b82e717e0bcb41",
};
const EMOJI = Object.keys(EMOJI_SHA256);
const EMOJI_FILES = [...EMOJI.map((name) => `assets/emoji/${name}.png`), "assets/emoji/LICENSE-Twemoji.txt"].sort();
const REQUIRED = [
  "PROMPT.md",
  "dist/cli.js",
  "assets/fonts/OFL-Inter.txt",
  "assets/emoji/LICENSE-Twemoji.txt",
  ...EMOJI.map((name) => `assets/emoji/${name}.png`),
];
// `demo` turns on the roast, so it writes all 13 story cards.
const STORY = [
  "01-cover", "02-receipts", "03-punched", "04-prompts", "05-peak-hour", "06-tools", "07-models",
  "08-code", "09-vibes", "10-projects", "11-class", "12-roast", "13-spec-sheet",
].map((name) => `${name}.png`);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width and height from a structurally complete PNG (IHDR first, CRCs match, IEND last), or an error message. */
function pngSize(png) {
  if (png.length < 8 || !png.subarray(0, 8).equals(PNG_MAGIC)) return "bad signature";
  let pos = 8;
  let size;
  while (pos + 12 <= png.length) {
    const len = png.readUInt32BE(pos);
    if (len > 0x7fffffff || pos + 12 + len > png.length) return `chunk at ${pos} runs past the file`;
    const type = png.toString("latin1", pos + 4, pos + 8);
    if (crc32(png.subarray(pos + 4, pos + 8 + len)) !== png.readUInt32BE(pos + 8 + len)) return `${type} CRC mismatch`;
    if (size === undefined) {
      if (type !== "IHDR" || len !== 13) return "IHDR is not the first chunk";
      size = { width: png.readUInt32BE(pos + 8), height: png.readUInt32BE(pos + 12) };
    }
    pos += 12 + len;
    if (type === "IEND") return pos === png.length ? size : "data after IEND";
  }
  return "no IEND";
}

const temporary = await mkdtemp(path.join(process.env.TMPDIR || tmpdir(), "aiwrap-package-"));
const run = (command, args, cwd, env = {}) =>
  execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false", ...env },
  });

try {
  const [pack] = JSON.parse(run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", temporary], root));
  if (!pack?.filename) throw new Error("npm pack returned no tarball");
  const packed = new Set(pack.files.map((file) => file.path));
  const missing = REQUIRED.filter((file) => !packed.has(file));
  if (missing.length > 0) throw new Error(`tarball is missing: ${missing.join(", ")}`);
  const stray = [...packed].filter((file) => file.startsWith("src/") || file.endsWith(".test.js") || file.startsWith("docs/"));
  if (stray.length > 0) throw new Error(`tarball ships files it shouldn't: ${stray.join(", ")}`);
  const emojiFiles = [...packed].filter((file) => file.startsWith("assets/emoji/")).sort();
  if (emojiFiles.join() !== EMOJI_FILES.join()) {
    const extra = emojiFiles.filter((file) => !EMOJI_FILES.includes(file));
    throw new Error(`assets/emoji must hold exactly ${EMOJI_FILES.join(", ")}; extra: ${extra.join(", ") || "none"}`);
  }
  const fluentNames = [...packed].filter((file) => /fluent/i.test(file));
  if (fluentNames.length > 0) throw new Error(`tarball has Fluent file names: ${fluentNames.join(", ")}`);

  // Check what npm actually packed, not the working tree.
  const unpacked = path.join(temporary, "unpacked");
  await mkdir(unpacked);
  run("tar", ["-xzf", path.join(temporary, pack.filename), "-C", unpacked], root);
  const packedFile = (file) => readFile(path.join(unpacked, "package", file));
  const expectedName = "aiwrap";
  const packedManifest = JSON.parse(await packedFile("package.json"));
  if (packedManifest.name !== expectedName) throw new Error(`package name is ${packedManifest.name}, not ${expectedName}`);
  if (packedManifest.bin?.[expectedName] !== "dist/cli.js") throw new Error(`bin ${expectedName} must point at dist/cli.js`);
  for (const name of EMOJI) {
    const png = await packedFile(`assets/emoji/${name}.png`);
    const size = pngSize(png);
    if (typeof size === "string") throw new Error(`assets/emoji/${name}.png is not a valid PNG: ${size}`);
    if (size.width !== 160 || size.height !== 160) throw new Error(`assets/emoji/${name}.png is ${size.width}x${size.height}, not 160x160`);
    const sha = createHash("sha256").update(png).digest("hex");
    if (sha !== EMOJI_SHA256[name]) throw new Error(`assets/emoji/${name}.png is not the approved Twemoji (sha256 ${sha})`);
  }
  // Every packed file's raw bytes, binaries included, so metadata inside a PNG or font counts too.
  for (const file of packed) {
    const bytes = await packedFile(file);
    if (/fluent/i.test(bytes.toString("latin1")) || /fluent/i.test(bytes.toString("utf8"))) throw new Error(`${file} mentions Fluent`);
  }

  const consumer = path.join(temporary, "consumer");
  await mkdir(consumer);
  await writeFile(path.join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run("npm", ["install", "--no-audit", "--no-fund", path.join(temporary, pack.filename)], consumer);

  const out = path.join(temporary, "demo-out");
  const bin = path.join(consumer, "node_modules", ".bin", "aiwrap");
  // Force the bundled Twemoji so the check is the same on every OS.
  run(bin, ["demo", "--no-video", "--out", out], consumer, { AIWRAP_EMOJI_FONT: "none" });

  const html = await readFile(path.join(out, "index.html"), "utf8");
  if (!html.includes("<html")) throw new Error("index.html is not an HTML page");
  const story = (await readdir(out)).filter((f) => /^(0[1-9]|[1-9]\d)-.+\.png$/.test(f)).sort();
  if (story.join() !== STORY.join()) throw new Error(`expected story cards ${STORY.join(", ")}; got ${story.join(", ")}`);
  for (const file of story) {
    const png = await readFile(path.join(out, file));
    const size = pngSize(png);
    if (png.length < 1000 || typeof size === "string") throw new Error(`${file} is not a valid PNG: ${size}`);
    if (size.width !== 1080 || size.height !== 1920) throw new Error(`${file} is not 1080x1920`);
  }
  const kb = Math.round(pack.size / 1024);
  console.log(`${manifest.name}@${manifest.version}: packed ${pack.files.length} files (${kb} kB); installed bin rendered index.html and ${story.length} story cards (${story[0]} to ${story.at(-1)}).`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
