import { describe, expect, it } from "vitest";
import { firstGameIntro, HATCH_BEAT_MS, hatchWait, liveLine } from "./firstMinute";

describe("liveLine: the chain's totals as one plain line", () => {
  it("counts player eggs (seeds left out), battles and Radiant evolutions", () => {
    expect(liveLine({ creatures: 1540, seeds: 40, battles: 2311, radiant: 12 })).toBe("1,500 eggs hatched · 2,311 battles fought · 12 Radiant evolutions");
  });
  it("speaks in the singular for one", () => {
    expect(liveLine({ creatures: 3, seeds: 2, battles: 1, radiant: 1 })).toBe("1 egg hatched · 1 battle fought · 1 Radiant evolution");
  });
  it("leaves out a zero Radiant count, and says nothing before anything was hatched", () => {
    expect(liveLine({ creatures: 12, seeds: 2, battles: 4, radiant: 0 })).toBe("10 eggs hatched · 4 battles fought");
    expect(liveLine({ creatures: 5, seeds: 5, battles: 0, radiant: 0 })).toBeNull();
  });
  it("says nothing while loading or on an error", () => {
    expect(liveLine(undefined)).toBeNull();
    expect(liveLine(null)).toBeNull();
  });
});

describe("firstGameIntro: when the first game's story opens", () => {
  const base = { wanted: true, connected: false, firstOpen: undefined, guestPhase: "idle" } as const;
  it("does nothing unless the first game was asked for", () => {
    expect(firstGameIntro({ ...base, wanted: false, guestPhase: "funding" })).toBe("none");
  });
  it("opens at once while a guest's wallet is made and its test ETH arrives", () => {
    expect(firstGameIntro({ ...base, guestPhase: "checking" })).toBe("open");
    expect(firstGameIntro({ ...base, guestPhase: "funding" })).toBe("open");
    // the guest is connected before its gas arrives; its first game is not known yet
    expect(firstGameIntro({ ...base, connected: true, guestPhase: "funding" })).toBe("open");
  });
  it("waits while a visitor without a wallet chooses one (no story under the wallet window)", () => {
    expect(firstGameIntro(base)).toBe("none");
  });
  it("settles once the wallet's answer is known", () => {
    expect(firstGameIntro({ ...base, connected: true, firstOpen: true })).toBe("opened");
    expect(firstGameIntro({ ...base, connected: true, firstOpen: false })).toBe("drop");
  });
  it("drops the story when guest play turned out closed", () => {
    expect(firstGameIntro({ ...base, guestPhase: "closed" })).toBe("drop");
  });
});

describe("hatchWait: the hatch waits for the wallet, not the story", () => {
  const ok = { connected: true, ready: true, guestPhase: "ready", firstOpen: true } as const;
  it("hatches at once when everything is there", () => {
    expect(hatchWait(ok)).toBeNull();
    expect(hatchWait({ ...ok, guestPhase: "idle" })).toBeNull();
  });
  it("names what it waits for", () => {
    expect(hatchWait({ ...ok, connected: false, guestPhase: "funding" })).toMatch(/test ETH/);
    expect(hatchWait({ ...ok, guestPhase: "funding" })).toMatch(/test ETH/);
    expect(hatchWait({ ...ok, connected: false, guestPhase: "idle" })).toMatch(/wallet/i);
    expect(hatchWait({ ...ok, ready: false })).toMatch(/wallet/i);
    expect(hatchWait({ ...ok, firstOpen: undefined })).toMatch(/Checking/);
  });
});

describe("the beat after the egg breaks", () => {
  it("is no longer than the break's pop and sparkle (about one second)", () => {
    expect(HATCH_BEAT_MS).toBeLessThanOrEqual(1000);
    expect(HATCH_BEAT_MS).toBeGreaterThanOrEqual(900);
  });
});
