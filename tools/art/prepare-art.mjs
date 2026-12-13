#!/usr/bin/env node
// Prepares the raw Imago drawings for the web app.
//
//   node prepare-art.mjs --src "<raw art folder>" --out "<repo>/assets" [--contact "<scratch dir>"]
//
// Reads the valid source files (see SOURCES below and docs/art-pipeline.md), slices every sheet by its grid,
// finds each frame's content by alpha, cleans the alpha, puts all frames of one creature on one common frame box
// (common scale, common foot line, stable horizontal anchor) and writes web-sized PNGs plus assets/manifest.json.
// Deterministic: same inputs and same sharp version give the same bytes. Re-running replaces what it wrote before.
// With --contact it also writes one contact sheet per creature (checkerboard, foot line and anchor marked) for review.
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";

// ---- rules -----------------------------------------------------------------------------------------------------

/** Pixels with alpha below this become fully transparent with RGB zeroed (before and after resizing). */
const ALPHA_MIN = 16;
/** Pieces are found on pixels at or above this alpha; fainter pixels (glow, soft edges) join the nearest piece. */
const ALPHA_CORE = 64;
/**
 * A body that ends more than this fraction of the cell height lower in its cell than the median foot position of its row
 * is reported (possible ground effect joined to the body; handle it with CELL_Y).
 */
const FOOT_TOLERANCE = 0.03;
/** Content reaching more than this many output pixels below the foot line is reported. */
const BELOW_FOOT_NOTE = 6;
/** Pixels at or above this alpha count as "opaque body" for the foot line, the anchor and the size measure. */
const ALPHA_SOLID = 128;
/** Connected pieces smaller than this (source pixels) are dust and are dropped. */
const MIN_PIECE = 6;
/** Common frame box for every creature, in output pixels. */
const FRAME = { width: 640, height: 512 };
/** Free margin kept inside the frame box around the most extreme frame of the whole set. */
const PAD = 8;
/** Arena output size (16:9). */
const ARENA = { width: 1600, height: 900 };
/** Arena WebP quality (opaque backdrops; checked by eye against the palette PNG at stage size). */
const ARENA_QUALITY = 86;

const LOOKS = ["plain", "radiant", "scarred"];
const ACTIONS = {
  idle: { frames: 3, frameMs: 250, loop: true },
  attack: { frames: 8, frameMs: 100, loop: false },
  hit: { frames: 2, frameMs: 160, loop: false },
};
const ELEMENTS = ["Fire", "Grass", "Earth", "Water"];
const PATHS = ["attack", "endurance"];

// ---- sources (from the raw art folder's readme) -----------------------------------------------------------------
// attack: 8 frames, 4 columns x 2 rows. idleHit: 5 frames in one row (idle 1-3, hit 1-2). looks: Plain | Radiant | Scarred.
// sizeClass: relative body size in the global scale rule (1 = every creature's idle body has the same visual mass).
// facing: which way the creature looks in its sheets after MIRROR is applied (recorded in the manifest).
//
// File choice: for every creature and sheet kind the highest-versioned file present wins
// (`<base>.png` < `<base>-v2.png` < `<base>-v3.png` ...). OVERRIDES pins a file when the raw folder's readme says the
// newest one is not valid; OBSOLETE removes files the readme marks as invalid from the candidates.

const SHEETS = {
  attack: { base: "attack-sheet", cols: 4, rows: 2 },
  idleHit: { base: "idle-hit-sheet", cols: 5, rows: 1 },
  looks: { base: "looks", cols: 3, rows: 1 },
  // Back views (the player's own creature, seen from behind on the battle screen). Optional: a creature without them
  // plays its front frames there. Same grids as the front sheets.
  backIdleHit: { base: "back-idle-hit-sheet", cols: 5, rows: 1, optional: true },
  backAttack: { base: "back-attack-sheet", cols: 4, rows: 2, optional: true },
};

/** Back-view actions: output name prefix and the sheet + frames each comes from. */
const BACK_ACTIONS = {
  idle: { sheet: "backIdleHit", from: 0, frames: 3, ...ACTIONS.idle },
  hit: { sheet: "backIdleHit", from: 3, frames: 2, ...ACTIONS.hit },
  attack: { sheet: "backAttack", from: 0, frames: 8, ...ACTIONS.attack },
};

