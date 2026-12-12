import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ArtManifest, CreatureRef, Element } from "../../art/manifest";
import {
  bodyRect,
  contactFx,
  contactShare,
  isRanged,
  motionOf,
  quakeOf,
  shotOf,
  STAGE_H,
  STAGE_W,
  stagePlan,
  STYLE_BY_CREATURE,
  styleOf,
  trailOf,
  type StagePlan,
} from "./choreo";
import { BOLT_FX, CRIT_RING_FX, DASH_FX, EFFECTIVE_FX, QUAKE_FX } from "../../art/ui";
import { DEFAULT_PACE, durationOf, timeline, type Beat } from "./playback";
import { ANY_SCENARIO, simulate } from "./sim";
import type { Step } from "./script";

const ASSETS = fileURLToPath(new URL("../../../../assets/", import.meta.url));
const manifest = JSON.parse(readFileSync(`${ASSETS}manifest.json`, "utf8")) as ArtManifest;
const KINDS: CreatureRef[] = [
  { kind: "hatchling" },
  ...([0, 1, 2, 3] as Element[]).flatMap((element) => (["attack", "endurance"] as const).map((path): CreatureRef => ({ kind: "creature", element, path }))),
];
const strikesOf = (steps: Step[]) => steps.filter((s): s is Extract<Step, { kind: "strike" }> => s.kind === "strike");

/** Today's total (before the choreography): every strike took windup + impact, whatever its size. */
function legacyTotal(steps: Step[]): number {
  const p = DEFAULT_PACE;
  let t = p.enter;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    if (s.kind === "first") t += p.first;
    else if (s.kind === "attuned") t += p.attuned;
    else if (s.kind === "round") t += p.round;
    else if (s.kind === "strike") {
      t += (s.surge ? p.surge : 0) + p.windup + p.impact;
      if (steps[i + 1]?.kind === "bar") i++;
    } else if (s.kind === "bar") t += p.noStrike;
    else if (s.kind === "faint") t += p.faint;
    else if (s.kind === "noStrike") t += p.noStrike;
  }
  return t;
}

