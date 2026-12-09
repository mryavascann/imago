#!/usr/bin/env node
// Prepares the drawn UI parts (plates, fills, plaque, hearts, hit effects, stickers, and whatever is added later) for
// the web app.
//
//   node prepare-ui.mjs --src "<raw folder>/cikti/ui" --out "<repo>/assets/ui" [--review "<scratch dir>"]
//
// Every individually cut transparent PNG in the source folder is copied under the same name (the highest version wins:
// `<name>.png` < `<name>-v2.png` < ...; the output is always `<name>.png`). Raw sheets (`*-sheet*.png`) are skipped.
// Each part is shrunk to at most twice its largest size on screen (SIZES below; parts not listed keep their size up
// to MAX_SIDE), alpha is cleaned, and it is written as a 256-colour palette PNG when that is visually lossless
// (error below PALETTE_MAX_ERROR), otherwise as a full-colour PNG. `ui.json` (geometry from the source `ui.json`,
// scaled to the output size, plus natural sizes) is written next to the images.
// Deterministic: same inputs and same sharp version give the same bytes. The output folder is replaced on every run.
// With --review it also writes one review image (every part on a dark and a light checkerboard) outside the repo.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";

/** Pixels with alpha below this become fully transparent with RGB zeroed. */
const ALPHA_MIN = 16;
/** Longest side of a part not listed in SIZES. */
const MAX_SIDE = 1024;
/**
 * Largest output size per part (2x its largest size on screen; the battle stage is at most ~940 CSS px wide, hearts
 * are at most ~48 px tall anywhere). First matching prefix wins. `null` keeps the natural size.
 */
const SIZES = [
  ["hp-plate-", null], // 720 / 331 wide, shown at up to ~420 / ~250 px
  ["hp-fill-", null], // 49 px tall, shown at up to ~26 px (stretched in the middle only)
  ["round-plaque", null], // 256 wide, shown at up to ~150 px
  ["heart-", { height: 96 }],
  ["fx-", { width: 288 }], // shown at up to ~140 px
  ["sticker-", { width: 400 }], // shown at up to ~200 px
];
/** Mean colour error (0-255, alpha-weighted) above which a part keeps full colour instead of a palette. */
const PALETTE_MAX_ERROR = 1.6;
/** Largest single-pixel error (alpha-weighted) tolerated for a palette. */
const PALETTE_MAX_PEAK = 64;
/**
 * Geometry the source ui.json does not give but the drawing has (in source pixels). The fills' rounded ends are
 * about 24 px of 244: only the middle stretches.
 */
const DEFAULT_GEOMETRY = [["hp-fill-", { caps: 24 }]];
/** Keys of a ui.json entry that hold pixel geometry (scaled with the image). */
const GEOMETRY_KEYS = new Set(["slot", "slots", "slice", "insets", "caps", "anchor", "pivot", "text", "textBox"]);

const { values: args } = parseArgs({ options: { src: { type: "string" }, out: { type: "string" }, review: { type: "string" } } });
if (!args.src || !args.out) {
  console.error('usage: node prepare-ui.mjs --src "<raw>/cikti/ui" --out "<repo>/assets/ui" [--review "<dir>"]');
  process.exit(2);
}
const SRC = resolve(args.src);
const OUT = resolve(args.out);

/** name -> chosen source file (highest version), raw sheets skipped. */
function chooseFiles() {
  if (!existsSync(SRC)) throw new Error(`source folder not found: ${SRC}`);
  const re = /^(.+?)(?:-v(\d+))?\.png$/;
  const best = new Map();
  const skipped = [];
  for (const f of readdirSync(SRC).sort()) {
    const m = re.exec(f);
    if (!m) continue;
    if (/-sheet(?:-v\d+)?\.png$/.test(f)) {
      skipped.push(f);
      continue;
    }
    const [, name, v] = m;
    const version = v ? Number(v) : 1;
    const prev = best.get(name);
    if (!prev || version > prev.version) best.set(name, { file: f, version, older: prev ? [...prev.older, prev.file] : [] });
    else prev.older.push(f);
  }
  return { best: new Map([...best].sort(([a], [b]) => (a < b ? -1 : 1))), skipped };
}

function sourceGeometry() {
  const file = join(SRC, "ui.json");
  if (!existsSync(file)) return {};
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const out = {};
  for (const [k, v] of Object.entries(raw)) if (k.endsWith(".png") && v && typeof v === "object") out[k.replace(/(?:-v\d+)?\.png$/, "")] = v;
  return out;
}

function targetSize(name, w, h) {
  const rule = SIZES.find(([p]) => name.startsWith(p));
  let scale = 1;
  if (rule && rule[1]) {
    if (rule[1].width) scale = Math.min(1, rule[1].width / w);
    if (rule[1].height) scale = Math.min(1, rule[1].height / h);
  } else if (!rule) scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

function cleanAlpha(data) {
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] < ALPHA_MIN) data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
}

