// Generates the placeholder art and assets/manifest.json.
//   node assets/scripts/generate-placeholders.mjs        (or: pnpm --filter @imago/web assets)
//
// Fixed layout (real art replaces files with the same names; code does not change):
//   assets/creatures/<name>/<look>/<action>-<frame>.png   frames numbered from 1
//   assets/arenas/<volcano|lagoon|forest|canyon>.png
//   assets/manifest.json                                    names, display names, frame counts, element/path map
//
// Placeholders are clearly labelled flat shapes (soft ellipses + text), not pixel art. No dependencies: a tiny PNG
// encoder (node:zlib) and a 5x7 bitmap font are included below.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// ---- content ---------------------------------------------------------------------------------------------------

const ELEMENTS = ["Fire", "Grass", "Earth", "Water"];
const PATHS = ["attack", "endurance"];
const LOOKS = ["plain", "radiant", "scarred"];
const ACTIONS = {
  idle: { frames: 3, fps: 4, loop: true },
  attack: { frames: 8, fps: 12, loop: false },
  hit: { frames: 2, fps: 8, loop: false },
};
const FRAME = { width: 256, height: 256 };

const CREATURES = [
  { name: "hunchling", displayName: "Hunchling", element: null, path: null, looks: ["plain"] },
  { name: "embermoth", displayName: "Embermoth", element: 0, path: "attack", looks: LOOKS },
  { name: "magmaback", displayName: "Magmaback", element: 0, path: "endurance", looks: LOOKS },
  { name: "thornspring", displayName: "Thornspring", element: 1, path: "attack", looks: LOOKS },
  { name: "fungolem", displayName: "Fungolem", element: 1, path: "endurance", looks: LOOKS },
  { name: "quartzram", displayName: "Quartzram", element: 2, path: "attack", looks: LOOKS },
  { name: "geodillo", displayName: "Geodillo", element: 2, path: "endurance", looks: LOOKS },
  { name: "riptide", displayName: "Riptide", element: 3, path: "attack", looks: LOOKS },
  { name: "shellwhale", displayName: "Shellwhale", element: 3, path: "endurance", looks: LOOKS },
];

const ARENAS = [
  { element: 0, name: "volcano", displayName: "Volcano", sky: [74, 40, 48], ground: [92, 58, 46], hills: [[150, 70, 52], [205, 92, 60]], sun: [255, 140, 70] },
  { element: 1, name: "forest", displayName: "Forest", sky: [196, 226, 200], ground: [92, 140, 82], hills: [[70, 120, 70], [120, 170, 100]], sun: [250, 240, 190] },
  { element: 2, name: "canyon", displayName: "Canyon", sky: [242, 214, 170], ground: [176, 120, 76], hills: [[200, 130, 80], [160, 100, 64]], sun: [255, 236, 200] },
  { element: 3, name: "lagoon", displayName: "Lagoon", sky: [190, 224, 244], ground: [64, 140, 190], hills: [[90, 170, 210], [232, 214, 170]], sun: [255, 250, 220] },
];

const ELEMENT_COLOR = [[232, 116, 79], [109, 190, 106], [194, 154, 91], [79, 159, 224]];
const HATCHLING_COLOR = [185, 167, 217];
const INK = [43, 43, 51];

// ---- tiny raster -----------------------------------------------------------------------------------------------

