import { describe, expect, it } from "vitest";
import { parseDevArenaLink, parseWatchLink, watchHref } from "./deepLink";

const q = (s: string) => new URLSearchParams(s);

describe("parseWatchLink", () => {
  it("reads creature, battle and hold", () => {
    expect(parseWatchLink(q("creature=36&battle=3&hold=12"))).toEqual({ creature: 36, battle: 3, hold: 12 });
  });

  it("accepts the older `career` name and hold 0", () => {
    expect(parseWatchLink(q("career=18&battle=1&hold=0"))).toEqual({ creature: 18, battle: 1, hold: 0 });
    expect(parseWatchLink(q("creature=28&career=18"))).toEqual({ creature: 28, battle: null, hold: null });
  });

  it("an empty query opens the showcase", () => {
    expect(parseWatchLink(q(""))).toEqual({ creature: null, battle: null, hold: null });
  });

  it("rejects values that are not whole numbers in range", () => {
    for (const bad of ["0", "-1", "1.5", "abc", "", "1e3"]) expect(parseWatchLink(q(`creature=${bad}`)).creature).toBeNull();
    for (const bad of ["0", "7", "2.5", "x"]) expect(parseWatchLink(q(`creature=5&battle=${bad}`)).battle).toBeNull();
    expect(parseWatchLink(q("creature=5&battle=2&hold=-3")).hold).toBeNull();
  });

  it("battle needs a creature, hold needs a battle", () => {
    expect(parseWatchLink(q("battle=2&hold=4"))).toEqual({ creature: null, battle: null, hold: null });
    expect(parseWatchLink(q("creature=5&hold=4"))).toEqual({ creature: 5, battle: null, hold: null });
  });

  it("watchHref round-trips", () => {
    const link = { creature: 36, battle: 4, hold: 0 };
    expect(watchHref(link)).toBe("/watch?creature=36&battle=4&hold=0");
    expect(parseWatchLink(new URL(`http://x${watchHref(link)}`).searchParams)).toEqual(link);
    expect(watchHref({ creature: 36 })).toBe("/watch?creature=36");
    expect(watchHref({})).toBe("/watch");
  });
});

describe("parseDevArenaLink", () => {
  it("reads seed, hold, motion and the selects", () => {
    expect(parseDevArenaLink(q("seed=7&hold=9&motion=reduced&attuned=yes&relation=superior&evolution=radiant&rival=tutorial1"))).toEqual({
      scenario: { seed: 7, attuned: "yes", relation: "superior", evolution: "radiant", rival: "tutorial1" },
      hold: 9,
      motion: "reduced",
    });
  });

  it("ignores unknown keys and values outside the allowed lists", () => {
    expect(parseDevArenaLink(q("seed=0&hold=x&motion=fast&attuned=maybe&end=koRival9&foo=bar"))).toEqual({ scenario: {}, hold: undefined, motion: undefined });
  });

  it("hold 0 is a beat, not 'play'", () => {
    expect(parseDevArenaLink(q("hold=0")).hold).toBe(0);
  });
});
