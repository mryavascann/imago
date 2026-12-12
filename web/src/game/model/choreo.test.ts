import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ArtManifest, CreatureRef, Element } from "../../art/manifest";
import { bodyRect, contactFx, motionOf, moveOf, movesOf, pathOf, poseAt, quakeOf, shotsOf, STAGE_H, STAGE_W, stagePlan, trailOf, type Motion, type StagePlan } from "./choreo";
import { isRanged, moveIndex, MOVES, MOVES_BY_CREATURE, moveSpec, type MoveId } from "./moves";
import { BOLT_FX, CRIT_RING_FX, DASH_FX, EFFECTIVE_FX, QUAKE_FX } from "../../art/ui";
import { DEFAULT_PACE, durationOf, timeline, type Beat } from "./playback";
import { ANY_SCENARIO, simulate } from "./sim";
import type { Step, Who } from "./script";

const ASSETS = fileURLToPath(new URL("../../../../assets/", import.meta.url));
const manifest = JSON.parse(readFileSync(`${ASSETS}manifest.json`, "utf8")) as ArtManifest;
const KINDS: CreatureRef[] = [
  { kind: "hatchling" },
  ...([0, 1, 2, 3] as Element[]).flatMap((element) => (["attack", "endurance"] as const).map((path): CreatureRef => ({ kind: "creature", element, path }))),
];
const strikesOf = (steps: Step[]) => steps.filter((s): s is Extract<Step, { kind: "strike" }> => s.kind === "strike");

const WHO = ["me", "rival"] as const;
const otherOf = (w: Who): Who => (w === "me" ? "rival" : "me");
const nameOf = (r: CreatureRef) => (r.kind === "hatchling" ? "hunchling" : manifest.byElementPath[String(r.element)]![r.path]);
/** One plain strike of each side, me first; the same two as the biggest possible hits. */
const PLAIN: Step[] = [
  { kind: "first", who: "me", surge: false },
  { kind: "round", round: 1 },
  { kind: "strike", round: 1, by: "me", label: "2–3", bucket: 1, crit: false, surge: false, effectiveness: null, expected: null },
  { kind: "strike", round: 1, by: "rival", label: "4–5", bucket: 2, crit: false, surge: false, effectiveness: null, expected: null },
  { kind: "bar", level: "aboveHalf" },
];
const BIG: Step[] = PLAIN.map((s) => (s.kind === "strike" ? { ...s, label: "30–31", bucket: 15, crit: true, effectiveness: s.by === "me" ? "Very effective" : "Not very effective" } : s.kind === "bar" ? { ...s, level: "belowQuarter" } : s));
const SURGE: Step[] = PLAIN.map((s) => (s.kind === "strike" ? { ...s, surge: true } : s));
const beatOf = (steps: Step[], by: Who, phase: "windup" | "stop" | "impact") => timeline(steps).find((b) => b.strike?.by === by && b.strike.phase === phase)!;
type Dash = Extract<Motion, { kind: "dash" }>;