const CREATURES = [
  { name: "hunchling", displayName: "Hunchling", element: null, path: null, facing: "front", sizeClass: 0.85, looks: false },
  { name: "embermoth", displayName: "Embermoth", element: 0, path: "attack", facing: "front", sizeClass: 1, looks: true },
  { name: "magmaback", displayName: "Magmaback", element: 0, path: "endurance", facing: "left", sizeClass: 1, looks: true },
  { name: "thornspring", displayName: "Thornspring", element: 1, path: "attack", facing: "front", sizeClass: 1, looks: true },
  { name: "fungolem", displayName: "Fungolem", element: 1, path: "endurance", facing: "front", sizeClass: 1, looks: true },
  { name: "quartzram", displayName: "Quartzram", element: 2, path: "attack", facing: "left", sizeClass: 1, looks: true },
  { name: "geodillo", displayName: "Geodillo", element: 2, path: "endurance", facing: "right", sizeClass: 1, looks: true },
  { name: "riptide", displayName: "Riptide", element: 3, path: "attack", facing: "left", sizeClass: 1, looks: true },
  { name: "shellwhale", displayName: "Shellwhale", element: 3, path: "endurance", facing: "right", sizeClass: 1, looks: true },
];

/** Pinned choices `<creature>/<kind>` -> file name, for when the raw folder's readme says the newest file is not the valid one. */
const OVERRIDES = {};

/** Files the raw folder's readme marks as invalid; never chosen even if they look like a sheet (relative to creatures/). */
const OBSOLETE = new Set(["quartzram/idle-sheet.png", "quartzram/hit-sheet.png", "quartzram/radiant.png", "quartzram/scarred.png"]);

/**
 * Sheets that face the other way from the creature's other sheets, keyed by the exact file (relative to creatures/),
 * so a replaced sheet is never mirrored by accident. Re-check the facing of every new sheet before adding or keeping one.
 * Currently empty: every chosen sheet faces the same way as the creature's other sheets (the old
 * quartzram/attack-sheet.png faced right and was mirrored; quartzram/attack-sheet-v2.png faces left).
 */
const MIRROR = new Set([]);

/**
 * Frames that keep their vertical position inside their cell instead of standing on the foot line, keyed by exact
 * file (relative to creatures/). The ground is the foot position of `ref` (a grounded frame of the same sheet)
 * relative to its cell. Rule: list a frame here when the creature is meant to be off the ground (a jump, usually
 * drawn with a separate shadow under it) or when a ground effect joined to the body (cracks, roots) reaches below
 * the feet. All other frames stand on the foot line, so grounded creatures keep a jitter-free foot line.
 */
const CELL_Y = {
  "hunchling/attack-sheet-v4.png": { ref: 1, frames: [3, 4, 5] }, // leap apex, hang (shadow below), falling stomp
  "fungolem/attack-sheet-v4.png": { ref: 1, frames: [4, 5] }, // cracks and roots below the feet
  "magmaback/attack-sheet.png": { ref: 1, frames: [4] }, // front fist slams below the feet (nearer the viewer)
  // Back attack sheets: measured body bottom in its cell (--measure-only), cross-checked with the art owner's list.
  "hunchling/back-attack-sheet-v2.png": { ref: 1, frames: [3, 4, 5, 7] }, // take-off 3 px, apex 81, fall 48, hop 20 px up (6 lands with dust)
  "embermoth/back-attack-sheet.png": { ref: 8, frames: [3, 4, 7] }, // wing beats lift it 19, 48, 20 px
  "thornspring/back-attack-sheet.png": { ref: 1, frames: [3, 4, 5] }, // spring 25, 44 px; 5 still 28 px up with its sweep trail
  "fungolem/back-attack-sheet.png": { ref: 1, frames: [4, 5] }, // cracks and roots 20-26 px below the feet
  "quartzram/back-attack-sheet.png": { ref: 1, frames: [3, 4, 5] }, // charge leap: 3 and 5 about 17 px up, 4 hind hoof at ground level
  "shellwhale/back-attack-sheet.png": { ref: 1, frames: [4, 5, 7] }, // belly-flop jump 54, 84 px; 7 bounces 40 px over its dust
  // Riptide always hovers (no foot line): every frame keeps its height in its cell, so it floats at one common height.
  "riptide/back-attack-sheet.png": { ref: 1, frames: [2, 3, 4, 5, 6, 7, 8] },
  "riptide/back-idle-hit-sheet.png": { ref: 1, frames: [2, 3, 4, 5] },
};

const ARENAS = [
  { element: 0, name: "volcano", displayName: "Volcano" },
  { element: 1, name: "forest", displayName: "Forest" },
  { element: 2, name: "canyon", displayName: "Canyon" },
  { element: 3, name: "lagoon", displayName: "Lagoon" },
];

// ---- args ------------------------------------------------------------------------------------------------------

const { values: args } = parseArgs({
  options: { src: { type: "string" }, out: { type: "string" }, contact: { type: "string" }, "measure-only": { type: "boolean" } },
});
if (!args.src || !args.out) {
  console.error('usage: node prepare-art.mjs --src "<raw folder>" --out "<repo>/assets" [--contact "<dir>"]');
  process.exit(2);
}
const SRC = resolve(args.src);
const OUT = resolve(args.out);

