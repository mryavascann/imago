#!/usr/bin/env node
// Measures the visible body of every look still (the image Setup's face-off shows): the bounding box of the opaque
// pixels (alpha >= 128), in pixels of the 640 x 512 frame, and how many they are (`area`). The face-off lays creatures out by these boxes, not by the
// frame, whose empty margins differ per creature. Re-run after the stills change; bodies.test.ts checks the table.
//
//   node tools/art/measure-bodies.mjs        (writes web/src/art/bodies.json)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ALPHA_SOLID = 128;

const manifest = JSON.parse(readFileSync(join(ROOT, "assets/manifest.json"), "utf8"));
const rows = [];
for (const [name, c] of Object.entries(manifest.creatures)) {
  for (const [look, spec] of Object.entries(c.looks)) {
    const { data, info } = await sharp(join(ROOT, "assets", spec.still)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let [left, top, right, bottom] = [info.width, info.height, 0, 0];
    let area = 0;
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width; x++)
        if (data[(y * info.width + x) * 4 + 3] >= ALPHA_SOLID) {
          area++;
          left = Math.min(left, x);
          right = Math.max(right, x + 1);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y + 1);
        }
    rows.push(`  ${JSON.stringify(`${name}/${look}`)}: { "left": ${left}, "top": ${top}, "right": ${right}, "bottom": ${bottom}, "area": ${area} }`);
  }
}
writeFileSync(join(ROOT, "web/src/art/bodies.json"), `{\n${rows.join(",\n")}\n}\n`);
console.log(`${rows.length} bodies measured`);
