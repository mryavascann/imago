import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_SAFE, fitFont, insetsToCss, PARCHMENT_PARTS, pickSheet, safeInsets, STAND_IN_ASPECT } from "./parchment";
import { PLANNED_PARTS, SCREEN_PARTS, STAGE_PARTS, type UiManifest } from "./ui";

const part = (width: number, height: number, extra: Record<string, unknown> = {}) => ({ file: "ui/x.png", width, height, ...extra });
const ui = (parts: UiManifest["parts"]): UiManifest => ({ version: 1, parts });

describe("parchment sheet", () => {
  it("uses the CSS stand-in while the sheet is not drawn (or ui.json is not loaded), 3:2 landscape and 3:4 portrait", () => {
    expect(pickSheet(null, false)).toEqual({ part: null, aspect: STAND_IN_ASPECT.landscape, insets: DEFAULT_SAFE, portrait: false });
    expect(pickSheet(ui({}), true)).toEqual({ part: null, aspect: STAND_IN_ASPECT.portrait, insets: DEFAULT_SAFE, portrait: true });
    expect(STAND_IN_ASPECT.landscape).toBeCloseTo(3 / 2);
    expect(STAND_IN_ASPECT.portrait).toBeCloseTo(3 / 4);
  });

  it("uses the drawn landscape sheet on wide screens and the portrait sheet on portrait phones, at the drawing's own aspect", () => {
    const m = ui({ parchment: part(1500, 1000), "parchment-portrait": part(900, 1200) });
    expect(pickSheet(m, false)).toMatchObject({ part: "parchment", aspect: 1.5, portrait: false });
    expect(pickSheet(m, true)).toMatchObject({ part: "parchment-portrait", aspect: 0.75, portrait: true });
  });

  it("never squeezes the landscape drawing onto a portrait phone: without the portrait sheet the stand-in shows", () => {
    const m = ui({ parchment: part(1500, 1000) });
    expect(pickSheet(m, true)).toMatchObject({ part: null, aspect: STAND_IN_ASPECT.portrait });
    expect(pickSheet(ui({ "parchment-portrait": part(900, 1200) }), false)).toMatchObject({ part: null, aspect: STAND_IN_ASPECT.landscape });
  });

  it("takes the drawing's safe box, else the default padding (11 % left/right, 14 % top/bottom)", () => {
    expect(DEFAULT_SAFE).toEqual({ left: 0.11, top: 0.14, right: 0.11, bottom: 0.14 });
    const m = ui({ parchment: part(1500, 1000, { safe: [0.1, 0.12, 0.92, 0.85] }) });
    const s = pickSheet(m, false).insets;
    expect(s.left).toBeCloseTo(0.1);
    expect(s.top).toBeCloseTo(0.12);
    expect(s.right).toBeCloseTo(0.08);
    expect(s.bottom).toBeCloseTo(0.15);
    expect(pickSheet(ui({ parchment: part(1500, 1000) }), false).insets).toEqual(DEFAULT_SAFE);
  });

  it("reads a safe box given as edges [left, top, right, bottom], and ignores a broken one", () => {
    expect(safeInsets([0.2, 0.1, 0.8, 0.9])).toEqual({ left: 0.2, top: 0.1, right: expect.closeTo(0.2), bottom: expect.closeTo(0.1) });
    // given as insets instead (right < left): read as insets from each edge
    expect(safeInsets([0.12, 0.15, 0.1, 0.13])).toEqual({ left: 0.12, top: 0.15, right: 0.1, bottom: 0.13 });
    for (const bad of [undefined, null, "x", [0.1, 0.1, 0.9], [0.1, 0.1, 0.9, "a"], [-0.1, 0, 0.9, 0.9], [0.1, 0.1, 1.4, 0.9], [0.5, 0.5, 0.5, 0.5], [0.6, 0.1, 0.5, 0.9]])
      expect(safeInsets(bad)).toEqual(DEFAULT_SAFE);
  });

  it("writes the insets as CSS percentages of the sheet", () => {
    expect(insetsToCss(DEFAULT_SAFE)).toEqual({ top: "14%", right: "11%", bottom: "14%", left: "11%" });
  });

  it("is not part of the delivered or planned sets (missing parchment parts never fail the art tests)", () => {
    const known = new Set<string>([...STAGE_PARTS, ...SCREEN_PARTS, ...PLANNED_PARTS]);
    expect(PARCHMENT_PARTS.filter((p) => known.has(p))).toEqual([]);
    expect([...PARCHMENT_PARTS]).toEqual(["parchment", "parchment-portrait", "parchment-seal"]);
  });
});

describe("fitting the text to the sheet", () => {
  it("picks the largest size that fits, in half-pixel steps", () => {
    expect(fitFont(11, 21, (px) => px <= 16.3)).toBe(16);
    expect(fitFont(11, 21, () => true)).toBe(21);
    expect(fitFont(11, 21, (px) => px <= 11.4)).toBe(11);
  });

  it("returns the smallest size when nothing fits (the sheet then scrolls as a last resort)", () => {
    expect(fitFont(11, 21, () => false)).toBe(11);
  });

  it("measures only a handful of times", () => {
    let calls = 0;
    fitFont(11, 21, (px) => {
      calls++;
      return px < 14;
    });
    expect(calls).toBeLessThanOrEqual(7);
  });
});

describe("the drawn parchment (assets/ui/ui.json)", () => {
  const real = JSON.parse(readFileSync(fileURLToPath(new URL("../../../assets/ui/ui.json", import.meta.url)), "utf8")) as UiManifest;

  it("has the landscape sheet, the portrait sheet and the seal", () => {
    for (const n of PARCHMENT_PARTS) expect(real.parts[n], n).toBeDefined();
    expect(real.parts.parchment!.width / real.parts.parchment!.height).toBeGreaterThan(1.4);
    expect(real.parts["parchment-portrait"]!.width / real.parts["parchment-portrait"]!.height).toBeLessThan(0.8);
  });

  it("gives each sheet its own clean writing box: at least 75% of the width and of the height", () => {
    for (const portrait of [false, true]) {
      const s = pickSheet(real, portrait);
      expect(s.part).toBe(portrait ? "parchment-portrait" : "parchment");
      expect(s.insets).not.toEqual(DEFAULT_SAFE);
      expect(1 - s.insets.left - s.insets.right).toBeGreaterThan(0.75);
      expect(1 - s.insets.top - s.insets.bottom).toBeGreaterThan(0.75);
      for (const v of Object.values(s.insets)) expect(v).toBeGreaterThan(0.05);
    }
  });
});
