// Strike choreography: who moves where and when, for each beat of the playback timeline (playback.ts).
//
// The timeline already says WHEN a strike happens (wind-up, hit-stop, impact) and what it shows; this module only adds
// WHERE the creatures' frame boxes go, so a hit reads as contact instead of two creatures playing frames on their own
// spots. Each creature has three attack moves (moves.ts). On a melee move it crosses the stage and touches the target on
// the frame the hit lands (the end of the wind-up, the moment the damage pops); on a ranged one it stays home and sends
// its element's drawn effect across. Afterwards the attacker recoils home and the target is knocked back by the hit's size.
//
// What is hidden stays hidden: the move is picked from the battle's number and the strike's place in it, never from the
// hit (a crit or a big hit shows only from the contact on, with the number); a hunchling's element is never public, so it
// never throws an element shot.
// Reduced motion: no travel, no shot, no knockback (the in-place drawn frames only).
//
// Geometry is in stage units (cqw: the 16:9 stage is 100 wide and 56.25 high).
import { creatureEntry, hasBack, type ArtManifest, type CreatureRef, type Element, type View } from "../../art/manifest";
import { BOLT_FX, CRIT_RING_FX, DASH_FX, EFFECTIVE_FX, QUAKE_FX } from "../../art/ui";
import { isRanged, moveIndex, moveSpec, MOVES_BY_CREATURE, type Ease, type GroundKey, type MoveId, type Spot } from "./moves";
import type { Beat, SizeClass } from "./playback";
import type { Who } from "./script";

export const STAGE_W = 100;
export const STAGE_H = 56.25;

/**
 * Foot position and horizontal anchor of each side, the frame-box height (share of the stage height) every creature
 * gets by the global scale rule (`base`), and the cap on the creature's own idle body (`cap`, share of the stage
 * height): the own creature is at most ~55% of the stage, the rival at most ~30%.
 */
export const PLACE = {
  me: { x: 0.26, foot: 0.985, base: 0.92, cap: 0.55 },
  rival: { x: 0.7, foot: 0.62, base: 0.52, cap: 0.3 },
} as const;

/** Which drawings a side shows: the own creature from behind (when its whole back view is drawn), the rival from the front. */
export const viewOf = (m: ArtManifest, who: Who, ref: CreatureRef): View => (who === "me" && hasBack(m, ref) ? "back" : "front");

export type Box = {
  left: number;
  top: number;
  width: number;
  height: number;
  footX: number;
  footY: number;
  /** The idle body's height and width on the stage. */
  bodyH: number;
  bodyW: number;
};

/** The frame box of a side on the stage (cqw). */
export function frameBox(m: ArtManifest, who: Who, ref: CreatureRef): Box {
  const p = PLACE[who];
  const size = creatureEntry(m, ref).idleSize?.[viewOf(m, who, ref)];
  // frame-box height: the global rule, shrunk so the idle body stays within the cap
  const boxH = size ? Math.min(p.base, (p.cap * m.frameSize.height) / size.height) : p.base;
  const h = boxH * STAGE_H;
  const w = (h * m.frameSize.width) / m.frameSize.height;
  return {
    left: p.x * STAGE_W - (w * m.anchorX) / m.frameSize.width,
    top: p.foot * STAGE_H - (h * m.footY) / m.frameSize.height,
    width: w,
    height: h,
    footX: p.x * STAGE_W,
    footY: p.foot * STAGE_H,
    bodyH: ((size?.height ?? m.footY * 0.5) / m.frameSize.height) * h,
    bodyW: ((size?.width ?? m.frameSize.width * 0.4) / m.frameSize.width) * w,
  };
}

// ---- moves -------------------------------------------------------------------------------------------------------------

/** The attack moves of a creature (moves.ts), in the order its turns go through. */
export function movesOf(m: ArtManifest, ref: CreatureRef): readonly MoveId[] {
  // a hunchling never throws: its element is not public
  return MOVES_BY_CREATURE[ref.kind === "hatchling" ? m.hatchling : creatureEntry(m, ref).name] ?? ["charge"];
}

// ---- contact -----------------------------------------------------------------------------------------------------------

