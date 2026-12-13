#!/usr/bin/env node
// Prepares the drawn scenes (opaque backdrops) for the web app.
//
//   node prepare-scenes.mjs --src "<raw art folder>/scenes" --out "<repo>/assets/scenes"
//
// Every `<name>.png` is scaled to its target size (a 16:9 scene to 1920x1080, a 9:16 one to 1080x1920) and written as
// `<name>.webp` (like the arenas). A `<name>.json` layout next to it (the village: per building x, base and width as
// fractions of the scene) is copied with `image` set to the WebP file. Deterministic: same inputs and same sharp version
// give the same bytes. The output folder is replaced on every run.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";

/** WebP quality of the scenes (opaque painted backdrops, checked by eye at 1920 px). */
const QUALITY = 82;
const LANDSCAPE = { width: 1920, height: 1080 };
const PORTRAIT = { width: 1080, height: 1920 };

const { values: args } = parseArgs({ options: { src: { type: "string" }, out: { type: "string" } } });
if (!args.src || !args.out) {
  console.error('usage: node prepare-scenes.mjs --src "<raw art folder>/scenes" --out "<repo>/assets/scenes"');
  process.exit(2);
}
const SRC = resolve(args.src);
const OUT = resolve(args.out);
if (!existsSync(SRC)) throw new Error(`source folder not found: ${SRC}`);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// A layout `<name>.json` names its picture in `scene` (e.g. village.json -> "village-v2.png"); the picture is written
// as `<name>.webp`. Archived layouts (`<name>-v1.json`) and pictures no current layout uses are skipped; a picture
// without a layout of its own name (hall.png, lab.png) is written under its own name.
const files = readdirSync(SRC).sort();
const jobs = new Map(); // out name -> { png, layout }
for (const f of files) {
  if (!f.endsWith(".json") || /-v\d+\.json$/.test(f)) continue;
  const name = f.slice(0, -5);
  const raw = JSON.parse(readFileSync(join(SRC, f), "utf8"));
  const png = typeof raw.scene === "string" && existsSync(join(SRC, raw.scene)) ? raw.scene : `${name}.png`;
  if (existsSync(join(SRC, png))) jobs.set(name, { png, layout: raw });
}
const used = new Set([...jobs.values()].map((j) => j.png));
for (const f of files) {
  if (!f.endsWith(".png")) continue;
  const name = f.slice(0, -4);
  if (used.has(f) || jobs.has(name) || /-v\d+$/.test(name)) continue;
  jobs.set(name, { png: f, layout: null });
}

let total = 0;
for (const [name, { png, layout }] of [...jobs].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const meta = await sharp(join(SRC, png)).metadata();
  const size = meta.height > meta.width ? PORTRAIT : LANDSCAPE;
  const buf = await sharp(join(SRC, png))
    .removeAlpha()
    .resize(size.width, size.height, { fit: "fill", kernel: "lanczos3" })
    .webp({ quality: QUALITY, effort: 6, smartSubsample: true })
    .toBuffer();
  writeFileSync(join(OUT, `${name}.webp`), buf);
  total += buf.length;
  console.log(`${name}.webp <- ${png} ${size.width}x${size.height} ${(buf.length / 1024).toFixed(0)} KiB`);
  if (layout) {
    const out = { ...layout, image: `${name}.webp`, size: [size.width, size.height] };
    writeFileSync(join(OUT, `${name}.json`), JSON.stringify(out, null, 2) + "\n");
  }
}
console.log(`total ${(total / 1024).toFixed(0)} KiB`);