describe("strike choreography", () => {
  it("gives every drawn creature a style, ranged only to evolved creatures (a hunchling's element is hidden)", () => {
    for (const name of Object.keys(manifest.creatures)) expect(STYLE_BY_CREATURE[name], name).toBeDefined();
    expect(styleOf(manifest, { kind: "hatchling" })).toBe("hop");
    expect(isRanged(styleOf(manifest, { kind: "hatchling" }))).toBe(false);
    // each element has at least one melee creature, Fire, Grass and Water a ranged one too
    const ranged = KINDS.filter((r) => r.kind === "creature" && isRanged(styleOf(manifest, r))).map((r) => (r as { element: number }).element);
    expect(new Set(ranged)).toEqual(new Set([0, 1, 3]));
  });

  it("brings a melee attacker's body to touch the target's body at the contact, inside the stage, for every pair", () => {
    for (const me of KINDS)
      for (const rival of KINDS) {
        const plan = stagePlan(manifest, { me, rival });
        for (const who of ["me", "rival"] as const) {
          const tgtWho = who === "me" ? "rival" : "me";
          const att = plan.boxes[who];
          const tgt = plan.boxes[tgtWho];
          const p = plan.path[who];
          const a = bodyRect(att, p.tx, p.ty, p.scale);
          const b = bodyRect(tgt);
          // the frame box stays on the stage
          const left = att.footX + p.tx - (att.footX - att.left) * p.scale;
          const right = left + att.width * p.scale;
          expect(left, `${who} ${JSON.stringify(me)} ${JSON.stringify(rival)}`).toBeGreaterThanOrEqual(-STAGE_W * 0.12);
          expect(right).toBeLessThanOrEqual(STAGE_W * 1.12);
          expect(a.x0).toBeGreaterThanOrEqual(0);
          expect(a.x1).toBeLessThanOrEqual(STAGE_W);
          expect(a.y0).toBeGreaterThanOrEqual(0);
          expect(a.y1).toBeLessThanOrEqual(STAGE_H);
          if (isRanged(plan.style[who])) continue;
          // touching: the bodies overlap a little (a touch, not a pass-through) and did not just before
          const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
          expect(ox).toBeGreaterThan(0);
          expect(ox).toBeLessThan(0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0));
          const k = contactShare(att, tgt, p.scale);
          expect(k).toBeGreaterThan(0.2);
          const before = bodyRect(att, (p.tx * (k - 0.06)) / k, (p.ty * (k - 0.06)) / k, p.scale);
          expect(Math.min(before.x1, b.x1) - Math.max(before.x0, b.x0)).toBeLessThan(ox);
        }
      }
  });

  const plans: [string, StagePlan][] = KINDS.map((r) => [JSON.stringify(r), stagePlan(manifest, { me: r, rival: { kind: "hatchling" } })]);

  it("reaches the contact exactly when the damage pops: the dash fills the wind-up, the hold starts with the pop", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 7, crit: "yes", surge: "yes", end: "koRival3" })!;
    const beats = timeline(b.steps);
    for (const [name, plan] of plans) {
      let n = 0;
      beats.forEach((beat, i) => {
        if (beat.strike?.phase !== "windup") return;
        n++;
        const by = beat.strike.by;
        const m = motionOf(beat, by, plan, false);
        expect(m.kind, name).toBe("dash");
        if (m.kind !== "dash") return;
        // the dash lasts the whole wind-up beat: it ends on the contact
        expect(m.ms).toBe(beat.ms);
        expect(beat.pop).toBeNull();
        const stop = beats[i + 1]!;
        expect(stop.strike?.phase).toBe("stop");
        expect(stop.pop).not.toBeNull();
        expect(stop.pop!.by).toBe(by);
        const hold = motionOf(stop, by, plan, false);
        expect(hold).toEqual({ kind: "hold", tx: m.tx, ty: m.ty, scale: m.scale });
        const impact = beats[i + 2]!;
        expect(impact.strike?.phase).toBe("impact");
        const back = motionOf(impact, by, plan, false);
        expect(back.kind).toBe("return");
        if (back.kind === "return") expect(back.ms).toBeLessThanOrEqual(impact.ms);
        const knock = motionOf(impact, by === "me" ? "rival" : "me", plan, false);
        expect(knock.kind).toBe("knock");
        // a shot (ranged) lands on the contact too
        const shot = shotOf(beat, plan, false);
        if (isRanged(plan.style[by])) {
          expect(shot).not.toBeNull();
          expect(shot!.delay + shot!.fly).toBe(beat.ms);
        } else expect(shot).toBeNull();
      });
      expect(n).toBe(strikesOf(b.steps).length);
    }
  });

  it("shows nothing hidden early: the wind-up carries no size, no crit, and moves the same for a crit as for a plain hit", () => {
    const base: Step[] = [
      { kind: "first", who: "me", surge: false },
      { kind: "round", round: 1 },
      { kind: "strike", round: 1, by: "me", label: "2–3", bucket: 1, crit: false, surge: false, effectiveness: null, expected: null },
      { kind: "strike", round: 1, by: "rival", label: "4–5", bucket: 2, crit: false, surge: false, effectiveness: null, expected: null },
      { kind: "bar", level: "aboveHalf" },
    ];
    const big = base.map((s) => (s.kind === "strike" ? { ...s, label: "30–31", bucket: 15, crit: true, effectiveness: s.by === "me" ? "Very effective" : null } : s));
    const a = timeline(base);
    const c = timeline(big);
    for (const [, plan] of plans) {
      a.forEach((beat, i) => {
        if (beat.strike?.phase !== "windup") return;
        expect(beat.strike).toEqual(c[i]!.strike);
        expect(beat.strike.size).toBeNull();
        expect(beat.strike.crit).toBe(false);
        expect(beat.ms).toBe(c[i]!.ms);
        for (const who of ["me", "rival"] as const) expect(motionOf(beat, who, plan, false)).toEqual(motionOf(c[i]!, who, plan, false));
        expect(shotOf(beat, plan, false)).toEqual(shotOf(c[i]!, plan, false));
        for (const who of ["me", "rival"] as const) expect(trailOf(beat, who, plan, false)).toEqual(trailOf(c[i]!, who, plan, false));
        expect(quakeOf(beat, plan, false)).toEqual(quakeOf(c[i]!, plan, false));
        // the crit's ring and the "Very effective" burst: nothing of them before the contact, whatever the hit
        for (const r of [false, true]) {
          expect(contactFx(beat, plan, r)).toEqual([]);
          expect(contactFx(c[i]!, plan, r)).toEqual([]);
        }
        // on the contact they come with the number, and only for the hit that earned them
        expect(contactFx(a[i + 1]!, plan, false)).toEqual([]);
        const kinds = contactFx(c[i + 1]!, plan, false).map((x) => x.kind);
        expect(kinds).toEqual(beat.strike.by === "me" ? ["ring", "effective"] : ["ring"]);
        // a stomp's wave at the target is the same for every hit
        expect(quakeOf(a[i + 1]!, plan, false)).toEqual(quakeOf(c[i + 1]!, plan, false));
      });
    }
    // from the contact on, the size shows: a bigger knockback for the crit
    const plan = plans[0]![1];
    const knockOf = (beats: Beat[]) => beats.filter((x) => x.strike?.phase === "impact").map((x) => motionOf(x, x.strike!.by === "me" ? "rival" : "me", plan, false));
    const small = knockOf(a)[0]!;
    const large = knockOf(c)[0]!;
    if (small.kind !== "knock" || large.kind !== "knock") throw new Error("knock expected");
    expect(Math.hypot(large.kx, large.ky)).toBeGreaterThan(Math.hypot(small.kx, small.ky));
  });

  it("keeps the playback length: every battle plays exactly as long as before (within 15%), the result never later", () => {
    for (let seed = 1; seed <= 80; seed++) {
      const b = simulate({ ...ANY_SCENARIO, seed })!;
      if (!b) continue;
      const now = durationOf(timeline(b.steps));
      const before = legacyTotal(b.steps);
      expect(now, `seed ${seed}`).toBeLessThanOrEqual(before);
      expect(now).toBeGreaterThanOrEqual(before * 0.85);
    }
  });

  it("reduced motion: no travel, no shot, no knockback", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 3, end: "winPoints" })!;
    for (const [, plan] of plans)
      for (const beat of timeline(b.steps)) {
        expect(motionOf(beat, "me", plan, true)).toEqual({ kind: "none" });
        expect(motionOf(beat, "rival", plan, true)).toEqual({ kind: "none" });
        expect(shotOf(beat, plan, true)).toBeNull();
        expect(trailOf(beat, "me", plan, true)).toBeNull();
        expect(trailOf(beat, "rival", plan, true)).toBeNull();
        expect(quakeOf(beat, plan, true)).toEqual([]);
        // only a crit's ring stays, as one still frame
        const fx = contactFx(beat, plan, true);
        expect(fx.map((x) => x.kind)).toEqual(beat.pop?.crit ? ["ring"] : []);
        for (const x of fx) expect([x.still, x.parts]).toEqual([true, [CRIT_RING_FX[1]]]);
      }
  });

  const VERY: Step[] = (["me", "rival"] as const).flatMap((by): Step[] => [
    { kind: "strike", round: 1, by, label: "30–31", bucket: 15, crit: true, surge: false, effectiveness: "Very effective", expected: null },
  ]);

  it("gives each attacker its drawn effect: bolts for Fire, Grass and Water, the wave for a stomp, the trail for a runner", () => {
    for (const ref of KINDS)
      for (const by of ["me", "rival"] as const) {
        const other: CreatureRef = { kind: "hatchling" };
        const plan = stagePlan(manifest, by === "me" ? { me: ref, rival: other } : { me: other, rival: ref });
        const beat = timeline(VERY).find((x) => x.strike?.phase === "windup" && x.strike.by === by)!;
        const style = styleOf(manifest, ref);
        const shot = shotOf(beat, plan, false);
        const trail = trailOf(beat, by, plan, false);
        const wave = quakeOf(beat, plan, false);
        const name = `${JSON.stringify(ref)} ${by}`;
        expect(trailOf(beat, by === "me" ? "rival" : "me", plan, false), name).toBeNull();
        if (style === "bolt" || style === "lob") {
          expect(shot!.parts, name).toBe(BOLT_FX[(ref as { element: number }).element]);
          expect(shot!.parts).toHaveLength(4);
          // the drawing flies right: mirrored when it travels left, and turned less than a quarter
          expect(shot!.mirror).toBe(by === "rival");
          for (const t of shot!.tilt) expect(Math.abs(t)).toBeLessThan(80);
          if (style === "lob") expect(shot!.tilt[0] * (by === "me" ? 1 : -1)).toBeLessThan(shot!.tilt[1] * (by === "me" ? 1 : -1));
        }
        if (style === "quake") {
          // spots run from the attacker to the target, all inside the beat; the spikes come up at the target on the contact
          expect(wave.map((w) => w.parts[0])).toEqual([QUAKE_FX[0], QUAKE_FX[0], QUAKE_FX[0]]);
          const dir = by === "me" ? 1 : -1;
          expect((wave[1]!.x - wave[0]!.x) * dir).toBeGreaterThan(0);
          expect((wave[2]!.x - wave[1]!.x) * dir).toBeGreaterThan(0);
          for (const w of wave) expect(w.at + w.parts.length * w.frame).toBeLessThanOrEqual(beat.ms + 2);
          const hit = quakeOf(timeline(VERY).find((x) => x.strike?.phase === "stop" && x.strike.by === by)!, plan, false);
          expect(hit).toHaveLength(1);
          expect(hit[0]!.at).toBe(0);
          expect(hit[0]!.parts).toEqual(QUAKE_FX.slice(1));
        } else expect(wave, name).toEqual([]);
        if (isRanged(style)) expect(trail, name).toBeNull();
        else {
          expect(trail!.parts, name).toBe(DASH_FX);
          expect(trail!.mirror).toBe(by === "rival");
        }
        // a hunchling never shows an element
        if (ref.kind === "hatchling") expect([plan.element[by], shot]).toEqual([null, null]);
      }
  });

  it("keeps every effect inside the stage, and the crit ring around the target", () => {
    for (const me of KINDS)
      for (const rival of KINDS) {
        const plan = stagePlan(manifest, { me, rival });
        const name = `${JSON.stringify(me)} ${JSON.stringify(rival)}`;
        for (const beat of timeline(VERY)) {
          for (const c of contactFx(beat, plan, false)) {
            expect(c.x - c.size / 2, name).toBeGreaterThanOrEqual(-0.001);
            expect(c.x + c.size / 2, name).toBeLessThanOrEqual(STAGE_W + 0.001);
            expect(c.y - c.size / 2, name).toBeGreaterThanOrEqual(-0.001);
            expect(c.y + c.size / 2, name).toBeLessThanOrEqual(STAGE_H + 0.001);
            expect(c.parts).toBe(c.kind === "ring" ? CRIT_RING_FX : EFFECTIVE_FX);
            const t = plan.boxes[beat.pop!.on];
            if (c.kind === "ring") expect(c.size, name).toBeGreaterThan(t.bodyH);
            // the body's centre stays in the middle part of the effect
            expect(Math.abs(c.y - (t.footY - t.bodyH / 2)), name).toBeLessThan(c.size * 0.25);
          }
          for (const w of quakeOf(beat, plan, false)) {
            expect(w.x - w.width / 2, name).toBeGreaterThanOrEqual(0);
            expect(w.x + w.width / 2, name).toBeLessThanOrEqual(STAGE_W);
            expect(w.y - w.width / 2, name).toBeGreaterThanOrEqual(0);
            expect(w.y, name).toBeLessThanOrEqual(STAGE_H);
          }
          for (const who of ["me", "rival"] as const) {
            const t = trailOf(beat, who, plan, false);
            if (!t) continue;
            expect(t.width, name).toBeGreaterThan(8);
            // at the contact the whole trail is on the stage (its edge cuts it only as the runner sets off)
            const b = plan.boxes[who];
            const p = plan.path[who];
            const end = b.footX + p.tx + (t.x - b.footX) * p.scale;
            expect(t.mirror ? end + t.width * p.scale : end, name).toBeLessThanOrEqual(STAGE_W);
            expect(t.mirror ? end : end - t.width * p.scale, name).toBeGreaterThanOrEqual(0);
          }
        }
      }
  });

  it("leaves the creatures home outside strikes (rounds, banners, faint, the result)", () => {
    const b = simulate({ ...ANY_SCENARIO, seed: 11, end: "koMe3" })!;
    const beats = timeline(b.steps);
    for (const beat of beats.filter((x) => !x.strike)) for (const [, plan] of plans) expect(motionOf(beat, "me", plan, false).kind).toBe("none");
    expect(beats.at(-1)!.strike ?? null).toBeNull();
  });
});
