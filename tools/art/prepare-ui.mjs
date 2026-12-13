#!/usr/bin/env node
// Prepares the drawn UI parts (plates, fills, plaque, hearts, hit effects, stickers, and whatever is added later) for
// the web app.
//
//   node prepare-ui.mjs --src "<raw art folder>/ui" --out "<repo>/assets/ui" [--review "<scratch dir>"]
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
  // battle-feel effects: drawn at (or under) their size on the widest stage, so the natural size is kept
  ["fx-bolt-", null], // 192x96, a shot shown at up to ~240 px wide
  ["fx-dash-", null], // 256x128, shown at up to ~300 px wide
  ["fx-quake-", null], // 256x128, shown at up to ~250 px wide
  ["fx-crit-ring-", null], // 384x384, shown at up to ~380 px
  ["fx-effective-", null], // 288x288, shown at up to ~300 px
  // the evolution scene: centred on one point and scaled by the creature's height, so the natural size is kept
  ["fx-evolve-", null], // rays 768x768, ribbons 384x512, flash / burst / cracks 512x512
  ["fx-", { width: 288 }], // shown at up to ~140 px
  ["sticker-first", { width: 480 }], // 1.2x the rival's width: up to ~240 px
  ["sticker-rival-first", { width: 540 }], // the same strip for the rival's first strike (720x89)
  ["sticker-final", null], // 300 wide, shown in the plaque at up to ~130 px
  ["sticker-", { width: 400 }], // shown at up to ~200 px
  ["icon-log-", { width: 64 }], // battle log row icons, shown at ~28 px
  ["icon-", { width: 96 }], // shown at up to ~48 px (stat rows, nav buttons, element picker)
  ["step-dot-", { width: 80 }], // transaction step dots, shown at up to ~36 px
  ["mark-", null], // verified / pending marks of the verification rows (96), shown at ~28 px
  ["steps-strip", null], // 900x101, five sockets
  ["log-row", null], // 900x102, icon socket left, the rest stretches
  ["table-", null], // table-header 900x95, table-row 900x79, stretched
  ["toggle-", null], // 160x87, shown at ~56 px tall
  ["highlight-ring", null], // 9-slice, corners ~90 px
  ["badge-wrong-network", null],
  ["ground-shadow", null], // 512 wide, under a creature of up to ~300 px
  ["egg-", null], // 384, shown at up to ~200 px
  ["card-frame-", null], // 506-547 x 720, shown at up to ~340 px wide
  ["panel-frame", null], // 9-slice, corners ~64 px drawn at ~32 px
  ["header-band", null], // 1200 wide, stretched in the middle across the header
  ["lesson-card", null], // 900 wide, stretched in the middle
  ["button", null], // 480 wide, stretched in the middle (button, button-pressed, button-disabled)
  ["slider-", null],
  ["socket-rail", null],
  ["point-token", null], // 64, shown at ~28 px
  ["token-socket", null],
  ["stamp-", null], // 400 wide, shown at up to ~180 px
  ["seal-verified", null],
  ["badge-pending", null],
  ["band-admin", null],
  ["tag-", null], // tag-pill (stretched), tag-encrypted, tag-training-rival: 300-320 wide, shown at up to ~150 px
  ["tooltip", null],
  ["nameplate", null], // 560 / 400 wide, shown at up to ~280 / ~220 px
  // third round: the village
  ["building-", null], // 696 wide (28 px padding each side), shown at up to ~480 px on a 1920 px scene
  ["sign-small", null], // 360x126, stretched in the middle
  // fourth round: lettered village signs (360x166 with their ropes, shown at up to ~180 px), the ribbon, the dot
  ["sign-", null],
  ["ribbon-", null],
  ["dot-", null],
  ["badge-", null], // badge-training / badge-first-game ~300 wide, shown at up to ~120 px
  // fifth round: the parchment sheet in-between information flies in on (shown at up to ~890 / ~480 px wide), its seal
  // the game's name as a drawing: the full wordmark (entry screen, up to ~500 px wide) and the plain one (header band, ~130 px)
  ["logo-imago-small", { width: 360 }],
  ["logo-imago", { width: 1024 }],
  ["parchment-seal", { width: 160 }],
  ["parchment-portrait", { width: 900 }],
  ["parchment", { width: 1440 }],
];
/** Mean colour error (0-255, alpha-weighted) above which a part keeps full colour instead of a palette. */
const PALETTE_MAX_ERROR = 1.6;
/** Largest single-pixel error (alpha-weighted) tolerated for a palette. */
const PALETTE_MAX_PEAK = 64;
/** Parts written as WebP with alpha (painted, gradient-rich, large) and their quality. */
const WEBP_PARTS = ["building-", "parchment", "logo-"];
const WEBP_QUALITY = 88;
/**
 * Geometry the source ui.json does not give but the drawing has (in source pixels). The fills' rounded ends are
 * about 24 px of 244: only the middle stretches.
 */
