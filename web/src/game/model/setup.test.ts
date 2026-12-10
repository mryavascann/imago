import { isValidSetup, VALID_SETUPS } from "@imago/rules";
import { describe, expect, it } from "vitest";
import { GameError } from "../gameError";
import { BUDGET, DEFAULT_STATS, MAX_STAT, maxFor, pointsLeft, sealSetup, setStat, setupProblems, type Stats } from "./setup";

describe("setup sliders", () => {
  it("start valid and clamp every move to 0..8 and the 16-point budget", () => {
    expect(pointsLeft(DEFAULT_STATS)).toBe(0);
    let s: Stats = [0, 0, 0, 0];
    s = setStat(s, 0, 12);
    expect(s[0]).toBe(MAX_STAT);
    s = setStat(s, 1, 99);
    expect(s).toEqual([8, 8, 0, 0]);
    s = setStat(s, 2, 5); // no points left
    expect(s[2]).toBe(0);
    s = setStat(s, 0, -3);
    expect(s[0]).toBe(0);
    s = setStat(s, 3, 2.6);
    expect(s[3]).toBe(3);
    expect(setStat([4, 4, 4, 4], 0, Number.NaN)[0]).toBe(0);
  });

  it("never lets the total pass the budget, whatever the order of moves", () => {
    let s: Stats = [0, 0, 0, 0];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let k = 0; k < 2000; k++) {
      const i = Math.floor(rnd() * 4);
      s = setStat(s, i, Math.floor(rnd() * 20) - 5);
      expect(s.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(BUDGET);
      expect(s.every((x) => x >= 0 && x <= MAX_STAT && Number.isInteger(x))).toBe(true);
      expect(maxFor(s, i)).toBeGreaterThanOrEqual(s[i]!);
    }
  });

  it("explains what is missing", () => {
    expect(setupProblems([4, 4, 4, 3], 0)).toEqual(["Spread 1 more point."]);
    expect(setupProblems([4, 4, 4, 4], -1)).toEqual(["Pick a focus."]);
    expect(setupProblems([4, 4, 4, 4], 2)).toEqual([]);
  });
});

describe("submit path (sealSetup)", () => {
  it("accepts every valid setup with every focus", () => {
    for (const s of VALID_SETUPS) for (let f = 0; f < 4; f++) expect(sealSetup([...s], f)).toEqual([...s, f]);
  });

  it("refuses everything isValidSetup rejects (exhaustive over -1..9 per stat, focus -1..4)", () => {
    let refused = 0;
    for (let p = -1; p <= 9; p++)
      for (let a = -1; a <= 9; a++)
        for (let s = -1; s <= 9; s++)
          for (let v = -1; v <= 9; v++)
            for (let f = -1; f <= 4; f++) {
              if (isValidSetup([p, a, s, v], f)) continue;
              refused++;
              expect(() => sealSetup([p, a, s, v], f)).toThrow(GameError);
            }
    expect(refused).toBeGreaterThan(80_000);
    // ~88 000 throws take 3-5 s; the default 5 s timeout made it flaky on a busy machine
  }, 30_000);

  it("also refuses byte-wrapped and non-integer inputs the rule would read as valid", () => {
    expect(isValidSetup([264, 4, 4, 0], 0)).toBe(true); // 264 wraps to 8 in a byte
    expect(() => sealSetup([264, 4, 4, 0], 0)).toThrow(GameError);
    expect(() => sealSetup([4, 4, 4, 4], 256)).toThrow(GameError);
    expect(() => sealSetup([4.5, 3.5, 4, 4], 0)).toThrow(GameError);
    expect(() => sealSetup([4, 4, 4, 4, 0], 0)).toThrow(GameError);
    expect(() => sealSetup([4, 4, 4], 0)).toThrow(GameError);
    expect(() => sealSetup([Number.NaN, 4, 4, 4], 0)).toThrow(GameError);
  });
});