function need(rel) {
  const file = join(SRC, rel);
  if (!existsSync(file)) throw new Error(`missing source: ${file}`);
  return file;
}

/**
 * Chooses the source file of one sheet kind for one creature: the override if any, otherwise the highest version of
 * `<base>.png` / `<base>-v<N>.png` present and not obsolete. Returns { file (relative to creatures/<name>/), skipped }.
 */
function chooseSheet(name, kind) {
  const { base } = SHEETS[kind];
  const dir = join(SRC, "creatures", name);
  if (!existsSync(dir)) throw new Error(`missing source folder: ${dir}`);
  const re = new RegExp(`^${base}(?:-v(\\d+))?\\.png$`);
  const candidates = readdirSync(dir)
    .map((f) => ({ f, m: re.exec(f) }))
    .filter(({ f, m }) => m && !OBSOLETE.has(`${name}/${f}`))
    .map(({ f, m }) => ({ f, v: m[1] ? Number(m[1]) : 1 }))
    .sort((a, b) => b.v - a.v);
  const pinned = OVERRIDES[`${name}/${kind}`];
  if (pinned && !candidates.some((c) => c.f === pinned)) throw new Error(`missing source: override ${name}/${pinned}`);
  const chosen = pinned ?? candidates[0]?.f;
  if (!chosen && SHEETS[kind].optional) return null;
  if (!chosen) throw new Error(`missing source: no ${base}.png or ${base}-v<N>.png in ${dir}`);
  return { file: chosen, skipped: candidates.map((c) => c.f).filter((f) => f !== chosen) };
}

/** All source choices, resolved before anything is written. */
function resolveSources() {
  const out = {};
  for (const c of CREATURES) {
    const kinds = [...(c.looks ? ["attack", "idleHit", "looks"] : ["attack", "idleHit"]), "backIdleHit", "backAttack"];
    out[c.name] = Object.fromEntries(
      kinds.flatMap((k) => {
        const s = chooseSheet(c.name, k);
        return s ? [[k, { ...s, ...SHEETS[k], mirror: MIRROR.has(`${c.name}/${s.file}`) }]] : [];
      }),
    );
  }
  for (const key of MIRROR) {
    const [name, file] = key.split("/");
    if (!Object.values(out[name] ?? {}).some((s) => s.file === file))
      console.warn(`! mirror entry ${key} is not a chosen sheet any more: re-check the facing of the new sheet`);
  }
  return out;
}

// ---- image helpers ---------------------------------------------------------------------------------------------

async function loadRGBA(file, mirror = false) {
  let img = sharp(file).ensureAlpha();
  if (mirror) img = img.flop();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`${file}: expected 4 channels, got ${info.channels}`);
  return { data, width: info.width, height: info.height };
}

/** alpha < ALPHA_MIN -> fully transparent and RGB zeroed (no grey fringe data under transparent pixels). */
function cleanAlpha(data) {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < ALPHA_MIN) data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
  }
}

/**
 * Labels the 8-connected components of the pixels where `on(i)` holds and `lab[i]` is still 0, writing compact ids
 * from `startId` into `lab`. Returns the next free id.
 */
function labelComponents(w, h, on, lab, startId) {
  const tmp = new Int32Array(w * h);
  let parent = new Int32Array(1 << 16);
  let next = 1;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (lab[i] || !on(i)) continue;
      const ns = [];
      if (x > 0 && tmp[i - 1]) ns.push(tmp[i - 1]);
      if (y > 0) {
        if (tmp[i - w]) ns.push(tmp[i - w]);
        if (x > 0 && tmp[i - w - 1]) ns.push(tmp[i - w - 1]);
        if (x < w - 1 && tmp[i - w + 1]) ns.push(tmp[i - w + 1]);
      }
      let l;
      if (ns.length === 0) {
        if (next >= parent.length) {
          const p = new Int32Array(parent.length * 2);
          p.set(parent);
          parent = p;
        }
        parent[next] = next;
        l = next++;
      } else {
        l = ns[0];
        for (let k = 1; k < ns.length; k++) union(l, ns[k]);
      }
      tmp[i] = l;
    }
  }
  const id = new Int32Array(next);
  let nextId = startId;
  for (let i = 0; i < w * h; i++) {
    if (!tmp[i]) continue;
    const r = find(tmp[i]);
    if (!id[r]) id[r] = nextId++;
    lab[i] = id[r];
  }
  return nextId;
}

/**
 * Pieces of a sheet, with per-piece stats. Pieces are first found on the clearly visible pixels (alpha >= ALPHA_CORE);
 * faint pixels (glow, soft edges) then join the nearest piece they are connected to (breadth-first, so a halo that
 * bridges two neighbouring drawings is split between them at the middle). Faint pixels connected to no piece form
 * pieces of their own.
 */
