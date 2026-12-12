import { describe, expect, it } from "vitest";
import { critPlace, numberHalfEm } from "./critPlace";

/** The value in cqw of a CSS length made of cqw, px, calc, min and max, on a stage `px` wide. */
const value = (css: string, px: number): number =>
  Function("min", "max", `return ${css.replaceAll("calc", "").replace(/([\d.]+)px/g, (_, v) => String((Number(v) * 100) / px)).replaceAll("cqw", "")}`)(Math.min, Math.max) as number;

const LABELS = [...Array.from({ length: 40 }, (_, i) => String(i)), ...Array.from({ length: 40 }, (_, i) => `${i}–${i + 1}`)];

describe("the CRIT! sticker beside the damage number", () => {
  it("never overlaps it and stays on the stage: one and two digits, ranges, both sides, wide and narrow stages", () => {
    // number centre and font (cqw) as on the stage: the own creature (left, near) and the rival (right, far)
    for (const [cx, sticker] of [[36, 20], [74.5, 16], [90, 16]] as const)
      for (const px of [280, 343, 900, 1366])
        for (const label of LABELS) {
          const font = "max(24px, 8.6cqw)";
          const p = critPlace({ label, cx, font, sticker });
          const right = value(p.number, px) + numberHalfEm(label) * value(font, px);
          const left = value(p.sticker, px);
          expect(left, `${label} at ${cx}, ${px}px`).toBeGreaterThan(right);
          expect(left + sticker).toBeLessThanOrEqual(99.001);
          expect(value(p.number, px)).toBeLessThanOrEqual(cx);
        }
  });

  it("leaves the number where it is when there is room", () => {
    expect(value(critPlace({ label: "20–21", cx: 36, font: "8.6cqw", sticker: 20 }).number, 900)).toBe(36);
  });

  it("a range is wider than its numbers", () => {
    expect(numberHalfEm("20–21")).toBeGreaterThan(numberHalfEm("20") + numberHalfEm("21"));
  });
});