const DEFAULT_GEOMETRY = [
  // the parchment's clean writing box [left, top, right, bottom] as fractions of the sheet (the artist's parchment.json):
  // no outline, tear, curl or speckle inside; not scaled (fractions)
  ["parchment-seal", {}],
  ["parchment-portrait", { safe: [0.108, 0.069, 0.866, 0.912] }],
  ["parchment", { safe: [0.085, 0.083, 0.881, 0.871] }],
  // battle-feel effects (measured on the alpha): the point the stage places. A shot flies to the RIGHT, its anchor is the
  // front tip of the ball; speed lines hang behind a runner's foot (bottom right); the crack wave stands on its ground line.
  ["fx-bolt-fire-", { anchor: [176, 48] }],
  ["fx-bolt-grass-", { anchor: [165, 48] }],
  ["fx-bolt-water-", { anchor: [182, 48] }],
  ["fx-dash-", { anchor: [255, 127] }],
  ["fx-quake-", { anchor: [128, 120] }],
  // the evolution ribbon stands on its bottom centre; its two layers (behind and in front of the creature) share one place
  ["fx-evolve-ribbon-", { anchor: [192, 512] }],
  ["hp-fill-", { caps: 24 }],
  // Measured on the drawings (alpha and by eye on the review image). `slice` = 9-slice insets (only the middle
  // stretches; corners stay drawn), `caps` = width of the rounded ends of a 3-slice part.
  ["panel-frame", { slice: { top: 64, right: 64, bottom: 64, left: 64 } }], // gold corner pieces
  ["button", { caps: 60 }], // button, button-pressed, button-disabled: rounded ends of a 129 px tall pill
  ["tag-pill", { caps: 40 }],
  ["slider-track", { caps: 40 }],
  ["header-band", { slice: { top: 0, right: 44, bottom: 0, left: 104 } }], // swirl at the left end
  ["nameplate", { slice: { top: 0, right: 40, bottom: 0, left: 96 } }], // nameplate, nameplate-narrow: swirl left
  ["lesson-card", { slice: { top: 30, right: 52, bottom: 44, left: 52 } }], // gold top rim, gold bottom corners
  ["tooltip", { slice: { top: 40, right: 40, bottom: 58, left: 108 } }], // the tail stays in the bottom-left corner
  // planned parts delivered in the second round (measured on the drawings)
  ["log-row", { caps: 104, socket: { x: 50, y: 51, r: 45 } }], // the left 104 px hold the icon socket; only the middle stretches
  ["steps-strip", { sockets: [[50, 50], [243.5, 50], [449.5, 50], [655.5, 50], [849, 50]] }], // five step sockets
  ["highlight-ring", { slice: { top: 90, right: 90, bottom: 90, left: 90 } }],
  ["table-header", { caps: 48 }], // gold corner pieces at both ends
  ["table-row", { caps: 40 }],
  // the rope loops and the gold corners stay; only the middle board stretches. text = the plain board between the gold
  // corners, under the rope loops (measured on the alpha: board y 24-125, corners to x ~40 / ~320)
  ["sign-small", { caps: 72, text: { x: 44, y: 32, width: 272, height: 84 } }],
  ["card-frame-hatchling", { window: { x: 53, y: 82, width: 377, height: 321 }, text: { x: 93, y: 410, width: 297, height: 62 }, body: { x: 43, y: 487, width: 397, height: 193 } }],
  // card frames: transparent picture window (alpha), the name strip between the wings, the cream body below
  ["card-frame-plain", { window: { x: 56, y: 57, width: 394, height: 337 }, text: { x: 96, y: 401, width: 313, height: 62 }, body: { x: 46, y: 478, width: 414, height: 202 } }],
  ["card-frame-radiant", { window: { x: 74, y: 82, width: 371, height: 317 }, text: { x: 114, y: 406, width: 290, height: 62 }, body: { x: 64, y: 483, width: 391, height: 197 } }],
  ["card-frame-scarred", { window: { x: 64, y: 65, width: 389, height: 333 }, text: { x: 104, y: 405, width: 308, height: 62 }, body: { x: 54, y: 482, width: 409, height: 198 } }],
  ["card-frame-ranked", { window: { x: 84, y: 81, width: 379, height: 325 }, text: { x: 124, y: 413, width: 298, height: 62 }, body: { x: 74, y: 490, width: 399, height: 190 } }],
  // the eight drawn sockets of the rail (centre x, y) for the point tokens
  [
    "socket-rail",
    {
      sockets: [
        [66, 33],
        [175.5, 33],
        [285, 33],
        [394.5, 33],
        [504, 33],
        [613.5, 33],
        [723, 33],
        [833, 33],
      ],
    },
  ],
];
/**
 * Parts that get a hit mask: the village buildings are tapped by their visible pixels, not their box. The mask is a
 * coarse grid of the part's alpha (MASK_COLS columns, rows in proportion), 1 where alpha >= MASK_ALPHA, row-major,
 * packed 8 cells a byte (high bit first) as base64. `bounds` is the opaque bounding box in the part's own pixels.
 * Both are written in fractions/pixels of the output image, so they need no scaling.
 */