function components({ data, width: w, height: h }) {
  const lab = new Int32Array(w * h);
  const alpha = (i) => data[i * 4 + 3];
  let next = labelComponents(w, h, (i) => alpha(i) >= ALPHA_CORE, lab, 1);
  // grow cores into faint pixels
  let frontier = [];
  for (let i = 0; i < w * h; i++) if (lab[i]) frontier.push(i);
  while (frontier.length) {
    const nf = [];
    for (const i of frontier) {
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (lab[j] || alpha(j) < ALPHA_MIN) continue;
          lab[j] = lab[i];
          nf.push(j);
        }
    }
    frontier = nf;
  }
  next = labelComponents(w, h, (i) => alpha(i) >= ALPHA_MIN, lab, next);
  // stats
  const comps = Array.from({ length: next - 1 }, (_, k) => ({ id: k + 1, n: 0, sx: 0, sy: 0, minX: w, minY: h, maxX: -1, maxY: -1, on: 0, osx: 0, oMaxY: -1 }));
  for (let i = 0; i < w * h; i++) {
    if (!lab[i]) continue;
    const c = comps[lab[i] - 1];
    const x = i % w;
    const y = (i - x) / w;
    c.n++;
    c.sx += x;
    c.sy += y;
    if (x < c.minX) c.minX = x;
    if (x > c.maxX) c.maxX = x;
    if (y < c.minY) c.minY = y;
    if (y > c.maxY) c.maxY = y;
    if (data[i * 4 + 3] >= ALPHA_SOLID) {
      c.on++;
      c.osx += x;
      if (y > c.oMaxY) c.oMaxY = y;
    }
  }
  return { lab, comps };
}

/**
 * Slices a sheet into frames: every connected piece goes to the grid cell that holds its centroid, so a limb or an
 * effect that crosses a cell border stays with its own frame and a neighbour's piece never leaks in.
 */