/** Depth: the own creature shrinks a little going back toward the rival; the rival grows a little coming forward. */
export const DEPTH_SCALE: Record<Who, number> = { me: 0.88, rival: 1.12 };
/**
 * How far the idle bodies overlap at contact, as a share of the narrower body: a touch, not a pass-through. More than a
 * bare touch, because at the contact the drawings are not their idle selves: the attacker is in its attack frame and
 * the target in its first hit frame, often narrower (embermoth folds its wings), and those must still meet.
 */
export const CONTACT_OVERLAP = 0.35;
/** Never further than this share of the way (the bodies would pass through each other). */
export const MAX_SHARE = 0.8;
/** A ranged creature's step forward when it throws (share of the way). */
export const CAST_SHARE = 0.05;

type R = { x0: number; x1: number; y0: number; y1: number };
/** The idle body as a rectangle on the stage, its feet moved by (dx, dy) and scaled by `s` around the feet. */
export function bodyRect(b: Box, dx = 0, dy = 0, s = 1): R {
  const fx = b.footX + dx;
  const fy = b.footY + dy;
  return { x0: fx - (b.bodyW * s) / 2, x1: fx + (b.bodyW * s) / 2, y0: fy - b.bodyH * s, y1: fy };
}
const overlapX = (a: R, b: R) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
const overlapY = (a: R, b: R) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);

/** The first touch of a double move: the bodies only just meet, the second touch is the hit. */
export const TAP_OVERLAP = 0.12;

