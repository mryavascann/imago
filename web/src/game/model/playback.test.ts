import { describe, expect, it } from "vitest";
import { BAR_COLOUR, BAR_FILL, DEFAULT_PACE, durationOf, impactMs, sizeOf, STAGE_TIMING, timeline } from "./playback";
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

  it("pops the damage out of the TARGET and makes the target react at the impact, after a hit-stop", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 5, end: "winPoints" })!;
    const beats = timeline(b.steps);
    const stops = beats.filter((x) => x.pop && (x.me.frozen || x.rival.frozen));
    const impacts = beats.filter((x) => x.pop && !x.me.frozen && !x.rival.frozen);
    expect(stops.length).toBe(6);
    expect(impacts.length).toBe(6);
    const strikes = b.steps.filter((s): s is Extract<Step, { kind: "strike" }> => s.kind === "strike");
    impacts.forEach((beat, i) => {
      const s = strikes[i]!;
      const target = s.by === "me" ? "rival" : "me";
      expect(beat.pop!.on).toBe(target);
      expect(beat.pop!.by).toBe(s.by);
      expect(beat.pop!.label).toBe(s.label);
      expect(beat[target].action).toBe("hit");
      expect(beat[target].shake).toBe(true);
      expect(beat[target].flash).toBe(false);
      expect(beat[s.by].action).toBe("attack");
      // hit-stop right before: both frozen, target already in its hit frames (same key: no restart) and flashing,
      // the same pop (same id: the number is not popped twice)
      const stop = beats[beats.indexOf(beat) - 1]!;
      expect(stop.me.frozen && stop.rival.frozen).toBe(true);
      expect(stop[target].flash).toBe(true);
      expect(stop[target].key).toBe(beat[target].key);
      expect(stop.pop!.id).toBe(beat.pop!.id);
      // the hit-stop grows with the hit's size class; the strike keeps its length
      expect(stop.ms).toBe(s.crit ? DEFAULT_PACE.critHitStop : sizeOf(s.bucket, false) === "heavy" ? DEFAULT_PACE.heavyHitStop : DEFAULT_PACE.hitStop);
      expect(stop.ms + beat.ms).toBe(DEFAULT_PACE.impact);
      // the attack frames started on the wind-up beat (same key: the drawing keeps playing into the impact)
      const windup = beats[beats.indexOf(beat) - 2]!;
      expect(windup[s.by].action).toBe("attack");
      expect(windup[s.by].frozen).toBe(false);
      expect(windup[s.by].key).toBe(beat[s.by].key);
      expect(windup.ms).toBe(DEFAULT_PACE.windup);
    });
  });

  it("keeps the hit-stop within 60–100 ms (crit 120–150 ms) and the effect timings in their ranges", () => {
    expect(DEFAULT_PACE.hitStop).toBeGreaterThanOrEqual(60);
    expect(DEFAULT_PACE.hitStop).toBeLessThanOrEqual(100);
    expect(DEFAULT_PACE.heavyHitStop).toBeGreaterThan(DEFAULT_PACE.hitStop);
    expect(DEFAULT_PACE.heavyHitStop).toBeLessThan(DEFAULT_PACE.critHitStop);
    expect(DEFAULT_PACE.critHitStop).toBeGreaterThanOrEqual(120);
    expect(DEFAULT_PACE.critHitStop).toBeLessThanOrEqual(150);
    expect(STAGE_TIMING.ghostDelay).toBeGreaterThanOrEqual(300);
    expect(STAGE_TIMING.ghostDelay).toBeLessThanOrEqual(500);
    expect(STAGE_TIMING.ghostCatchUp).toBeGreaterThanOrEqual(400);
    expect(STAGE_TIMING.ghostCatchUp).toBeLessThanOrEqual(600);
    expect(STAGE_TIMING.stageShake).toBeGreaterThanOrEqual(150);
    expect(STAGE_TIMING.stageShake).toBeLessThanOrEqual(250);
    const fps = 1000 / STAGE_TIMING.fxFrame;
    expect(fps).toBeGreaterThanOrEqual(12);
    expect(fps).toBeLessThanOrEqual(15);
    // the number has finished before the next action starts
    expect(STAGE_TIMING.popIn + STAGE_TIMING.popOut).toBeLessThanOrEqual(DEFAULT_PACE.impact);
  });

  it("maps the four HP states to fill colour and a shrinking representative length", () => {
    const order = ["aboveHalf", "halfToQuarter", "belowQuarter", "fainted"] as const;
    expect(order.map((l) => BAR_COLOUR[l])).toEqual(["green", "yellow", "red", null]);
    for (let k = 1; k < order.length; k++) expect(BAR_FILL[order[k]!]).toBeLessThan(BAR_FILL[order[k - 1]!]);
    expect(BAR_FILL.aboveHalf).toBeGreaterThan(0.5);
    expect(BAR_FILL.halfToQuarter).toBeLessThanOrEqual(0.5);
    expect(BAR_FILL.halfToQuarter).toBeGreaterThan(0.25);
    expect(BAR_FILL.belowQuarter).toBeLessThanOrEqual(0.25);
    expect(BAR_FILL.fainted).toBe(0);
  });

  it("starts the own bar full (its own maximum) and leaves full only on the rival's first hit", () => {
    expect(BAR_FILL.full).toBe(1);
    expect(BAR_COLOUR.full).toBe("green");
    expect(BAR_FILL.full).toBeGreaterThan(BAR_FILL.aboveHalf);
    for (const speed of ["me", "rival"] as const) {
      const b = simulate({ ...ANY_SCENARIO, seed: 11, speed, end: "koMe3" })!;
      const beats = timeline(b.steps);
      expect(beats[0]!.bar).toBe("full");
      const firstTaken = beats.findIndex((x) => x.pop?.on === "me" && x.barChanged);
      expect(firstTaken).toBeGreaterThan(0);
      for (let i = 0; i < firstTaken; i++) expect(beats[i]!.bar).toBe("full");
      expect(beats[firstTaken]!.bar).not.toBe("full");
      expect(beats.slice(firstTaken).some((x) => x.bar === "full")).toBe(false);
    }
  });

  it("keeps the bar full when the rival never strikes", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 2, speed: "me", end: "koRival1", rival: "pool" })!;
    expect(b.steps.some((s) => s.kind === "strike" && s.by === "rival")).toBe(false);
    expect(timeline(b.steps).every((x) => x.bar === "full")).toBe(true);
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

  it("shows Surge before the strike, CRIT at the impact with a stage shake, and K.O. with a stage shake", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 2, speed: "me", surge: "yes", crit: "yes", end: "koRival2" })!;
    const beats = timeline(b.steps);
    const surge = beats.find((x) => x.sticker?.kind === "surge")!;
    expect(surge.sticker!.on).toBe("me");
    expect(surge.pop).toBeNull();
    const crits = beats.filter((x) => x.sticker?.kind === "crit");
    expect(crits.length).toBeGreaterThan(0);
    for (const c of crits) {
      expect(c.pop?.crit).toBe(true);
      expect(c.sticker!.on).toBe(c.pop!.on);
    }
    // the stage shakes after the crit hit-stop, never during it, and on the faint
    const shakes = beats.filter((x) => x.stageShake !== null);
    for (const s of shakes) expect(s.me.frozen || s.rival.frozen).toBe(false);
    expect(shakes.some((x) => x.pop?.crit)).toBe(true);
    const ko = beats.find((x) => x.sticker?.kind === "ko")!;
    expect(ko.sticker!.on).toBe("rival");
    expect(ko.stageShake).not.toBeNull();
    const last = beats.at(-1)!;
    expect(last.done).toBe(true);
    expect(last.rival.fainted).toBe(true);
    expect(last.log).toBe(b.steps.length);
    // a plain hit shakes only the target, not the stage
    const plain = beats.filter((x) => x.pop && !x.pop.crit);
    for (const p of plain) expect(p.stageShake).toBeNull();
  });

  it("shows Attuned! as a sticker on the own creature", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 3, attuned: "yes", end: "winPoints" })!;
    const beats = timeline(b.steps);
    expect(beats.filter((x) => x.sticker?.kind === "attuned").map((x) => x.sticker!.on)).toEqual(["me"]);
  });

  it("sorts hits into three size classes by their range, a crit always heavy", () => {
    expect([1, 3, 4, 6, 7, 16].map((b) => sizeOf(b, false))).toEqual(["light", "light", "medium", "medium", "heavy", "heavy"]);
    expect(sizeOf(1, true)).toBe("heavy");
  });

  it("puts the impact on the drawn attack's impact frame", () => {
    expect(impactMs({ frames: 8, frameMs: 100 })).toBe(500);
    expect(DEFAULT_PACE.windup).toBe(500);
  });
});