async function sliceSheet(file, cols, rows, { mirror = false, label, cellY = null }) {
  const img = await loadRGBA(file, mirror);
  cleanAlpha(img.data);
  const { lab, comps } = components(img);
  const cw = img.width / cols;
  const ch = img.height / rows;
  const frames = Array.from({ length: cols * rows }, () => []);
  const warnings = [];
  for (const c of comps) {
    if (c.n < MIN_PIECE) continue;
    const col = Math.min(cols - 1, Math.floor(c.sx / c.n / cw));
    const row = Math.min(rows - 1, Math.floor(c.sy / c.n / ch));
    frames[row * cols + col].push(c);
  }
  const out = frames.map((pieces, k) => {
    if (pieces.length === 0) throw new Error(`${label}: frame ${k + 1} is empty`);
    const body = pieces.reduce((a, b) => (b.n > a.n ? b : a));
    if (body.on === 0) throw new Error(`${label}: frame ${k + 1} has no opaque body`);
    const box = {
      minX: Math.min(...pieces.map((p) => p.minX)),
      minY: Math.min(...pieces.map((p) => p.minY)),
      maxX: Math.max(...pieces.map((p) => p.maxX)),
      maxY: Math.max(...pieces.map((p) => p.maxY)),
    };
    // A frame that spills far into the neighbouring cell is reported (it is kept whole, never cut).
    const col = k % cols;
    const row = Math.floor(k / cols);
    const spill = Math.max(col * cw - box.minX, box.maxX + 1 - (col + 1) * cw, row * ch - box.minY, box.maxY + 1 - (row + 1) * ch);
    if (spill > 0.04 * Math.min(cw, ch)) warnings.push(`frame ${k + 1} crosses its cell border by ${Math.round(spill)} px (kept whole)`);
    const touches = box.minX === 0 || box.minY === 0 || box.maxX === img.width - 1 || box.maxY === img.height - 1;
    if (touches) warnings.push(`frame ${k + 1} touches the sheet edge (the drawing may be cut in the source)`);
    return {
      pieces: new Set(pieces.map((p) => p.id)),
      box,
      anchorX: body.osx / body.on,
      foot: body.oMaxY + 1, // bottom edge of the lowest opaque body row
      cellTop: row * ch,
      size: Math.sqrt(body.on), // visual mass of the body
    };
  });
  // Frames listed in CELL_Y keep their vertical position inside their cell: their foot line is the reference frame's
  // foot position relative to its own cell. Used for jumps (the creature is meant to be in the air) and for ground
  // effects joined to the body (cracks, roots), where the body's lowest row is not the ground.
  if (cellY) {
    const ref = out[cellY.ref - 1];
    const refRel = ref.foot - ref.cellTop;
    for (const n of cellY.frames) {
      const f = out[n - 1];
      const own = f.foot - f.cellTop;
      f.foot = Math.round(f.cellTop + refRel);
      const d = Math.round(refRel - own);
      warnings.push(`frame ${n}: kept at its height in the cell (CELL_Y, ground of frame ${cellY.ref}); body bottom ${Math.abs(d)} px ${d >= 0 ? "above" : "below"} that ground`);
    }
  }
  // Without CELL_Y a frame is bottom-aligned on its body. A body that ends clearly lower in its cell than the sheet's
  // usual foot position is only reported: sheets are not laid out precisely enough to act on it automatically.
  const usualByRow = Array.from({ length: rows }, (_, r) => median(out.filter((f, k) => Math.floor(k / cols) === r).map((f) => f.foot - f.cellTop)));
  for (const [k, f] of out.entries()) {
    const rel = f.foot - f.cellTop;
    const usual = usualByRow[Math.floor(k / cols)];
    if (rel > usual + FOOT_TOLERANCE * ch && !cellY?.frames.includes(k + 1))
      warnings.push(`frame ${k + 1}: body ends ${Math.round(rel - usual)} px lower in its cell than the median of its row (ground effect joined to the body? see CELL_Y)`);
  }
  return { img, lab, frames: out, warnings };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---- measure ---------------------------------------------------------------------------------------------------

async function measureCreature(c, src) {
  const dir = `creatures/${c.name}`;
  const slice = (k) =>
    sliceSheet(need(`${dir}/${src[k].file}`), src[k].cols, src[k].rows, { mirror: src[k].mirror, cellY: CELL_Y[`${c.name}/${src[k].file}`] ?? null, label: `${c.name} ${src[k].file}` });
  const idleHit = await slice("idleHit");
  const attack = await slice("attack");
  const looks = c.looks ? await slice("looks") : null;
  const backIdleHit = src.backIdleHit ? await slice("backIdleHit") : null;
  const backAttack = src.backAttack ? await slice("backAttack") : null;
  const label = (k) => src[k].file + (src[k].mirror ? " (mirrored)" : "");

  // Per-sheet reference size: the idle-hit sheet uses the median body mass of its three idle frames (hit poses are
  // often drawn smaller), the attack sheet the median of all its frames, the looks sheet its Plain column (so Radiant
  // and Scarred keep their own size relative to Plain).
  const sheets = [
    { key: "idleHit", file: label("idleHit"), sheet: idleHit, ref: median(idleHit.frames.slice(0, 3).map((f) => f.size)) },
    { key: "attack", file: label("attack"), sheet: attack, ref: median(attack.frames.map((f) => f.size)) },
  ];
  if (looks) sheets.push({ key: "looks", file: label("looks"), sheet: looks, ref: looks.frames[0].size });
  // Back sheets use the same rule as their front counterparts, so the creature has the same visual mass from behind.
  if (backIdleHit) sheets.push({ key: "backIdleHit", file: label("backIdleHit"), sheet: backIdleHit, ref: median(backIdleHit.frames.slice(0, 3).map((f) => f.size)) });
  if (backAttack) sheets.push({ key: "backAttack", file: label("backAttack"), sheet: backAttack, ref: median(backAttack.frames.map((f) => f.size)) });

  // Output slots: [look, action, frame, sheetKey, frameIndex]
  const slots = [];
  for (let f = 1; f <= 3; f++) slots.push(["plain", "idle", f, "idleHit", f - 1]);
  for (let f = 1; f <= 2; f++) slots.push(["plain", "hit", f, "idleHit", 2 + f]);
  for (let f = 1; f <= 8; f++) slots.push(["plain", "attack", f, "attack", f - 1]);
  if (looks) {
    slots.push(["radiant", "idle", 1, "looks", 1]);
    slots.push(["scarred", "idle", 1, "looks", 2]);
  }
  // Back frames: written to the plain folder as back-<action>-<n>.png.
  const back = {};
  for (const [action, b] of Object.entries(BACK_ACTIONS)) {
    if (!src[b.sheet]) continue;
    for (let f = 1; f <= b.frames; f++) slots.push(["plain", `back-${action}`, f, b.sheet, b.from + f - 1]);
    back[action] = { frames: b.frames, frameMs: b.frameMs, loop: b.loop };
  }
  // Extents in normalized units (1 unit = the creature's reference body mass / sizeClass).
  const byKey = Object.fromEntries(sheets.map((s) => [s.key, s]));
  const ext = { half: 0, up: 0, down: 0, halfAt: "", upAt: "", downAt: "" };
  for (const [look, action, f, key, idx] of slots) {
    const s = byKey[key];
    const fr = s.sheet.frames[idx];
    const k = c.sizeClass / s.ref;
    const half = Math.max(fr.anchorX - fr.box.minX, fr.box.maxX + 1 - fr.anchorX) * k;
    const up = (fr.foot - fr.box.minY) * k;
    const down = Math.max(0, fr.box.maxY + 1 - fr.foot) * k;
    const at = `${c.name} ${look}/${action}-${f}`;
    if (half > ext.half) Object.assign(ext, { half, halfAt: at });
    if (up > ext.up) Object.assign(ext, { up, upAt: at });
    if (down > ext.down) Object.assign(ext, { down, downAt: at });
  }
  return { c, sheets: byKey, slots, ext, back };
}

// ---- render ----------------------------------------------------------------------------------------------------

/** Places one frame on the common frame box and returns the PNG (palette-quantized) plus the raw RGBA for review. */
async function renderFrame(sheet, frame, outPxPerSrcPx, layout) {
  const { img, lab } = sheet;
  const cw = Math.round(FRAME.width / outPxPerSrcPx);
  const ch = Math.round(FRAME.height / outPxPerSrcPx);
  const ox = Math.round(layout.anchorX / outPxPerSrcPx - frame.anchorX);
  const oy = Math.round(layout.footY / outPxPerSrcPx - frame.foot);
  const buf = Buffer.alloc(cw * ch * 4);
  let clipped = 0;
  const { minX, minY, maxX, maxY } = frame.box;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const i = y * img.width + x;
      if (!frame.pieces.has(lab[i])) continue;
      const tx = x + ox;
      const ty = y + oy;
      if (tx < 0 || ty < 0 || tx >= cw || ty >= ch) {
        clipped++;
        continue;
      }
      img.data.copy(buf, (ty * cw + tx) * 4, i * 4, i * 4 + 4);
    }
  }
  if (clipped) throw new Error(`frame would be clipped by the frame box (${clipped} px)`);
  const raw = await sharp(buf, { raw: { width: cw, height: ch, channels: 4 } })
    .resize(FRAME.width, FRAME.height, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  cleanAlpha(raw);
  const png = await sharp(raw, { raw: { width: FRAME.width, height: FRAME.height, channels: 4 } })
    .png({ palette: true, quality: 100, effort: 10, dither: 1, compressionLevel: 9 })
    .toBuffer();
  return { png, raw };
}