/** Share of the foot-to-foot way at which the attacker's body (scaled for depth) touches the target's body. */
export function contactShare(att: Box, tgt: Box, scale: number, overlap = CONTACT_OVERLAP): number {
  const dx = tgt.footX - att.footX;
  const dy = tgt.footY - att.footY;
  const want = overlap * Math.min(att.bodyW * scale, tgt.bodyW);
  const touches = (k: number) => {
    const a = bodyRect(att, dx * k, dy * k, scale);
    const b = bodyRect(tgt);
    return overlapX(a, b) >= want && overlapY(a, b) > 0;
  };
  if (touches(0)) return 0;
  if (!touches(MAX_SHARE)) return MAX_SHARE;
  let lo = 0;
  let hi = MAX_SHARE;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (touches(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Where a side's frame box goes when it strikes: offset of its feet at the contact frame, and its depth scale. */
export type Path = { tx: number; ty: number; scale: number };
export type StagePlan = {
  /** The battle the moves are picked for (its on-chain number, or a dev page's seed). */
  battle: string;
  moves: Record<Who, readonly MoveId[]>;
  /** Both sides are the same creature: they share one turn through its moves, so neither copies the other. */
  same: boolean;
  /** Dev pages only: always this move. */
  force?: Partial<Record<Who, MoveId>>;
  /** A melee move's way to the target; `tap`: share of it at which the bodies just touch. */
  path: Record<Who, Path & { tap: number }>;
  /** A ranged move's step. */
  step: Record<Who, Path>;
  boxes: Record<Who, Box>;
  /** Each side's PUBLIC element: an evolved creature's; null for a hunchling (hidden), which so never shows one. */
  element: Record<Who, Element | null>;
};

/** The element a creature may show: an evolved creature's species shows its element, a hunchling's is hidden. */
export function publicElement(m: ArtManifest, ref: CreatureRef): Element | null {
  return ref.kind === "creature" ? (creatureEntry(m, ref).element as Element | null) : null;
}

export function stagePlan(
  m: ArtManifest,
  refs: Record<Who, CreatureRef>,
  { battle = "", force, boxes = { me: frameBox(m, "me", refs.me), rival: frameBox(m, "rival", refs.rival) } }: { battle?: string; force?: StagePlan["force"]; boxes?: Record<Who, Box> } = {},
): StagePlan {
  const way = (who: Who) => {
    const att = boxes[who];
    const tgt = boxes[who === "me" ? "rival" : "me"];
    return { att, tgt, dx: tgt.footX - att.footX, dy: tgt.footY - att.footY };
  };
  const path = (who: Who) => {
    const { att, tgt, dx, dy } = way(who);
    const scale = DEPTH_SCALE[who];
    const k = contactShare(att, tgt, scale);
    return { tx: dx * k, ty: dy * k, scale, tap: contactShare(att, tgt, scale, TAP_OVERLAP) / k };
  };
  const step = (who: Who): Path => {
    const { dx, dy } = way(who);
    return { tx: dx * CAST_SHARE, ty: dy * CAST_SHARE, scale: 1 };
  };
  const moves = { me: movesOf(m, refs.me), rival: movesOf(m, refs.rival) };
  const element = { me: publicElement(m, refs.me), rival: publicElement(m, refs.rival) };
  return { battle, moves, same: moves.me === moves.rival, force, path: { me: path("me"), rival: path("rival") }, step: { me: step("me"), rival: step("rival") }, boxes, element };
}

/** The move of a strike: from the battle's number and the strike's place in it only (moves.ts). */
export function moveOf(strike: { id: number; by: Who }, plan: StagePlan): MoveId {
  const own = plan.moves[strike.by];
  return plan.force?.[strike.by] ?? own[moveIndex(plan.battle, strike.id, own.length, plan.same)]!;
}

/** Where the attacker stands on the contact of that move. */
export const pathOf = (plan: StagePlan, who: Who, move: MoveId): Path => {
  const { tx, ty, scale } = isRanged(move) ? plan.step[who] : plan.path[who];
  return { tx, ty, scale };
};

// ---- per-beat motion ---------------------------------------------------------------------------------------------------

/** Pull-back distance as a share of the travel (Surge: twice as much, the sticker already showed). */
export const BACK = { plain: 0.08, surge: 0.16 } as const;
/** The attacker's way home after the hit-stop (ms). */
export const RETURN_MS = 520;
/** The target's knockback (ms) and distance per size class (cqw along the line of the strike). */
export const KNOCK_MS = 420;
export const KNOCK: Record<SizeClass | "crit", number> = { light: 1, medium: 2, heavy: 3.4, crit: 4.4 };
/** The top of a leap stays this far under the stage's upper edge (cqw). */
export const HEADROOM = 4;

/** One moment of the feet (offset in cqw, depth scale) and of the body over them (cqw up, degrees: an even turn); `ease` runs to the next. */
export type GroundPose = { t: number; x: number; y: number; sc: number; ease?: Ease };
export type AirPose = { t: number; up: number; rot: number; ease?: Ease };

export type Motion =
  | { kind: "none" }
  /** Wind-up: the move's track, ending exactly with the beat at the contact offset (tx, ty, scale). */
  | { kind: "dash"; ms: number; tx: number; ty: number; scale: number; move: MoveId; ground: GroundPose[]; air: AirPose[]; /** Stamp dust under the feet (ms into the beat). */ dust: number | null }
  /** Hit-stop: held at the contact offset. */
  | { kind: "hold"; tx: number; ty: number; scale: number }
  /** After the hit-stop: from the contact offset back home with a little recoil. */
  | { kind: "return"; ms: number; tx: number; ty: number; scale: number }
  /** The target, after the hit-stop: knocked back along the strike's line and home again. */
  | { kind: "knock"; ms: number; kx: number; ky: number };

/** A cubic-bezier timing function at `x` (0..1). */
export function easeAt(e: Ease | undefined, x: number): number {
  if (!e || x <= 0 || x >= 1) return Math.min(1, Math.max(0, x));
  const b = (a: number, c: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * c * u * u * (1 - u) + u ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (b(e[0], e[2], mid) < x) lo = mid;
    else hi = mid;
  }
  return b(e[1], e[3], (lo + hi) / 2);
}

function between<K extends { t: number; ease?: Ease }>(keys: readonly K[], t: number): { a: K; b: K; u: number } {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1]!.t <= t) i++;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  return { a, b, u: easeAt(a.ease, (t - a.t) / (b.t - a.t)) };
}

/** Feet and body at `t` (0..1) of a wind-up, as the browser plays the tracks. */
export function poseAt(d: { ground: readonly GroundPose[]; air: readonly AirPose[] }, t: number): { x: number; y: number; sc: number; up: number; rot: number } {
  const g = between(d.ground, t);
  const a = between(d.air, t);
  const mix = (p: number, q: number, u: number) => p + (q - p) * u;
  return { x: mix(g.a.x, g.b.x, g.u), y: mix(g.a.y, g.b.y, g.u), sc: mix(g.a.sc, g.b.sc, g.u), up: mix(a.a.up, a.b.up, a.u), rot: mix(a.a.rot, a.b.rot, (t - a.a.t) / (a.b.t - a.a.t)) };
}

/** A move's tracks on this stage: shares turned into cqw, kept inside the stage (feet over its foot, leaps under its top). */
function tracks(plan: StagePlan, who: Who, move: MoveId, surge: boolean): { ground: GroundPose[]; air: AirPose[] } {
  const spec = moveSpec(move);
  const box = plan.boxes[who];
  const p = pathOf(plan, who, move);
  const back = surge ? BACK.surge : BACK.plain;
  const len = Math.hypot(p.tx, p.ty) || 1;
  const at = (k: GroundKey["k"]) => (k === "back" ? -back : k === "tap" ? plan.path[who].tap : k);
  const ground = spec.ground.map((g): GroundPose => {
    const k = at(g.k);
    const side = (g.side ?? 0) * len;
    return {
      t: g.t,
      x: p.tx * k + (-p.ty / len) * side,
      // pulled back or swung out, the feet still stand on the stage
      y: Math.min(p.ty * k + (p.tx / len) * side, STAGE_H - box.footY),
      sc: 1 + (p.scale - 1) * Math.min(1, Math.max(0, k)),
      ease: g.ease,
    };
  });
  const turn = who === "me" ? 1 : -1;
  const air = spec.air.map((a): AirPose => ({ t: a.t, up: a.up * box.bodyH, rot: (a.rot ?? 0) * turn, ease: a.ease }));
  let fit = 1;
  for (let t = 0; t <= 1; t += 0.02) {
    const q = poseAt({ ground, air }, t);
    if (q.up > 0.01) fit = Math.min(fit, Math.max(0, box.footY + q.y - box.bodyH * q.sc - HEADROOM) / (q.up * q.sc));
  }
  return { ground, air: air.map((a) => ({ ...a, up: a.up * fit })) };
}

const NONE: Motion = { kind: "none" };

export function motionOf(beat: Beat, who: Who, plan: StagePlan | null, reduced: boolean): Motion {
  const s = beat.strike;
  if (!s || !plan || reduced) return NONE;
  if (s.by === who) {
    const move = moveOf(s, plan);
    const p = pathOf(plan, who, move);
    if (s.phase === "windup") {
      const dust = moveSpec(move).dust;
      return { kind: "dash", ms: beat.ms, ...p, move, ...tracks(plan, who, move, s.surge), dust: dust === undefined ? null : Math.round(beat.ms * dust) };
    }
    if (s.phase === "stop") return { kind: "hold", ...p };
    return { kind: "return", ms: Math.min(RETURN_MS, beat.ms), ...p };
  }
  if (s.phase !== "impact" || !s.size) return NONE;
  const att = plan.boxes[s.by];
  const tgt = plan.boxes[who];
  const dx = tgt.footX - att.footX;
  const dy = tgt.footY - att.footY;
  const len = Math.hypot(dx, dy) || 1;
  const d = KNOCK[s.crit ? "crit" : s.size];
  return { kind: "knock", ms: Math.min(KNOCK_MS, beat.ms), kx: (dx / len) * d, ky: (dy / len) * d };
}

/** One of a ranged move's shots, shown during the wind-up: from just ahead of the attacker's chest into the target's body. */
export type Shot = {
  id: number;
  /** Straight, or thrown in an arc. */
  kind: "bolt" | "lob";
  by: Who;
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Delay into the wind-up and flight time (ms); delay + fly = the wind-up: the shot lands on the contact. */
  delay: number;
  fly: number;
  /** Arc height (cqw); below the straight line when negative. */
  arc: number;
  /** The drawn frames (they loop while a bolt flies); empty when the element has no drawn shot. */
  parts: readonly string[];
  /** Width of the drawing on the stage (cqw). */
  width: number;
  /** The drawings fly right: a shot travelling left is mirrored, then turned by `tilt` (degrees, start and landing). */
  mirror: boolean;
  tilt: readonly [number, number];
};

/** Width of a flying shot: a share of the (far, smaller) rival's body, bigger when it flies toward the camera. */
export const BOLT_OF_RIVAL_HEIGHT = 1.25;
export const BOLT_NEAR = 1.3;
/** A shot leaves this far ahead of the chest (share of the attacker's body width): its tip shows as it leaves. */
export const SHOT_AHEAD = 0.3;

/** The shots of a ranged move (one, or a few that land together), all on the contact. */
export function shotsOf(beat: Beat, plan: StagePlan | null, reduced: boolean): Shot[] {
  const s = beat.strike;
  if (!s || !plan || reduced || s.phase !== "windup") return [];
  const spec = moveSpec(moveOf(s, plan));
  if (spec.reach !== "ranged" || !spec.throws) return [];
  const att = plan.boxes[s.by];
  const tgt = plan.boxes[s.by === "me" ? "rival" : "me"];
  const p = plan.step[s.by];
  const from = { x: att.footX + p.tx + att.bodyW * SHOT_AHEAD * Math.sign(tgt.footX - att.footX), y: att.footY + p.ty - att.bodyH * 0.55 };
  const element = plan.element[s.by];
  const width = plan.boxes.rival.bodyH * BOLT_OF_RIVAL_HEIGHT * (s.by === "rival" ? BOLT_NEAR : 1);
  return spec.throws.map((th): Shot => {
    const to = { x: tgt.footX + tgt.bodyW * th.dx, y: tgt.footY - tgt.bodyH * (0.5 - th.dy) };
    const delay = Math.round(beat.ms * th.at);
    const arc = STAGE_H * th.arc;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const sign = dx < 0 ? -1 : 1;
    // a lob points up when it leaves and down when it lands (softer than the true tangent: the flight speeds up)
    const tilt = (rise: number) => (Math.atan2((dy + rise) * sign, dx * sign) * 180) / Math.PI;
    return {
      id: s.id,
      kind: arc === 0 ? "bolt" : "lob",
      by: s.by,
      from,
      to,
      delay,
      fly: beat.ms - delay,
      arc,
      parts: element === null ? [] : (BOLT_FX[element] ?? []),
      width: width * th.size,
      mirror: dx < 0,
      tilt: [tilt(-2.5 * arc), tilt(2.5 * arc)],
    };
  });
}

// ---- drawn effects along a strike ----------------------------------------------------------------------------------------

/** A drawn effect placed on the stage: its frames, centre or anchor point, width (cqw) and when it starts in its beat. */
export type Wave = { parts: readonly string[]; x: number; y: number; width: number; at: number; frame: number };

/** The crack wave is as wide as ~1.3 bodies of the far rival, and bigger nearer the camera (lower on the stage). */
const quakeWidth = (plan: StagePlan, y: number) => Math.min(plan.boxes.rival.bodyH * 1.1, 17) * (0.6 + 0.9 * (y / STAGE_H));
/** The wave starts when the arms come down in the drawing, a little later than a shot leaves. */
export const QUAKE_LAUNCH = 0.5;

/**
 * A stomp's crack wave. Wind-up: it breaks the ground at the move's spots on the way (crack, spikes, rubble: done by the
 * contact), then the first crack opens under the target. Hit-stop: the spikes come up at the target, then the rubble;
 * the impact beat keeps that wave (same for every hit, so it tells nothing about its size). A slam lands on the target
 * itself: only the wave under it, from the contact on.
 */
export function quakeOf(beat: Beat, plan: StagePlan | null, reduced: boolean): Wave[] {
  const s = beat.strike;
  if (!s || !plan || reduced) return [];
  const spec = moveSpec(moveOf(s, plan));
  const steps = spec.reach === "ranged" ? spec.waves : spec.wave ? [] : undefined;
  if (!steps) return [];
  const att = plan.boxes[s.by];
  const tgt = plan.boxes[s.by === "me" ? "rival" : "me"];
  const dx = tgt.footX - att.footX;
  const dy = tgt.footY - att.footY;
  const spot = ({ k, side, size }: Spot) => {
    const y = att.footY + dy * k + dx * side;
    // near the foot of the stage the wave is kept inside it
    const width = quakeWidth(plan, Math.min(y, STAGE_H)) * size;
    return { x: att.footX + dx * k - dy * side, y: Math.min(y, STAGE_H - width * 0.04), width };
  };
  const target = spot({ k: 1, side: 0, size: 1 });
  if (s.phase !== "windup") return [{ ...target, parts: QUAKE_FX.slice(1), at: 0, frame: 110 }];
  if (!steps.length) return [];
  const launch = Math.round(beat.ms * QUAKE_LAUNCH);
  const frame = Math.round(((beat.ms - launch) * 0.6) / QUAKE_FX.length);
  const last = beat.ms - frame;
  const gap = (last - launch) / steps.length;
  return [...steps.flatMap((row, i) => row.map((w) => ({ ...spot(w), parts: QUAKE_FX, at: Math.round(launch + gap * i), frame }))), { ...target, parts: QUAKE_FX.slice(0, 1), at: last, frame }];
}

/** Speed lines and dust behind a melee attacker (they move with it): once over the last rush, the last frame at the contact. */
export type Trail = { /** When the rush starts (share of the wind-up). */ rush: number; parts: readonly string[]; /** Right end (left end when mirrored): the runner's rear foot at home. */ x: number; y: number; width: number; mirror: boolean };

/** Where the rear foot is (share of the body width from its middle), and the widest trail (cqw). */
export const TRAIL_REAR = 0.36;
export const TRAIL_MAX = 26;

export function trailOf(beat: Beat, who: Who, plan: StagePlan | null, reduced: boolean): Trail | null {
  const s = beat.strike;
  // the hit-stop keeps it (the drawing fades there by itself)
  if (!s || !plan || reduced || s.by !== who || s.phase === "impact") return null;
  const spec = moveSpec(moveOf(s, plan));
  if (spec.reach !== "melee") return null;
  const b = plan.boxes[who];
  const mirror = who === "rival";
  // at the rear foot, so the lines show behind the body instead of under it (the stage cuts them at its edge at first)
  return { rush: spec.rush, parts: DASH_FX, x: b.footX + (mirror ? 1 : -1) * b.bodyW * TRAIL_REAR, y: b.footY, width: Math.min(Math.max(b.bodyH, b.bodyW * 0.9) * 0.95, TRAIL_MAX), mirror };
}

/** Effects of the contact itself: the crit's shock ring (under the hit effect) and the "Very effective" burst (over it). */
export type ContactFx = { id: number; kind: "ring" | "effective"; parts: readonly string[]; x: number; y: number; size: number; still: boolean };

/** Ring and burst sizes as a share of the target's body (its larger side). The far rival is small: more around it. */
export const RING_SIZE: Record<Who, number> = { me: 1.35, rival: 1.95 };
export const EFFECTIVE_SIZE: Record<Who, number> = { me: 0.95, rival: 1.3 };

/**
 * Nothing before the contact: these come with the damage number (`pop`), never on a wind-up. Reduced motion: only the
 * ring, as one still frame (the burst's still would cover the creature; its words are on the number anyway).
 */
export function contactFx(beat: Beat, plan: StagePlan | null, reduced: boolean): ContactFx[] {
  const pop = beat.pop;
  if (!pop || !plan) return [];
  const b = plan.boxes[pop.on];
  const at = (share: number) => {
    const size = Math.min(Math.max(b.bodyH, Math.min(b.bodyW, b.bodyH * 1.2)) * share, STAGE_H * 0.8);
    const inside = (v: number, max: number) => Math.min(max - size / 2, Math.max(size / 2, v));
    return { x: inside(b.footX, STAGE_W), y: inside(b.footY - b.bodyH * 0.5, STAGE_H), size };
  };
  const out: ContactFx[] = [];
  if (pop.crit) out.push({ id: pop.id, kind: "ring", parts: reduced ? CRIT_RING_FX.slice(1, 2) : CRIT_RING_FX, ...at(RING_SIZE[pop.on]), still: reduced });
  if (!reduced && pop.effectiveness?.startsWith("Very")) out.push({ id: pop.id, kind: "effective", parts: EFFECTIVE_FX, ...at(EFFECTIVE_SIZE[pop.on]), still: false });
  return out;
}
