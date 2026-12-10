import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Place } from "../game/model/scene";
import { buildingBoxes, parseVillageLayout, STANDIN_LAYOUT, type BuildingArt, type VillageLayout } from "./village";
import type { UiManifest } from "./ui";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));
const ui = JSON.parse(readFileSync(`${ASSETS}ui/ui.json`, "utf8")) as UiManifest;
const PART: Record<Place, string> = { nest: "building-nest", arena: "building-arena", lab: "building-lab", notes: "building-notes", hall: "building-hall", rankedGate: "building-ranked-locked" };
const art = Object.fromEntries(Object.entries(PART).map(([p, n]) => [p, ui.parts[n] as unknown as BuildingArt])) as Record<Place, BuildingArt>;

function layout(portrait: boolean): VillageLayout {
  const raw = JSON.parse(readFileSync(`${ASSETS}scenes/${portrait ? "village-portrait" : "village"}.json`, "utf8")) as unknown;
  return parseVillageLayout(raw, STANDIN_LAYOUT[portrait ? "portrait" : "landscape"]);
}

describe("village layout (assets/scenes/village*.json)", () => {
  for (const [label, portrait, aspect] of [
    ["landscape (16:9)", false, 16 / 9],
    ["portrait (9:16)", true, 9 / 16],
  ] as const) {
    it(`no two place boxes (building + sign) overlap, and every gap is at least ~3% of the scene width: ${label}`, () => {
      const l = layout(portrait);
      const names = Object.keys(l) as Place[];
      expect(names).toHaveLength(6);
      const bad: string[] = [];
      for (let i = 0; i < names.length; i++)
        for (let j = i + 1; j < names.length; j++) {
          const a = l[names[i]!].box!;
          const b = l[names[j]!].box!;
          expect(a, names[i]).toBeDefined();
          // separation along x (percent of the width) or along y (converted to percent of the width)
          const gx = Math.max(b.left - a.right, a.left - b.right);
          const gy = (Math.max(b.top - a.bottom, a.top - b.bottom)) / aspect;
          if (Math.max(gx, gy) < 2.9) bad.push(`${names[i]}/${names[j]} gap ${Math.max(gx, gy).toFixed(2)}%`);
        }
      expect(bad).toEqual([]);
    });

    it(`each building as drawn (its opaque pixels) and its sign stay inside the place's box: ${label}`, () => {
      const l = layout(portrait);
      const boxes = buildingBoxes(l, art, aspect);
      const signRatio = 166 / 360;
      for (const p of Object.keys(l) as Place[]) {
        const box = l[p].box!;
        const b = boxes[p]!;
        const tol = 0.6;
        expect(b.left, p).toBeGreaterThanOrEqual(box.left - tol);
        expect(b.left + b.width, p).toBeLessThanOrEqual(box.right + tol);
        // the artist's box is measured without the part's 28 px padding, the page draws the padded part with its bottom
        // edge on the foot point: the roof's very tip sits one padding (28/696 of the drawn width) above the box
        expect(b.top, p).toBeGreaterThanOrEqual(box.top - (l[p].width * aspect * 28) / 696 - tol);
        const s = l[p].sign!;
        expect(s, p).toBeDefined();
        expect(s.x - s.width / 2, p).toBeGreaterThanOrEqual(box.left - tol);
        expect(s.x + s.width / 2, p).toBeLessThanOrEqual(box.right + tol);
        expect(s.top + s.width * aspect * signRatio, p).toBeLessThanOrEqual(box.bottom + tol);
      }
      expect(l.rankedGate.ribbon).toBeDefined();
    });
  }

  it("the open Ranked gate (drawn when a season vault is configured) has the locked gate's canvas and stays inside its box", () => {
    const open = ui.parts["building-ranked"] as unknown as BuildingArt;
    const locked = ui.parts["building-ranked-locked"] as unknown as BuildingArt;
    expect(open).toBeDefined();
    expect(ui.parts["building-ranked-hover"]).toBeDefined();
    expect([open.width, open.height]).toEqual([locked.width, locked.height]);
    for (const [portrait, aspect] of [
      [false, 16 / 9],
      [true, 9 / 16],
    ] as const) {
      const l = layout(portrait);
      const b = buildingBoxes(l, { ...art, rankedGate: open }, aspect).rankedGate!;
      const box = l.rankedGate.box!;
      const tol = 0.6;
      expect(b.left).toBeGreaterThanOrEqual(box.left - tol);
      expect(b.left + b.width).toBeLessThanOrEqual(box.right + tol);
      expect(b.top).toBeGreaterThanOrEqual(box.top - (l.rankedGate.width * aspect * 28) / 696 - tol);
    }
  });

  it("the stand-in layout is the JSON's (nothing moves while it loads)", () => {
    for (const portrait of [false, true]) {
      const l = layout(portrait);
      const s = STANDIN_LAYOUT[portrait ? "portrait" : "landscape"];
      for (const p of Object.keys(s) as Place[]) for (const k of ["x", "y", "width"] as const) expect(l[p][k], p + k).toBeCloseTo(s[p][k], 6);
    }
  });
});