class Canvas {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = new Uint8ClampedArray(w * h * 4);
  }
  blend(x, y, [r, g, b], a) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4;
    const da = this.px[i + 3] / 255;
    const oa = a + da * (1 - a);
    if (oa <= 0) return;
    this.px[i] = (r * a + this.px[i] * da * (1 - a)) / oa;
    this.px[i + 1] = (g * a + this.px[i + 1] * da * (1 - a)) / oa;
    this.px[i + 2] = (b * a + this.px[i + 2] * da * (1 - a)) / oa;
    this.px[i + 3] = oa * 255;
  }
  rect(x0, y0, w, h, color, a = 1) {
    for (let y = Math.max(0, y0 | 0); y < Math.min(this.h, y0 + h); y++)
      for (let x = Math.max(0, x0 | 0); x < Math.min(this.w, x0 + w); x++) this.blend(x, y, color, a);
  }
  /** Anti-aliased ellipse (4x4 supersampling at the edge). */
  ellipse(cx, cy, rx, ry, color, a = 1) {
    const inside = (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
    for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
      for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++) {
        let n = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) n++;
        if (n) this.blend(x, y, color, (a * n) / 16);
      }
    }
  }
  pill(cx, cy, w, h, color, a = 1) {
    const r = h / 2;
    this.rect(Math.round(cx - w / 2 + r), Math.round(cy - r), Math.round(w - 2 * r), Math.round(h), color, a);
    this.ellipse(cx - w / 2 + r, cy, r, r, color, a);
    this.ellipse(cx + w / 2 - r, cy, r, r, color, a);
  }
  text(str, cx, cy, scale, color) {
    const s = str.toUpperCase();
    const width = s.length * 6 * scale - scale;
    let x = Math.round(cx - width / 2);
    const y = Math.round(cy - (7 * scale) / 2);
    for (const ch of s) {
      const g = FONT[ch] ?? FONT["?"];
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 5; col++) if (g[row][col] === "1") this.rect(x + col * scale, y + row * scale, scale, scale, color);
      x += 6 * scale;
    }
    return width;
  }
  label(str, cx, cy, scale) {
    const w = str.length * 6 * scale + 7 * scale + 16;
    this.pill(cx, cy, w, 7 * scale + 12, [255, 255, 255], 0.88);
    this.text(str, cx, cy, scale, INK);
  }
  png() {
    const raw = Buffer.alloc((this.w * 4 + 1) * this.h);
    for (let y = 0; y < this.h; y++) {
      raw[y * (this.w * 4 + 1)] = 0;
      Buffer.from(this.px.buffer, y * this.w * 4, this.w * 4).copy(raw, y * (this.w * 4 + 1) + 1);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.w, 0);
    ihdr.writeUInt32BE(this.h, 4);
    ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw, { level: 9 })),
      chunk("IEND", Buffer.alloc(0)),
    ]);
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// 5x7 font: each glyph is 7 rows of 5 bits.
const F = (s) => s.split(" ");
const FONT = {
  A: F("01110 10001 10001 11111 10001 10001 10001"), B: F("11110 10001 10001 11110 10001 10001 11110"),
  C: F("01110 10001 10000 10000 10000 10001 01110"), D: F("11110 10001 10001 10001 10001 10001 11110"),
  E: F("11111 10000 10000 11110 10000 10000 11111"), F: F("11111 10000 10000 11110 10000 10000 10000"),
  G: F("01110 10001 10000 10111 10001 10001 01111"), H: F("10001 10001 10001 11111 10001 10001 10001"),
  I: F("01110 00100 00100 00100 00100 00100 01110"), J: F("00111 00010 00010 00010 00010 10010 01100"),
  K: F("10001 10010 10100 11000 10100 10010 10001"), L: F("10000 10000 10000 10000 10000 10000 11111"),
  M: F("10001 11011 10101 10101 10001 10001 10001"), N: F("10001 10001 11001 10101 10011 10001 10001"),
  O: F("01110 10001 10001 10001 10001 10001 01110"), P: F("11110 10001 10001 11110 10000 10000 10000"),
  Q: F("01110 10001 10001 10001 10101 10010 01101"), R: F("11110 10001 10001 11110 10100 10010 10001"),
  S: F("01111 10000 10000 01110 00001 00001 11110"), T: F("11111 00100 00100 00100 00100 00100 00100"),
  U: F("10001 10001 10001 10001 10001 10001 01110"), V: F("10001 10001 10001 10001 10001 01010 00100"),
  W: F("10001 10001 10001 10101 10101 10101 01010"), X: F("10001 10001 01010 00100 01010 10001 10001"),
  Y: F("10001 10001 01010 00100 00100 00100 00100"), Z: F("11111 00001 00010 00100 01000 10000 11111"),
  0: F("01110 10001 10011 10101 11001 10001 01110"), 1: F("00100 01100 00100 00100 00100 00100 01110"),
  2: F("01110 10001 00001 00010 00100 01000 11111"), 3: F("11110 00001 00001 01110 00001 00001 11110"),
  4: F("00010 00110 01010 10010 11111 00010 00010"), 5: F("11111 10000 11110 00001 00001 10001 01110"),
  6: F("00110 01000 10000 11110 10001 10001 01110"), 7: F("11111 00001 00010 00100 01000 01000 01000"),
  8: F("01110 10001 10001 01110 10001 10001 01110"), 9: F("01110 10001 10001 01111 00001 00010 01100"),
  " ": F("00000 00000 00000 00000 00000 00000 00000"), "/": F("00001 00010 00010 00100 01000 01000 10000"),
  "-": F("00000 00000 00000 11111 00000 00000 00000"), ".": F("00000 00000 00000 00000 00000 01100 01100"),
  "(": F("00010 00100 01000 01000 01000 00100 00010"), ")": F("01000 00100 00010 00010 00010 00100 01000"),
  "?": F("01110 10001 00001 00010 00100 00000 00100"),
};

const mix = (c, d, t) => c.map((v, i) => Math.round(v + (d[i] - v) * t));

// ---- creature frames -------------------------------------------------------------------------------------------

const MOTION = {
  idle: [{ dx: 0, dy: 0 }, { dx: 0, dy: -5 }, { dx: 0, dy: -2 }],
  attack: [
    { dx: 0, dy: 0 }, { dx: -8, dy: 2 }, { dx: -14, dy: 4 }, { dx: -6, dy: -4 },
    { dx: 18, dy: -8 }, { dx: 34, dy: -4 }, { dx: 20, dy: 0 }, { dx: 6, dy: 0 },
  ],
  hit: [{ dx: -16, dy: 0, flash: 0.55 }, { dx: -6, dy: 0, flash: 0.2 }],
};