const MASK_PARTS = ["building-"];
/**
 * Parts drawn off-centre on their canvas that the app places by the canvas centre: the step dots (the "done" disc is
 * drawn ~9 px left of the middle of its 128 px canvas, the "todo" disc ~10 px right, so in a socket of the steps strip
 * they sat to one side). Before scaling, the drawing is shifted so that the centre of its body (the centre of the
 * largest circle that fits in the opaque shape: sparkles and glow around it do not count) is the canvas centre.
 */
const RECENTRE_PARTS = ["step-dot-"];

/** Centre of the largest circle inside the pixels with alpha >= 128 (chamfer distance transform). */
function bodyCentre(raw, w, h) {
  const d = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = raw[i * 4 + 3] >= 128 ? Infinity : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  const D = Math.SQRT2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (d[y * w + x]) d[y * w + x] = Math.min(d[y * w + x], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + D, at(x + 1, y - 1) + D);
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--)
      if (d[y * w + x]) d[y * w + x] = Math.min(d[y * w + x], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + D, at(x - 1, y + 1) + D);
  let max = 0;
  for (const v of d) if (v > max) max = v;
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (d[y * w + x] >= max - 1) {
        sx += x + 0.5;
        sy += y + 0.5;
        n++;
      }
  return { x: sx / n, y: sy / n, radius: max };
}

/** The same RGBA canvas with its content moved by whole pixels (what leaves the canvas is cut, the rest is clear). */
function shifted(raw, w, h, dx, dy) {
  const out = Buffer.alloc(raw.length);
  for (let y = 0; y < h; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= h) continue;
    for (let x = 0; x < w; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= w) continue;
      raw.copy(out, (ty * w + tx) * 4, (y * w + x) * 4, (y * w + x) * 4 + 4);
    }
  }
  return out;
}
const MASK_COLS = 64;
const MASK_ALPHA = 128;

