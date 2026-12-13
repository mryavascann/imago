#!/usr/bin/env node
// Prepares the entry screen's intro clip (the short film before "Enter the village") for the web app.
//
//   node prepare-intro.mjs --src "<raw art folder>/intro" --out "<repo>/assets/intro"
//
// Reads `<src>/intro.json` (per orientation: `file`, `poster`, `end`, `button`, `egg`, `title_zone`, sizes and
// timings), copies the two clips as they are (H.264 with the clip's own sound, AAC), writes the first frame (`poster`) and the last
// frame (`end`) as WebP, and writes `assets/intro/intro.json` in the shape the app reads (game/model/entry.ts):
// `video`, `poster`, `end`, `button` and `egg` as fractions of the frame, plus `size`, `seconds` and `title`
// (the clean zone for the game's name, [left, top, right, bottom]). A file the source manifest names but that is
// missing stops the run. Deterministic: same inputs and same sharp version give the same bytes. The output folder
// is replaced on every run.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";

/** WebP quality of the two stills (painted frames, checked by eye at full size). */
const QUALITY = 82;

const { values: args } = parseArgs({ options: { src: { type: "string" }, out: { type: "string" } } });
if (!args.src || !args.out) {
  console.error('usage: node prepare-intro.mjs --src "<raw art folder>/intro" --out "<repo>/assets/intro"');
  process.exit(2);
}
const SRC = resolve(args.src);
const OUT = resolve(args.out);
const need = (f) => {
  const p = join(SRC, f);
  if (!existsSync(p)) throw new Error(`missing file: ${p}`);
  return p;
};

const raw = JSON.parse(readFileSync(need("intro.json"), "utf8"));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let total = 0;
const out = {
  note: "The entry screen's clip. Fractions of the frame: button and egg are [x, y] centres, title is [left, top, right, bottom]. The clips carry their own sound and no lettering; the picture is the game's own village scene without its signs, and the last frame is that scene with the cracked egg.",
};
for (const key of ["landscape", "portrait"]) {
  const e = raw[key];
  if (!e) throw new Error(`intro.json has no "${key}" entry`);
  const video = `intro-${key}.mp4`;
  copyFileSync(need(e.file), join(OUT, video));
  const stills = {};
  for (const kind of ["poster", "end"]) {
    const name = `intro-${key}-${kind}.webp`;
    const buf = await sharp(need(e[kind])).webp({ quality: QUALITY, effort: 6, smartSubsample: true }).toBuffer();
    writeFileSync(join(OUT, name), buf);
    stills[kind] = name;
    total += buf.length;
    console.log(`${name.padEnd(30)} ${(buf.length / 1024).toFixed(0).padStart(5)} KB`);
  }
  const bytes = statSync(join(OUT, video)).size;
  total += bytes;
  console.log(`${video.padEnd(30)} ${(bytes / 1024).toFixed(0).padStart(5)} KB`);
  out[key] = { video, poster: stills.poster, end: stills.end, size: e.size, seconds: e.seconds, button: e.button, egg: e.egg, title: e.title_zone };
}
writeFileSync(join(OUT, "intro.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`total ${(total / 1024).toFixed(0)} KB (+ intro.json)`);