/** Bounding box of the opaque pixels (alpha >= ALPHA_SOLID) of an output frame. */
function solidExtent(raw) {
  let top = FRAME.height;
  let left = FRAME.width;
  let right = 0;
  for (let y = 0; y < FRAME.height; y++)
    for (let x = 0; x < FRAME.width; x++)
      if (raw[(y * FRAME.width + x) * 4 + 3] >= ALPHA_SOLID) {
        if (y < top) top = y;
        if (x < left) left = x;
        if (x + 1 > right) right = x + 1;
      }
  return { top, left, right };
}

function write(rel, buf) {
  const file = join(OUT, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
  return buf.length;
}

// ---- contact sheets (review only, never written into the repo) -------------------------------------------------

function checkerTile(w, h, sq = 16) {
  const b = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = ((x / sq) ^ (y / sq)) & 1 ? 200 : 235;
      b.set([v, v, v, 255], (y * w + x) * 4);
    }
  return b;
}

async function contactSheet(name, tiles, layout, file) {
  // rows: idle 1-3 + hit 1-2 | attack 1-8 | stills
  const T = 256;
  const s = T / FRAME.height;
  const tw = Math.round(FRAME.width * s);
  const rows = [
    tiles.filter((t) => (t.action === "idle" || t.action === "hit") && t.look === "plain"),
    tiles.filter((t) => t.action === "attack"),
    tiles.filter((t) => t.look !== "plain" || (t.action === "idle" && t.frame === 1)),
    tiles.filter((t) => t.action === "back-idle" || t.action === "back-hit"),
    tiles.filter((t) => t.action === "back-attack"),
  ].filter((r) => r.length);
  const W = tw * 8;
  const H = T * rows.length;
  const bg = checkerTile(W, H);
  const comps = [];
  for (const [r, row] of rows.entries()) {
    for (const [k, t] of row.entries()) {
      const small = await sharp(t.raw, { raw: { width: FRAME.width, height: FRAME.height, channels: 4 } }).resize(tw, T).png().toBuffer();
      comps.push({ input: small, left: k * tw, top: r * T });
    }
  }
  // guides: foot line (red) and anchor (blue) per tile, tile borders (grey)
  const guides = Buffer.alloc(W * H * 4);
  const put = (x, y, rgba) => x >= 0 && y >= 0 && x < W && y < H && guides.set(rgba, (y * W + x) * 4);
  for (let r = 0; r < rows.length; r++) {
    const fy = r * T + Math.round(layout.footY * s);
    for (let x = 0; x < W; x++) put(x, fy, [230, 40, 40, 200]);
    for (let k = 0; k < 8; k++) {
      const ax = k * tw + Math.round(layout.anchorX * s);
      for (let y = r * T; y < (r + 1) * T; y++) {
        if (y % 6 < 3) put(ax, y, [40, 80, 230, 200]);
        put(k * tw, y, [120, 120, 120, 255]);
      }
    }
  }
  comps.push({ input: guides, raw: { width: W, height: H, channels: 4 }, left: 0, top: 0 });
  await sharp(bg, { raw: { width: W, height: H, channels: 4 } }).composite(comps).png().toFile(join(file, `${name}.png`));
}

