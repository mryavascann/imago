import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BODIES, bodyOf, mirrored } from "./bodies";
import type { ArtManifest } from "./manifest";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));
const manifest = JSON.parse(readFileSync(`${ASSETS}manifest.json`, "utf8")) as ArtManifest;

/** Alpha of an 8-bit, non-interlaced PNG (palette or RGBA), row-major. */
function pngAlpha(file: string): { width: number; height: number; alpha: Uint8Array } {
  const b = readFileSync(file);
  const [width, height] = [b.readUInt32BE(16), b.readUInt32BE(20)];
  const [depth, type, interlace] = [b[24], b[25], b[28]];
  if (depth !== 8 || interlace !== 0 || (type !== 3 && type !== 6)) throw new Error(`${file}: PNG kind not read here`);
  let trns: Buffer = Buffer.alloc(0);
  const idat: Buffer[] = [];
  for (let p = 8; p < b.length; ) {
    const len = b.readUInt32BE(p);
    const kind = b.toString("latin1", p + 4, p + 8);
    const data = b.subarray(p + 8, p + 8 + len);
    if (kind === "tRNS") trns = data;
    if (kind === "IDAT") idat.push(data);
    p += 12 + len;
  }
  const bpp = type === 3 ? 1 : 4;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const at = y * stride + i;
      const left = i >= bpp ? px[at - bpp]! : 0;
      const up = y ? px[at - stride]! : 0;
      const corner = y && i >= bpp ? px[at - stride - bpp]! : 0;
      const p = left + up - corner;
      const [a, u, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      const guess = [0, left, up, (left + up) >> 1, a <= u && a <= c ? left : u <= c ? up : corner][filter]!;
      px[at] = raw[y * (stride + 1) + 1 + i]! + guess;
    }
  }
  return { width, height, alpha: Uint8Array.from({ length: width * height }, (_, i) => (type === 3 ? (trns[px[i]!] ?? 255) : px[i * 4 + 3]!)) };
}

describe("the visible bodies (bodies.json)", () => {
  it("match the stills pixel for pixel, for every look of every creature and nothing else", () => {
    const keys: string[] = [];
    for (const [name, c] of Object.entries(manifest.creatures))
      for (const [look, spec] of Object.entries(c.looks)) {
        const { width, height, alpha } = pngAlpha(ASSETS + spec!.still);
        expect({ width, height }).toEqual(manifest.frameSize);
        const b = { left: width, top: height, right: 0, bottom: 0, area: 0 };
        alpha.forEach((v, i) => {
          if (v < 128) return;
          b.area++;
          const [x, y] = [i % width, Math.floor(i / width)];
          b.left = Math.min(b.left, x);
          b.right = Math.max(b.right, x + 1);
          b.top = Math.min(b.top, y);
          b.bottom = Math.max(b.bottom, y + 1);
        });
        keys.push(`${name}/${look}`);
        expect(BODIES[`${name}/${look}`], `${name}/${look}`).toEqual(b);
      }
    expect(Object.keys(BODIES).sort()).toEqual(keys.sort());
  });

  it("a mirrored body keeps its size and swaps its margins; a look that is not drawn shows plain", () => {
    const b = bodyOf(manifest, { kind: "hatchling" }, "radiant");
    expect(b).toEqual(BODIES["hunchling/plain"]);
    const m = mirrored(b, 640);
    expect(m.right - m.left).toBe(b.right - b.left);
    expect(m.left).toBe(640 - b.right);
  });
});