/** Scales every number inside the geometry keys of an entry. */
function scaleGeometry(entry, sx, sy) {
  const scale = (v, axis) => {
    if (typeof v === "number") return Math.round(v * (axis === "y" ? sy : sx) * 100) / 100;
    if (Array.isArray(v)) return v.map((x, i) => scale(x, i % 2 ? "y" : "x"));
    if (v && typeof v === "object")
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scale(x, /^(y|top|bottom|height|h)$/.test(k) ? "y" : "x")]));
    return v;
  };
  const out = {};
  for (const [k, v] of Object.entries(entry)) {
    if (k === "size") continue;
    out[k] = GEOMETRY_KEYS.has(k) ? scale(v, "x") : v;
  }
  return out;
}

/** Alpha-weighted mean and peak colour error between two RGBA buffers (premultiplied comparison). */
function compare(a, b) {
  let sum = 0;
  let peak = 0;
  const n = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    let e = Math.abs(a[i + 3] - b[i + 3]);
    for (let c = 0; c < 3; c++) e = Math.max(e, Math.abs((a[i + c] * a[i + 3]) / 255 - (b[i + c] * b[i + 3]) / 255));
    sum += e;
    if (e > peak) peak = e;
  }
  return { mean: sum / n, peak };
}

async function main() {
  const { best, skipped } = chooseFiles();
  const geo = sourceGeometry();
  console.log(`source: ${SRC}\noutput: ${OUT}\nskipped raw sheets: ${skipped.join(", ") || "none"}\n`);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const parts = {};
  const review = [];
  let total = 0;
  for (const [name, { file, older }] of best) {
    const meta = await sharp(join(SRC, file)).metadata();
    const size = targetSize(name, meta.width, meta.height);
    const raw = await sharp(join(SRC, file)).ensureAlpha().resize(size.width, size.height, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
    cleanAlpha(raw);
    const img = () => sharp(raw, { raw: { width: size.width, height: size.height, channels: 4 } });
    const palette = await img().png({ palette: true, quality: 100, effort: 10, dither: 1, compressionLevel: 9 }).toBuffer();
    const back = await sharp(palette).ensureAlpha().raw().toBuffer();
    const err = compare(raw, back);
    const usePalette = err.mean <= PALETTE_MAX_ERROR && err.peak <= PALETTE_MAX_PEAK;
    const png = usePalette ? palette : await img().png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 }).toBuffer();
    writeFileSync(join(OUT, `${name}.png`), png);
    total += png.length;
    const sx = size.width / meta.width;
    const sy = size.height / meta.height;
    const extra = { ...(DEFAULT_GEOMETRY.find(([p]) => name.startsWith(p))?.[1] ?? {}), ...(geo[name] ?? {}) };
    parts[name] = { file: `ui/${name}.png`, width: size.width, height: size.height, source: { file, width: meta.width, height: meta.height }, ...scaleGeometry(extra, sx, sy) };
    review.push({ name, png, ...size });
    console.log(
      `${name.padEnd(18)} ${file.padEnd(22)} ${meta.width}x${meta.height} -> ${size.width}x${size.height}  ${usePalette ? "palette" : "rgba   "}  ${(png.length / 1024).toFixed(0).padStart(4)} KB  err ${err.mean.toFixed(2)}/${Math.round(err.peak)}${older.length ? `  [not used: ${older.join(", ")}]` : ""}`,
    );
  }
  const manifest = {
    version: 1,
    generatedBy: "tools/art/prepare-ui.mjs",
    note: "Sizes and geometry in this file's own pixels (the images as written here). slot = recessed bar area incl. its dark outline (inset a fill ~3 px). caps = rounded end width of a 3-slice fill: only the middle stretches.",
    parts,
  };
  writeFileSync(join(OUT, "ui.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`\n${best.size} parts, ${(total / 1024).toFixed(0)} KB (+ ui.json)`);

  if (args.review) {
    const dir = resolve(args.review);
    mkdirSync(dir, { recursive: true });
    const W = 1600;
    let x = 0;
    let y = 0;
    let rowH = 0;
    const comps = [];
    for (const r of review) {
      const s = Math.min(1, 380 / r.width);
      const w = Math.round(r.width * s);
      const h = Math.round(r.height * s);
      if (x + w > W) {
        x = 0;
        y += rowH + 12;
        rowH = 0;
      }
      // the written file itself (after palette reduction), at review size
      const small = s === 1 ? r.png : await sharp(r.png).resize(w, h, { kernel: "nearest" }).png().toBuffer();
      comps.push({ input: small, left: x, top: y });
      x += w + 12;
      rowH = Math.max(rowH, h);
    }
    const H = y + rowH;
    for (const [bg, f] of [["#3a2a20", "dark"], ["#e9e4da", "light"]])
      await sharp({ create: { width: W, height: H, channels: 4, background: bg } }).composite(comps).png().toFile(join(dir, `ui-${f}.png`));
  }
}

main().catch((e) => {
  console.error(`\nprepare-ui failed: ${e.message}`);
  process.exit(1);
});
