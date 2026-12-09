import { describe, expect, it } from "vitest";
import { DEFAULT_PACE, durationOf, impactMs, timeline } from "./playback";
import { ANY_SCENARIO, simulate } from "./sim";
import type { Step } from "./script";

const strikesOf = (steps: Step[]) => steps.filter((s) => s.kind === "strike").length;

describe("battle playback timeline", () => {
  it("plays a full three-round battle in roughly 12–18 s", () => {
    let checked = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const b = simulate({ ...ANY_SCENARIO, seed, end: seed % 2 ? "winPoints" : "lossPoints" })!;
      expect(strikesOf(b.steps)).toBe(6);
      const ms = durationOf(timeline(b.steps));
      expect(ms, `seed ${seed}`).toBeGreaterThanOrEqual(12_000);
      expect(ms, `seed ${seed}`).toBeLessThanOrEqual(18_000);
      checked++;
    }
    expect(checked).toBe(60);
  });

  it("pops the damage out of the TARGET and makes the target react at the impact", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 5, end: "winPoints" })!;
    const beats = timeline(b.steps);
    const impacts = beats.filter((x) => x.pop);
    expect(impacts.length).toBe(6);
    const strikes = b.steps.filter((s): s is Extract<Step, { kind: "strike" }> => s.kind === "strike");
    impacts.forEach((beat, i) => {
      const s = strikes[i]!;
      const target = s.by === "me" ? "rival" : "me";
      expect(beat.pop!.on).toBe(target);
      expect(beat.pop!.label).toBe(s.label);
      expect(beat[target].action).toBe("hit");
      expect(beat[target].shake).toBe(true);
      expect(beat[s.by].action).toBe("attack");
      // the attack frames started on the beat before (same key: the drawing keeps playing into the impact)
      const before = beats[beats.indexOf(beat) - (s.crit ? 2 : 1)]!;
      expect(before[s.by].action).toBe("attack");
      expect(before[s.by].key).toBe(beat[s.by].key);
    });
  });

  it("changes the own bar on the impact of the rival's hit, never before", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 11, end: "koMe3" })!;
    const beats = timeline(b.steps);
    for (let i = 1; i < beats.length; i++) {
      if (beats[i]!.bar !== beats[i - 1]!.bar) {
        expect(beats[i]!.pop?.on).toBe("me");
        expect(beats[i]!.barChanged).toBe(true);
      }
    }
    expect(beats.at(-1)!.bar).toBe("fainted");
    expect(beats.at(-1)!.me.fainted).toBe(true);
  });

  it("gives crit and Surge their own beat, and fainted creatures drop out", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 2, speed: "me", surge: "yes", crit: "yes", end: "koRival2" })!;
    const beats = timeline(b.steps);
    expect(beats.some((x) => x.banner?.tone === "surge" && x.banner.side === "me")).toBe(true);
    expect(beats.some((x) => x.banner?.tone === "crit")).toBe(true);
    const last = beats.at(-1)!;
    expect(last.done).toBe(true);
    expect(last.rival.fainted).toBe(true);
    expect(last.log).toBe(b.steps.length);
  });

  it("puts the impact on the drawn attack's impact frame", () => {
    expect(impactMs({ frames: 8, frameMs: 100 })).toBe(500);
    expect(DEFAULT_PACE.windup).toBe(500);
  });
});