/** Every pair of creatures, with each side on each of its moves in turn: `by` strikes with `move`. */
function* everyMove(): Generator<{ name: string; plan: StagePlan; by: Who; move: MoveId; me: CreatureRef; rival: CreatureRef }> {
  for (const me of KINDS)
    for (const rival of KINDS)
      for (const by of WHO)
        for (const move of movesOf(manifest, by === "me" ? me : rival))
          yield { name: `${nameOf(me)} - ${nameOf(rival)}, ${by}: ${move}`, plan: stagePlan(manifest, { me, rival }, { force: { [by]: move } }), by, move, me, rival };
}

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
  it("gives every drawn creature three attack moves; a hunchling never throws (its element is hidden)", () => {
    for (const name of Object.keys(manifest.creatures)) {
      const moves = MOVES_BY_CREATURE[name];
      expect(moves, name).toHaveLength(3);
      expect(new Set(moves).size, name).toBe(3);
    }
    expect(MOVES_BY_CREATURE[manifest.hatchling]!.some(isRanged)).toBe(false);
    // Fire, Grass and Water each have a ranged creature; every creature comes over itself at least once
    const ranged = KINDS.filter((r) => movesOf(manifest, r).some(isRanged)).map((r) => (r as { element: number }).element);
    expect(new Set(ranged)).toEqual(new Set([0, 1, 3]));
    for (const r of KINDS) expect(movesOf(manifest, r).some((x) => !isRanged(x)), nameOf(r)).toBe(true);
  });

  it("every move is one track inside the wind-up: from home, forward in time, to the contact with the body down and upright", () => {
    for (const id of Object.keys(MOVES) as MoveId[]) {
      const m = moveSpec(id);
      for (const keys of [m.ground, m.air]) {
        expect(keys[0]!.t, id).toBe(0);
        expect(keys.at(-1)!.t, id).toBe(1);
        for (let i = 1; i < keys.length; i++) expect(keys[i]!.t, id).toBeGreaterThan(keys[i - 1]!.t);
      }
      expect([m.ground[0]!.k, m.ground.at(-1)!.k, m.ground.at(-1)!.side ?? 0], id).toEqual([0, 1, 0]);
      expect([m.air[0]!.up, m.air.at(-1)!.up, Math.abs((m.air.at(-1)!.rot ?? 0) % 360)], id).toEqual([0, 0, 0]);
    }
  });

  it("brings a melee attacker's body to touch the target's body at the contact, inside the stage, for every pair and move", () => {
    const pairs = new Set<string>();
    for (const { name, plan, by, move, me, rival } of everyMove()) {
      pairs.add(`${nameOf(me)} ${nameOf(rival)}`);
      const att = plan.boxes[by];
      const tgt = plan.boxes[otherOf(by)];
      const b = bodyRect(tgt);
      for (const steps of [PLAIN, SURGE]) {
        const m = motionOf(beatOf(steps, by, "windup"), by, plan, false) as Dash;
        expect(m.move, name).toBe(move);
        // the track ends on the contact offset, body down: where the hit-stop holds it
        const end = poseAt(m, 1);
        for (const [got, want] of [[end.x, m.tx], [end.y, m.ty], [end.sc, m.scale], [end.up, 0], [end.rot % 360, 0]] as const) expect(got, name).toBeCloseTo(want, 6);
        expect(motionOf(beatOf(steps, by, "stop"), by, plan, false), name).toEqual({ kind: "hold", tx: m.tx, ty: m.ty, scale: m.scale });
        // the whole way: the body stays on the stage
        const worst = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, up: Infinity };
        for (let t = 0; t <= 1.0001; t += 0.04) {
          const q = poseAt(m, t);
          const r = bodyRect(att, q.x, q.y - q.up * q.sc, q.sc);
          worst.x0 = Math.min(worst.x0, r.x0);
          worst.x1 = Math.max(worst.x1, r.x1);
          worst.y0 = Math.min(worst.y0, r.y0);
          worst.y1 = Math.max(worst.y1, r.y1);
          worst.up = Math.min(worst.up, q.up);
        }
        expect(worst.x0, name).toBeGreaterThanOrEqual(0);
        expect(worst.x1, name).toBeLessThanOrEqual(STAGE_W);
        expect(worst.y0, name).toBeGreaterThanOrEqual(1);
        expect(worst.y1, name).toBeLessThanOrEqual(STAGE_H + 0.001);
        expect(worst.up, name).toBeGreaterThanOrEqual(0);
        if (isRanged(move)) continue;
        // touching: the bodies overlap a little (a touch, not a pass-through), more than at any moment before
        const ox = (r: ReturnType<typeof bodyRect>) => Math.min(r.x1, b.x1) - Math.max(r.x0, b.x0);
        const a = bodyRect(att, m.tx, m.ty, m.scale);
        expect(ox(a), name).toBeGreaterThan(0);
        expect(Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0), name).toBeGreaterThan(0);
        expect(ox(a), name).toBeLessThan(0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0));
        for (const t of [0, 0.3, 0.5, 0.74, 0.9]) {
          const q = poseAt(m, t);
          expect(ox(bodyRect(att, q.x, q.y, q.sc)), `${name} at ${t}`).toBeLessThan(ox(a));
        }
      }
    }
    expect(pairs.size).toBe(81);
  });

  it("a leap leaves the ground on every pair, and the first touch of a double move is a touch", () => {
    for (const { name, plan, by, move } of everyMove()) {
      const m = motionOf(beatOf(PLAIN, by, "windup"), by, plan, false) as Dash;
      const high = Math.max(...m.air.map((a) => a.up)) / plan.boxes[by].bodyH;
      if (["flip", "leap", "breach", "slam", "bounce"].includes(move)) expect(high, name).toBeGreaterThan(0.2);
      if (move !== "double" && move !== "rebound") continue;
      const q = poseAt(m, 0.5);
      const a = bodyRect(plan.boxes[by], q.x, q.y, q.sc);
      const b = bodyRect(plan.boxes[otherOf(by)]);
      expect(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), name).toBeGreaterThan(0);
      // and it falls back clear of the target before the hit
      const back = poseAt(m, 0.74);
      const c = bodyRect(plan.boxes[by], back.x, back.y, back.sc);
      expect(Math.min(c.x1, b.x1) - Math.max(c.x0, b.x0), name).toBeLessThan(0);
    }
  });

  it("every shot of a ranged move lands in the target's body on the contact, and flies inside the stage", () => {
    for (const { name, plan, by, move } of everyMove()) {
      const beat = beatOf(PLAIN, by, "windup");
      const shots = shotsOf(beat, plan, false);
      const spec = moveSpec(move);
      expect(shots, name).toHaveLength(spec.reach === "ranged" ? (spec.throws?.length ?? 0) : 0);
      const b = bodyRect(plan.boxes[otherOf(by)]);
      for (const s of shots) {
        expect(s.delay + s.fly, name).toBe(beat.ms);
        expect(s.fly, name).toBeGreaterThanOrEqual(240);
        expect(s.to.x, name).toBeGreaterThan(b.x0);
        expect(s.to.x, name).toBeLessThan(b.x1);
        expect(s.to.y, name).toBeGreaterThan(b.y0);
        expect(s.to.y, name).toBeLessThan(b.y1);
        // the top (or bottom) of its arc
        const mid = (s.from.y + s.to.y) / 2 - s.arc;
        expect(mid, name).toBeGreaterThan(1);
        expect(mid, name).toBeLessThan(STAGE_H - 1);
      }
    }
  });

  const plans: [string, StagePlan][] = KINDS.flatMap((r) =>
    movesOf(manifest, r).map((move, i): [string, StagePlan] => {
      const rival: CreatureRef = { kind: "hatchling" };
      return [`${nameOf(r)} ${move}`, stagePlan(manifest, { me: r, rival }, { force: { me: move, rival: movesOf(manifest, rival)[i] } })];
    }),
  );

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
        for (const shot of shotsOf(beat, plan, false)) expect(shot.delay + shot.fly).toBe(beat.ms);
        if (!isRanged(moveOf(beat.strike, plan))) expect(shotsOf(beat, plan, false)).toEqual([]);
      });
      expect(n).toBe(strikesOf(b.steps).length);
    }
  });

  it("picks the move from the battle and the strike's place only: the same whatever the hits, the crits, the focus or the winner", () => {
    const refs: Record<Who, CreatureRef>[] = KINDS.flatMap((me) => KINDS.map((rival) => ({ me, rival })));
    const movesIn = (steps: Step[], plan: StagePlan) => timeline(steps).filter((b) => b.strike?.phase === "windup").map((b) => moveOf(b.strike!, plan));
    for (let seed = 1; seed <= 15; seed++) {
      const b = simulate({ ...ANY_SCENARIO, seed });
      if (!b) continue;
      // the same battle with every result turned round
      const turned = b.steps.map((s): Step => (s.kind === "strike" ? { ...s, label: "30–31", bucket: 15 - s.bucket, crit: !s.crit, effectiveness: s.effectiveness ? null : "Very effective", expected: null } : s.kind === "bar" ? { ...s, level: "belowQuarter" } : s));
      for (const r of refs) {
        const plan = stagePlan(manifest, r, { battle: String(seed) });
        const now = movesIn(b.steps, plan);
        expect(movesIn(turned, plan)).toEqual(now);
        // a replay: the same again, and the strike's own data is only its number and its side
        expect(movesIn(b.steps, stagePlan(manifest, r, { battle: String(seed) }))).toEqual(now);
        const bare = strikesOf(b.steps).map((s, i) => moveOf({ id: i + 1, by: s.by }, plan));
        expect(bare).toEqual(now);
      }
    }
  });

  it("never plays a creature's move twice in a row: three rounds show all three, and two of a kind do not copy each other", () => {
    for (let n = 1; n <= 120; n++)
      for (const [me, rival] of [[KINDS[0]!, KINDS[0]!], [KINDS[1]!, KINDS[0]!], [KINDS[5]!, KINDS[6]!]] as const)
        for (const first of WHO) {
          const plan = stagePlan(manifest, { me, rival }, { battle: String(n) });
          const order = [1, 2, 3, 4, 5, 6].map((id) => ({ id, by: id % 2 ? first : otherOf(first) }));
          const played = order.map((s) => ({ by: s.by, move: moveOf(s, plan) }));
          for (const who of WHO) expect(new Set(played.filter((p) => p.by === who).map((p) => p.move)).size, `battle ${n}`).toBe(3);
          if (me === rival) for (let i = 1; i < 6; i++) expect(played[i]!.move, `battle ${n}`).not.toBe(played[i - 1]!.move);
        }
    // and battles differ: each move opens about a third of them
    for (const same of [true, false])
      for (const id of [1, 2]) {
        const seen = [0, 0, 0];
        for (let n = 1; n <= 900; n++) seen[moveIndex(String(n), id, 3, same)]!++;
        for (const c of seen) expect(c).toBeGreaterThan(240);
      }
  });

  it("shows nothing hidden early: the wind-up carries no size, no crit, and moves the same for a crit as for a plain hit", () => {
    const base = PLAIN;
    const big = BIG;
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
        expect(shotsOf(beat, plan, false)).toEqual(shotsOf(c[i]!, plan, false));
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
        expect(shotsOf(beat, plan, true)).toEqual([]);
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

  it("gives each move its drawn effect: bolts for Fire, Grass and Water, the wave for a stomp, the trail for a runner", () => {
    for (const { name, plan, by, move, me, rival } of everyMove()) {
      const ref = by === "me" ? me : rival;
      const beat = beatOf(VERY, by, "windup");
      const spec = moveSpec(move);
      const shots = shotsOf(beat, plan, false);
      const trail = trailOf(beat, by, plan, false);
      const wave = quakeOf(beat, plan, false);
      const hit = quakeOf(beatOf(VERY, by, "stop"), plan, false);
      expect(trailOf(beat, otherOf(by), plan, false), name).toBeNull();
      for (const shot of shots) {
        expect(shot.parts, name).toBe(BOLT_FX[(ref as { element: number }).element]);
        expect(shot.parts).toHaveLength(4);
        // the drawing flies right: mirrored when it travels left, and turned less than a quarter
        expect(shot.mirror).toBe(by === "rival");
        for (const t of shot.tilt) expect(Math.abs(t), name).toBeLessThan(85);
        const dir = (by === "me" ? 1 : -1) * Math.sign(shot.arc);
        if (shot.arc) expect(shot.tilt[0] * dir).toBeLessThan(shot.tilt[1] * dir);
      }
      if (spec.reach === "ranged" && spec.waves) {
        // spots run from the attacker to the target, all inside the beat
        expect(wave).toHaveLength(spec.waves.flat().length + 1);
        const dir = by === "me" ? 1 : -1;
        const rows = spec.waves.map((r) => r.length);
        const middle = rows.map((n, i) => wave.slice(rows.slice(0, i).reduce((p, q) => p + q, 0)).slice(0, n)).map((r) => r.reduce((p, w) => p + w.x, 0) / r.length);
        for (let i = 1; i < middle.length; i++) expect((middle[i]! - middle[i - 1]!) * dir, name).toBeGreaterThan(0);
        expect((wave.at(-1)!.x - middle.at(-1)!) * dir, name).toBeGreaterThan(0);
        for (const w of wave) {
          expect(w.parts[0]).toBe(QUAKE_FX[0]);
          expect(w.at + w.parts.length * w.frame).toBeLessThanOrEqual(beat.ms + 2);
        }
      } else expect(wave, name).toEqual([]);
      // the spikes come up at the target on the contact: a stomp's wave, or a slam landing there
      if ((spec.reach === "ranged" && spec.waves) || (spec.reach === "melee" && spec.wave)) {
        expect(hit, name).toHaveLength(1);
        expect(hit[0]!.at).toBe(0);
        expect(hit[0]!.parts).toEqual(QUAKE_FX.slice(1));
      } else expect(hit, name).toEqual([]);
      if (isRanged(move)) expect(trail, name).toBeNull();
      else {
        expect(trail!.parts, name).toBe(DASH_FX);
        expect(trail!.mirror).toBe(by === "rival");
      }
      // a hunchling never shows an element
      if (ref.kind === "hatchling") expect([plan.element[by], shots], name).toEqual([null, []]);
    }
  });

  it("keeps every effect inside the stage, and the crit ring around the target", () => {
    for (const { name, plan } of everyMove()) {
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
            const p = pathOf(plan, who, moveOf(beat.strike!, plan));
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