// ---- main ------------------------------------------------------------------------------------------------------

async function main() {
  if (!existsSync(SRC)) throw new Error(`source folder not found: ${SRC}`);
  // Fail loudly before touching the output if anything is missing.
  const sources = resolveSources();
  for (const a of ARENAS) need(`arenas/${a.name}.png`);

  console.log(`source: ${SRC}\noutput: ${OUT}\n\nchosen files (highest version present; overrides: ${Object.keys(OVERRIDES).length}):`);
  for (const c of CREATURES) {
    const parts = Object.entries(sources[c.name]).map(
      ([k, s]) => `${k} ${s.file}${s.mirror ? " (mirrored)" : ""}${s.skipped.length ? ` [not used: ${s.skipped.join(", ")}]` : ""}`,
    );
    console.log(`  ${c.name.padEnd(12)} ${parts.join(" | ")}`);
  }
  console.log("");
  const measured = [];
  for (const c of CREATURES) {
    process.stdout.write(`measuring ${c.name} ...`);
    const m = await measureCreature(c, sources[c.name]);
    measured.push(m);
    const e = m.ext;
    process.stdout.write(` half-width ${e.half.toFixed(2)} (${e.halfAt}), above foot ${e.up.toFixed(2)} (${e.upAt}), below foot ${e.down.toFixed(2)}\n`);
    // With --measure-only: per sheet, each frame's body bottom and top relative to its cell and its body mass
    // relative to the sheet reference (the numbers CELL_Y entries are chosen from).
    if (args["measure-only"])
      for (const s of Object.values(m.sheets)) {
        const fr = s.sheet.frames;
        const ch = fr.length > 5 ? s.sheet.img.height / 2 : s.sheet.img.height;
        const row = (k) => (fr.length > 5 ? Math.floor(k / 4) : 0);
        const bottom = fr.map((f, k) => Math.round(f.foot - row(k) * ch));
        const top = fr.map((f, k) => Math.round(f.box.minY - row(k) * ch));
        console.log(`    ${s.file.padEnd(28)} bottom ${bottom.join(" ")} | top ${top.join(" ")} | mass ${fr.map((f) => (f.size / s.ref).toFixed(2)).join(" ")}`);
      }
  }

  // One global scale rule: every creature's reference body mass (sqrt of opaque area, median of its sheet) maps to
  // T * sizeClass output pixels; T is the largest value that keeps every frame of the whole set inside the frame box.
  const half = Math.max(...measured.map((m) => m.ext.half));
  const up = Math.max(...measured.map((m) => m.ext.up));
  const down = Math.max(...measured.map((m) => m.ext.down));
  const T = Math.floor(Math.min((FRAME.width / 2 - PAD) / half, (FRAME.height - 2 * PAD) / (up + down)) * 100) / 100;
  const layout = { anchorX: FRAME.width / 2, footY: Math.round(PAD + up * T) };
  const widest = measured.reduce((a, b) => (b.ext.half > a.ext.half ? b : a)).ext.halfAt;
  const tallest = measured.reduce((a, b) => (b.ext.up > a.ext.up ? b : a)).ext.upAt;
  console.log(`\nframe box ${FRAME.width}x${FRAME.height}, anchor x=${layout.anchorX}, foot line y=${layout.footY}, body mass ${T} px`);
  console.log(`  limited by: widest ${widest}, tallest ${tallest}\n`);
  if (args["measure-only"]) return;

  // Replace previous output for the slots this script owns.
  rmSync(join(OUT, "creatures"), { recursive: true, force: true });
  rmSync(join(OUT, "arenas"), { recursive: true, force: true });
  if (args.contact) mkdirSync(resolve(args.contact), { recursive: true });

  let total = 0;
  const manifestCreatures = {};
  for (const m of measured) {
    const { c } = m;
    let bytes = 0;
    const tiles = [];
    const notes = [];
    /** Largest idle body (alpha >= ALPHA_SOLID) per view: height above the foot line and width, in frame px. */
    const idleSize = {};
    for (const [look, action, f, key, idx] of m.slots) {
      const s = m.sheets[key];
      const scale = (T * c.sizeClass) / s.ref;
      const fr = s.sheet.frames[idx];
      const below = Math.round((fr.box.maxY + 1 - fr.foot) * scale);
      if (below > BELOW_FOOT_NOTE) notes.push(`${look}/${action}-${f}: content reaches ${below} px below the foot line`);
      try {
        const { png, raw } = await renderFrame(s.sheet, s.sheet.frames[idx], scale, layout);
        bytes += write(`creatures/${c.name}/${look}/${action}-${f}.png`, png);
        tiles.push({ look, action, frame: f, raw });
        if (look === "plain" && (action === "idle" || action === "back-idle")) {
          const v = action === "idle" ? "front" : "back";
          const e = solidExtent(raw);
          const cur = (idleSize[v] ??= { height: 0, width: 0 });
          cur.height = Math.max(cur.height, layout.footY - e.top);
          cur.width = Math.max(cur.width, e.right - e.left);
        }
      } catch (e) {
        throw new Error(`${c.name} ${look}/${action}-${f}: ${e.message}`);
      }
    }
    total += bytes;
    const looks = { plain: { frames: "plain", still: `creatures/${c.name}/plain/idle-1.png` } };
    if (c.looks) {
      looks.radiant = { frames: "plain", still: `creatures/${c.name}/radiant/idle-1.png` };
      looks.scarred = { frames: "plain", still: `creatures/${c.name}/scarred/idle-1.png` };
    }
    manifestCreatures[c.name] = {
      displayName: c.displayName,
      element: c.element,
      path: c.path,
      facing: c.facing,
      actions: ACTIONS,
      looks,
      // Back view (plain frames only), when the back sheets exist: only the actions drawn are listed.
      ...(Object.keys(m.back).length ? { back: m.back } : {}),
      // Largest idle body per view (front, back) in frame px: the battle screen caps the creatures' size with it.
      idleSize,
    };
    const sc = Object.values(m.sheets)
      .map((s) => `${s.file} x${((T * c.sizeClass) / s.ref).toFixed(3)}`)
      .join(", ");
    console.log(`${c.name.padEnd(12)} ${String(m.slots.length).padStart(2)} images  ${(bytes / 1024).toFixed(0).padStart(5)} KB  facing ${c.facing.padEnd(5)}  ${sc}`);
    for (const s of Object.values(m.sheets)) for (const w of s.sheet.warnings) console.log(`  ! ${s.file}: ${w}`);
    for (const n of notes) console.log(`  · ${n}`);
    if (args.contact) await contactSheet(c.name, tiles, layout, resolve(args.contact));
  }

  const arenas = {};
  let arenaBytes = 0;
  for (const a of ARENAS) {
    // Arenas are opaque painted backdrops: lossy WebP keeps them visually identical at a quarter of the palette PNG.
    const img = await sharp(need(`arenas/${a.name}.png`))
      .removeAlpha()
      .resize(ARENA.width, ARENA.height, { fit: "cover", kernel: "lanczos3" })
      .webp({ quality: ARENA_QUALITY, effort: 6, smartSubsample: true })
      .toBuffer();
    const n = write(`arenas/${a.name}.webp`, img);
    arenaBytes += n;
    arenas[String(a.element)] = { name: a.name, displayName: a.displayName, file: `arenas/${a.name}.webp`, width: ARENA.width, height: ARENA.height };
    console.log(`arena ${a.name.padEnd(8)} ${ARENA.width}x${ARENA.height}  ${(n / 1024).toFixed(0)} KB`);
  }

  const manifest = {
    version: 3,
    generatedBy: "tools/art/prepare-art.mjs",
    layout: {
      creatureFrame: "creatures/{name}/{look}/{action}-{frame}.png",
      backFrame: "creatures/{name}/plain/back-{action}-{frame}.png",
      arena: "arenas/{name}.webp",
      framesStartAt: 1,
    },
    frameSize: FRAME,
    anchorX: layout.anchorX,
    footY: layout.footY,
    elements: ELEMENTS,
    paths: PATHS,
    looks: LOOKS,
    actions: Object.keys(ACTIONS),
    hatchling: "hunchling",
    creatures: manifestCreatures,
    byElementPath: Object.fromEntries(
      ELEMENTS.map((_, e) => [String(e), Object.fromEntries(PATHS.map((p) => [p, CREATURES.find((c) => c.element === e && c.path === p).name]))]),
    ),
    arenas,
  };
  write("manifest.json", JSON.stringify(manifest, null, 2) + "\n");

  console.log(`\ncreature art ${(total / 1024 / 1024).toFixed(2)} MB, arenas ${(arenaBytes / 1024).toFixed(0)} KB, manifest written`);
  console.log("also not used: creatures/*/plain.png (no output slot: the plain still is plain/idle-1.png); files listed in OBSOLETE");
}

main().catch((e) => {
  console.error(`\nprepare-art failed: ${e.message}`);
  process.exit(1);
});
