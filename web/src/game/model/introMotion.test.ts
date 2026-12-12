import { describe, expect, it } from "vitest";
import { disclaimerLines, programLines } from "./disclaimer";
import { BEAT, eggStageAt, introFrame, introLayout, type IntroLayout } from "./introMotion";

const SIZES = [
  [1280, 720],
  [1024, 768],
  [375, 812],
  [360, 640],
] as const;

describe("the in-engine intro: timing", () => {
  it("brings the button about three seconds in", () => {
    expect(BEAT.ready).toBeGreaterThanOrEqual(2800);
    expect(BEAT.ready).toBeLessThanOrEqual(3200);
  });

  it("runs its beats in order: fly in, dip, let go, fall, land, three cracks, sparkle, button", () => {
    const order = [BEAT.enter, BEAT.arrive, BEAT.release, BEAT.land, BEAT.crack2, BEAT.crack3, BEAT.crack4, BEAT.ready];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // the fall is quick (weight), the anticipation short
    expect(BEAT.land - BEAT.release).toBeGreaterThanOrEqual(380);
    expect(BEAT.land - BEAT.release).toBeLessThanOrEqual(560);
    expect(BEAT.release - BEAT.arrive).toBeLessThanOrEqual(220);
  });

  it("cracks the egg through the four drawn frames", () => {
    expect(eggStageAt(0)).toBe(1);
    expect(eggStageAt(BEAT.land + 10)).toBe(1);
    expect(eggStageAt(BEAT.crack2)).toBe(2);
    expect(eggStageAt(BEAT.crack3)).toBe(3);
    expect(eggStageAt(BEAT.crack4)).toBe(4);
    expect(eggStageAt(BEAT.ready + 5000)).toBe(4);
  });
});

describe("the in-engine intro: layout", () => {
  for (const [w, h] of SIZES) {
    it(`fits ${w}x${h}: name, egg, button and disclaimer apart and on screen`, () => {
      const L = introLayout(w, h);
      const eggTop = L.egg.foot - L.egg.h;
      const btnTop = L.button.y - L.button.h / 2;
      const btnBottom = L.button.y + L.button.h / 2;
      expect(L.title.top).toBeGreaterThan(0);
      expect(L.title.bottom).toBeLessThan(eggTop);
      expect(L.egg.foot).toBeLessThan(btnTop);
      // the button at least 8 px above the disclaimer, which takes its real number of lines
      expect(btnBottom).toBeLessThanOrEqual(L.foot.top - 8);
      // the program line (13 px a line) over the disclaimer (15 px a line) on landscape; on portrait it goes to the top
      expect(L.programInFoot).toBe(w >= h);
      expect(L.foot.h).toBe((w >= h ? programLines(w) * 13 : 0) + disclaimerLines(w) * 15);
      expect(L.foot.top + L.foot.h).toBeLessThanOrEqual(h);
      // the button fits the width with a margin
      expect(L.button.w).toBeLessThanOrEqual(w - 24);
      // the egg is a real presence, not a dot
      expect(L.egg.h).toBeGreaterThanOrEqual(Math.min(w, h) * 0.22);
      // the title's estimated width fits
      expect(L.title.size * 2.7).toBeLessThan(w);
    });
  }
});

describe("the in-engine intro: motion", () => {
  const L: IntroLayout = introLayout(1280, 720);

  it("the flyer comes in from off screen left and leaves off screen right", () => {
    const start = introFrame(0, L).flyer;
    expect(start.x + L.flyer.w / 2).toBeLessThan(0);
    const end = introFrame(BEAT.ready, L).flyer;
    expect(end.x - L.flyer.w / 2).toBeGreaterThan(L.w);
  });

  it("carries the egg until it lets go, then the egg falls on its own and lands on the spot", () => {
    for (const t of [200, 600, BEAT.arrive, BEAT.release - 1]) {
      const f = introFrame(t, L);
      expect(f.egg.carried, `t=${t}`).toBe(true);
      expect(Math.abs(f.egg.x - f.flyer.x), `t=${t}`).toBeLessThan(1);
    }
    const falling = introFrame((BEAT.release + BEAT.land) / 2, L);
    expect(falling.egg.carried).toBe(false);
    const landed = introFrame(BEAT.land, L);
    expect(landed.egg.x).toBeCloseTo(L.egg.x, 0);
    expect(landed.egg.foot).toBeCloseTo(L.egg.foot, 0);
    // it falls with weight: the second half of the fall covers more ground than the first
    const at = (p: number) => introFrame(BEAT.release + (BEAT.land - BEAT.release) * p, L).egg.foot;
    expect(at(1) - at(0.5)).toBeGreaterThan((at(0.5) - at(0)) * 2);
  });

  it("squashes on landing, overshoots, and settles round", () => {
    const squash = introFrame(BEAT.land + 70, L).egg;
    expect(squash.sy).toBeLessThan(0.85);
    expect(squash.sx).toBeGreaterThan(1.1);
    const rebound = introFrame(BEAT.land + 180, L).egg;
    expect(rebound.sy).toBeGreaterThan(1);
    const settled = introFrame(BEAT.land + 400, L).egg;
    expect(settled.sx).toBeCloseTo(1, 2);
    expect(settled.sy).toBeCloseTo(1, 2);
    expect(settled.foot).toBeCloseTo(L.egg.foot, 0);
  });

  it("puffs dust on the landing and sparkles on the last crack, then stays still", () => {
    expect(introFrame(BEAT.land - 10, L).dust.frame).toBe(0);
    expect(introFrame(BEAT.land + 10, L).dust.frame).toBe(1);
    expect(introFrame(BEAT.land + 1000, L).dust.opacity).toBe(0);
    expect(introFrame(BEAT.crack4 - 10, L).sparkle.frame).toBe(0);
    expect(introFrame(BEAT.crack4 + 10, L).sparkle.frame).toBe(1);
    const rest = introFrame(BEAT.ready + 2000, L);
    expect(rest.sparkle.opacity).toBe(0);
    expect(rest.egg).toMatchObject({ stage: 4, rot: 0, sx: 1, sy: 1, carried: false });
    expect(rest.shake).toEqual({ x: 0, y: 0 });
  });

  it("the still (reduced motion) is the cracked egg on its spot", () => {
    const f = introFrame(Infinity, L);
    expect(f.egg).toMatchObject({ x: L.egg.x, foot: L.egg.foot, stage: 4, sx: 1, sy: 1, rot: 0 });
    expect(f.flyer.visible).toBe(false);
  });
});