function hitMask(raw, width, height) {
  const cols = MASK_COLS;
  const rows = Math.max(1, Math.round((MASK_COLS * height) / width));
  const bits = new Uint8Array(Math.ceil((cols * rows) / 8));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      // a cell is solid when any pixel near its centre is opaque (3x3 samples): thin parts are not lost
      let on = false;
      for (let dy = 0; dy < 3 && !on; dy++)
        for (let dx = 0; dx < 3 && !on; dx++) {
          const x = Math.min(width - 1, Math.floor(((c + (dx + 0.5) / 3) * width) / cols));
          const y = Math.min(height - 1, Math.floor(((r + (dy + 0.5) / 3) * height) / rows));
          on = raw[(y * width + x) * 4 + 3] >= MASK_ALPHA;
        }
      if (on) bits[(r * cols + c) >> 3] |= 0x80 >> ((r * cols + c) & 7);
    }
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (raw[(y * width + x) * 4 + 3] >= MASK_ALPHA) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return { mask: { cols, rows, bits: Buffer.from(bits).toString("base64") }, bounds: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
}

/** Keys of a ui.json entry that hold pixel geometry (scaled with the image). */
const GEOMETRY_KEYS = new Set(["slot", "slots", "slice", "insets", "caps", "anchor", "pivot", "text", "textBox", "sockets", "window", "body", "socket"]);

const { values: args } = parseArgs({ options: { src: { type: "string" }, out: { type: "string" }, review: { type: "string" } } });
if (!args.src || !args.out) {
  console.error('usage: node prepare-ui.mjs --src "<raw art folder>/ui" --out "<repo>/assets/ui" [--review "<dir>"]');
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
    let source = sharp(join(SRC, file)).ensureAlpha();
    let recentred = null;
    if (RECENTRE_PARTS.some((p) => name.startsWith(p))) {
      const full = await source.raw().toBuffer();
      const c = bodyCentre(full, meta.width, meta.height);
      const dx = Math.round(meta.width / 2 - c.x);
      const dy = Math.round(meta.height / 2 - c.y);
      if (dx || dy) {
        recentred = [dx, dy];
        source = sharp(shifted(full, meta.width, meta.height, dx, dy), { raw: { width: meta.width, height: meta.height, channels: 4 } });
      }
    }
    const raw = await source.resize(size.width, size.height, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
    cleanAlpha(raw);
    const img = () => sharp(raw, { raw: { width: size.width, height: size.height, channels: 4 } });
    // painted village buildings: lossy WebP with exact alpha (a palette loses their gradients; full PNG is 4x the bytes)
    const webp = WEBP_PARTS.some((p) => name.startsWith(p));
    const palette = webp ? null : await img().png({ palette: true, quality: 100, effort: 10, dither: 1, compressionLevel: 9 }).toBuffer();
    const err = palette ? compare(raw, await sharp(palette).ensureAlpha().raw().toBuffer()) : { mean: 0, peak: 0 };
    const usePalette = !!palette && err.mean <= PALETTE_MAX_ERROR && err.peak <= PALETTE_MAX_PEAK;
    const png = webp
      ? await img().webp({ quality: WEBP_QUALITY, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer()
      : usePalette
        ? palette
        : await img().png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 }).toBuffer();
    const ext = webp ? "webp" : "png";
    writeFileSync(join(OUT, `${name}.${ext}`), png);
    total += png.length;
    const sx = size.width / meta.width;
    const sy = size.height / meta.height;
    const extra = { ...(DEFAULT_GEOMETRY.find(([p]) => name.startsWith(p))?.[1] ?? {}), ...(geo[name] ?? {}) };
    parts[name] = { file: `ui/${name}.${ext}`, width: size.width, height: size.height, source: { file, width: meta.width, height: meta.height }, ...scaleGeometry(extra, sx, sy) };
    if (recentred) parts[name].source.shift = recentred; // source pixels the drawing was moved by (RECENTRE_PARTS)
    if (MASK_PARTS.some((p) => name.startsWith(p))) Object.assign(parts[name], hitMask(raw, size.width, size.height));
    review.push({ name, png, ...size });
    console.log(
      `${name.padEnd(18)} ${file.padEnd(22)} ${meta.width}x${meta.height} -> ${size.width}x${size.height}  ${webp ? "webp   " : usePalette ? "palette" : "rgba   "}  ${(png.length / 1024).toFixed(0).padStart(4)} KB  err ${err.mean.toFixed(2)}/${Math.round(err.peak)}${recentred ? `  [moved ${recentred.join(", ")} px]` : ""}${older.length ? `  [not used: ${older.join(", ")}]` : ""}`,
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