function creatureFrame(c, look, action, frame, frames) {
  const cv = new Canvas(FRAME.width, FRAME.height);
  const m = MOTION[action][frame - 1] ?? { dx: 0, dy: 0 };
  let base = c.element === null ? HATCHLING_COLOR : ELEMENT_COLOR[c.element];
  if (look === "radiant") base = mix(base, [255, 245, 200], 0.35);
  if (look === "scarred") base = mix(base, [40, 30, 40], 0.3);
  if (m.flash) base = mix(base, [255, 255, 255], m.flash);
  const dark = mix(base, [20, 20, 30], 0.35);
  const cx = 128 + m.dx;
  const cy = 140 + m.dy;
  const attack = c.path === "attack";
  const rx = c.element === null ? 54 : attack ? 58 : 80;
  const ry = c.element === null ? 50 : attack ? 70 : 56;

  cv.ellipse(128 + m.dx * 0.5, 214, rx * 0.95, 12, [0, 0, 0], 0.18); // shadow
  if (look === "radiant") cv.ellipse(cx, cy, rx + 14, ry + 14, [255, 214, 90], 0.45);
  if (!attack && c.element !== null) cv.ellipse(cx - 10, cy - 18, rx * 0.8, ry * 0.75, dark); // shell / back
  if (attack) {
    cv.ellipse(cx + 22, cy - ry + 6, 12, 26, dark); // crest
    cv.ellipse(cx - 18, cy - ry + 12, 10, 20, dark);
  }
  cv.ellipse(cx, cy, rx, ry, base); // body
  cv.ellipse(cx - rx * 0.25, cy - ry * 0.35, rx * 0.35, ry * 0.22, [255, 255, 255], 0.18); // soft highlight
  if (look === "scarred") {
    for (let k = 0; k < 7; k++) cv.ellipse(cx - 28 + k * 8, cy - 18 + k * 6, 5, 4, [60, 30, 36], 0.85);
  }
  const ex = cx + rx * 0.3;
  const ey = cy - ry * 0.25;
  for (const off of [-16, 16]) {
    cv.ellipse(ex + off, ey, 11, 12, [255, 255, 255]);
    cv.ellipse(ex + off + 3, ey + 2, 5, 6, INK);
  }
  cv.label(c.displayName, 128, 22, 3);
  cv.label(`${look} ${action} ${frame}/${frames}`, 128, 238, 2);
  return cv.png();
}

// ---- arenas ----------------------------------------------------------------------------------------------------

function arenaImage(a) {
  const W = 960;
  const H = 540;
  const cv = new Canvas(W, H);
  for (let y = 0; y < H; y++) cv.rect(0, y, W, 1, mix(a.sky, [255, 255, 255], (y / H) * 0.25));
  cv.ellipse(760, 130, 60, 60, a.sun, 0.9);
  cv.ellipse(220, 400, 360, 170, a.hills[0]);
  cv.ellipse(720, 420, 420, 150, a.hills[1]);
  cv.rect(0, 400, W, H - 400, a.ground);
  cv.ellipse(480, 470, 380, 40, [0, 0, 0], 0.12); // battle floor
  cv.label(`${a.displayName} arena`, W / 2, 60, 5);
  cv.label("placeholder", W / 2, 120, 3);
  return cv.png();
}

// ---- write -----------------------------------------------------------------------------------------------------

function write(rel, buf) {
  const file = join(ROOT, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
}

let count = 0;
for (const c of CREATURES) {
  for (const look of c.looks) {
    for (const [action, spec] of Object.entries(ACTIONS)) {
      for (let f = 1; f <= spec.frames; f++) {
        write(`creatures/${c.name}/${look}/${action}-${f}.png`, creatureFrame(c, look, action, f, spec.frames));
        count++;
      }
    }
  }
}
for (const a of ARENAS) {
  write(`arenas/${a.name}.png`, arenaImage(a));
  count++;
}

const manifest = {
  version: 1,
  placeholder: true,
  layout: {
    creatureFrame: "creatures/{name}/{look}/{action}-{frame}.png",
    arena: "arenas/{name}.png",
    framesStartAt: 1,
  },
  frameSize: FRAME,
  elements: ELEMENTS,
  paths: PATHS,
  looks: LOOKS,
  actions: Object.keys(ACTIONS),
  hatchling: "hunchling",
  creatures: Object.fromEntries(
    CREATURES.map((c) => [
      c.name,
      {
        displayName: c.displayName,
        element: c.element,
        path: c.path,
        looks: c.looks,
        actions: ACTIONS,
      },
    ]),
  ),
  byElementPath: Object.fromEntries(
    ELEMENTS.map((_, e) => [String(e), Object.fromEntries(PATHS.map((p) => [p, CREATURES.find((c) => c.element === e && c.path === p).name]))]),
  ),
  arenas: Object.fromEntries(ARENAS.map((a) => [String(a.element), { name: a.name, displayName: a.displayName, file: `arenas/${a.name}.png` }])),
};
write("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(`wrote ${count} images and manifest.json to ${ROOT}`);
