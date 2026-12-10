import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { covers, decodeMask, hitTest, maskAt, overlap, type HitMask, type HitTarget } from "./hit";
import type { UiManifest } from "./ui";

/** A mask from rows of "#" (solid) and "." (clear). */
function grid(rows: string[]): HitMask {
  const cols = rows[0]!.length;
  const bits = new Uint8Array(Math.ceil((cols * rows.length) / 8));
  rows.forEach((r, y) => [...r].forEach((ch, x) => ch === "#" && (bits[(y * cols + x) >> 3]! |= 0x80 >> ((y * cols + x) & 7))));
  return { cols, rows: rows.length, bits };
}

// a roof shape: clear corners at the top, solid below
const roof = grid(["..##..", ".####.", "######", "######"]);

describe("hit-testing by visible pixels", () => {
  it("reads the mask cell under a point and never outside [0, 1)", () => {
    expect(maskAt(roof, 0.05, 0.05)).toBe(false); // transparent corner
    expect(maskAt(roof, 0.5, 0.05)).toBe(true); // the roof's tip
    expect(maskAt(roof, 0.05, 0.9)).toBe(true);
    expect(maskAt(roof, -0.01, 0.9)).toBe(false);
    expect(maskAt(roof, 1, 0.9)).toBe(false);
  });

  it("a transparent corner of a front box lets the building behind win", () => {
    const back: HitTarget<string> = { id: "arena", rect: { left: 0, top: 0, width: 100, height: 100 }, mask: null, z: 1 };
    const front: HitTarget<string> = { id: "nest", rect: { left: 50, top: 50, width: 120, height: 80 }, mask: roof, z: 2 };
    // inside both boxes, but on the front part's clear top-left corner: the back one is hit
    expect(hitTest(55, 55, [front, back])).toBe("arena");
    // on the front part's solid body: the front one wins, whatever the list order
    expect(hitTest(90, 95, [back, front])).toBe("nest");
    expect(hitTest(90, 95, [front, back])).toBe("nest");
    // outside everything
    expect(hitTest(300, 300, [front, back])).toBeNull();
  });

  it("a sign above every building wins over the buildings and counts for its place", () => {
    const building: HitTarget<string> = { id: "nest", rect: { left: 0, top: 0, width: 100, height: 100 }, mask: grid(["##", "##"]), z: 5 };
    const sign: HitTarget<string> = { id: "arena", rect: { left: 20, top: 80, width: 40, height: 12 }, mask: null, z: 100 };
    expect(hitTest(30, 85, [building, sign])).toBe("arena");
    expect(hitTest(30, 50, [building, sign])).toBe("nest");
  });

  it("ignores empty rectangles", () => {
    expect(covers({ id: 1, rect: { left: 0, top: 0, width: 0, height: 10 }, mask: null, z: 0 }, 0, 0)).toBe(false);
  });

  it("measures box overlaps", () => {
    expect(overlap({ left: 0, top: 0, width: 10, height: 10 }, { left: 8, top: 5, width: 10, height: 10 })).toEqual([2, 5]);
    expect(overlap({ left: 0, top: 0, width: 10, height: 10 }, { left: 10, top: 0, width: 10, height: 10 })).toEqual([0, 0]);
  });

  it("decodes the building masks ui.json carries (solid in the middle, clear in the padded corners)", () => {
    const ui = JSON.parse(readFileSync(fileURLToPath(new URL("../../../assets/ui/ui.json", import.meta.url)), "utf8")) as UiManifest;
    for (const n of ["nest", "arena", "lab", "notes", "hall", "ranked-locked"]) {
      const m = decodeMask(ui.parts[`building-${n}`]!.mask);
      expect(m, n).not.toBeNull();
      expect(maskAt(m!, 0.5, 0.9), n).toBe(true); // the grass patch at the foot
      expect(maskAt(m!, 0.01, 0.01), n).toBe(false);
      expect(maskAt(m!, 0.99, 0.01), n).toBe(false);
    }
    expect(decodeMask(null)).toBeNull();
    expect(decodeMask({ cols: 8, rows: 8, bits: "AA==" })).toBeNull();
  });
});
