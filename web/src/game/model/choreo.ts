// Strike choreography: who moves where and when, for each beat of the playback timeline (playback.ts).
//
// The timeline already says WHEN a strike happens (wind-up, hit-stop, impact) and what it shows; this module only adds
// WHERE the creatures' frame boxes go, so a hit reads as contact instead of two creatures playing frames on their own
// spots. Melee creatures cross the stage along the line between the two feet and touch the target on the frame the hit
// lands (the end of the wind-up, the moment the damage pops); ranged creatures stay home and send their element's drawn
// effect across. Afterwards the attacker recoils home and the target is knocked back by the hit's size.
//
// What is hidden stays hidden: the approach is the same for every strike of a creature (a crit or a big hit shows only
// from the contact on, with the number); a hunchling's element is never public, so it never throws an element shot.
// Reduced motion: no travel, no shot, no knockback (the in-place drawn frames only).
//
// Geometry is in stage units (cqw: the 16:9 stage is 100 wide and 56.25 high).
import { creatureEntry, hasBack, type ArtManifest, type CreatureRef, type Element, type View } from "../../art/manifest";
import { BOLT_FX, CRIT_RING_FX, DASH_FX, EFFECTIVE_FX, QUAKE_FX } from "../../art/ui";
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

// ---- styles ------------------------------------------------------------------------------------------------------------

/**
 * How a creature strikes, read from its drawn attack frames:
 * - hop: a hopping leap onto the target (the hunchling hops in its frames; its element is hidden, so no shot)
 * - charge: a running body slam (magmaback's shoulder, quartzram's horns)
 * - roll: curled into a ball, rolling across (geodillo's frames 3-6 are a ball)
 * - dive: a low swooping dive (riptide)
 * - bolt: a drawn element shot in a straight line (embermoth's ember burst, thornspring's leaf slash)
 * - lob: an element shot thrown in an arc (shellwhale's spout)
 * - quake: a stomp whose crack wave runs along the ground to the target (fungolem slams the ground)
 */
export type StrikeStyle = "hop" | "charge" | "roll" | "dive" | "bolt" | "lob" | "quake";

/** Style per creature folder (manifest name). Fire, Grass and Water each get one ranged and one melee creature. */
export const STYLE_BY_CREATURE: Readonly<Record<string, StrikeStyle>> = {
  hunchling: "hop",
  embermoth: "bolt",
  magmaback: "charge",
  thornspring: "bolt",
  fungolem: "quake",
  quartzram: "charge",
  geodillo: "roll",
  riptide: "dive",
  shellwhale: "lob",
};

export const isRanged = (s: StrikeStyle) => s === "bolt" || s === "lob" || s === "quake";

export function styleOf(m: ArtManifest, ref: CreatureRef): StrikeStyle {
  // a hunchling never throws: its element is not public
  if (ref.kind === "hatchling") return "hop";
  return STYLE_BY_CREATURE[creatureEntry(m, ref).name] ?? "charge";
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

/** Share of the foot-to-foot way at which the attacker's body (scaled for depth) touches the target's body. */
export function contactShare(att: Box, tgt: Box, scale: number): number {
  const dx = tgt.footX - att.footX;
  const dy = tgt.footY - att.footY;
  const want = CONTACT_OVERLAP * Math.min(att.bodyW * scale, tgt.bodyW);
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
  style: Record<Who, StrikeStyle>;
  path: Record<Who, Path>;
  boxes: Record<Who, Box>;
  /** Each side's PUBLIC element: an evolved creature's; null for a hunchling (hidden), which so never shows one. */
  element: Record<Who, Element | null>;
};

/** The element a creature may show: an evolved creature's species shows its element, a hunchling's is hidden. */
export function publicElement(m: ArtManifest, ref: CreatureRef): Element | null {
  return ref.kind === "creature" ? (creatureEntry(m, ref).element as Element | null) : null;
}

export function stagePlan(m: ArtManifest, refs: Record<Who, CreatureRef>, boxes: Record<Who, Box> = { me: frameBox(m, "me", refs.me), rival: frameBox(m, "rival", refs.rival) }): StagePlan {
  const style = { me: styleOf(m, refs.me), rival: styleOf(m, refs.rival) };
  const path = (who: Who): Path => {
    const att = boxes[who];
    const tgt = boxes[who === "me" ? "rival" : "me"];
    const ranged = isRanged(style[who]);
    const scale = ranged ? 1 : DEPTH_SCALE[who];
    const k = ranged ? CAST_SHARE : contactShare(att, tgt, scale);
    return { tx: (tgt.footX - att.footX) * k, ty: (tgt.footY - att.footY) * k, scale };
  };
  const element = { me: publicElement(m, refs.me), rival: publicElement(m, refs.rival) };
  return { style, path: { me: path("me"), rival: path("rival") }, boxes, element };
}

// ---- per-beat motion ---------------------------------------------------------------------------------------------------

/** Share of the wind-up spent pulling back before the dash (the rest is the travel into contact). */
export const PULL_BACK = 0.3;
/** Pull-back distance as a share of the travel (Surge: twice as much, the sticker already showed). */
export const BACK = { plain: 0.08, surge: 0.16 } as const;
/** The attacker's way home after the hit-stop (ms). */
export const RETURN_MS = 520;
/** The target's knockback (ms) and distance per size class (cqw along the line of the strike). */
export const KNOCK_MS = 420;
export const KNOCK: Record<SizeClass | "crit", number> = { light: 1, medium: 2, heavy: 3.4, crit: 4.4 };
/** Height of the arc of a hop or dive (share of the attacker's body height); a roll's turns. */
export const LIFT: Partial<Record<StrikeStyle, number>> = { hop: 0.35, dive: 0.12 };
export const SPIN_TURNS = 1;
/** A shot leaves this far into the wind-up and lands on its end (the contact). */
export const SHOT_LAUNCH = 0.4;

export type Motion =
  | { kind: "none" }
  /** Wind-up: pull back, then travel to the contact offset; ends exactly with the beat (the contact). */
  | { kind: "dash"; ms: number; tx: number; ty: number; scale: number; back: number; lift: number; spin: number }
  /** Hit-stop: held at the contact offset. */
  | { kind: "hold"; tx: number; ty: number; scale: number }
  /** After the hit-stop: from the contact offset back home with a little recoil. */
  | { kind: "return"; ms: number; tx: number; ty: number; scale: number }
  /** The target, after the hit-stop: knocked back along the strike's line and home again. */
  | { kind: "knock"; ms: number; kx: number; ky: number };

const NONE: Motion = { kind: "none" };

export function motionOf(beat: Beat, who: Who, plan: StagePlan | null, reduced: boolean): Motion {
  const s = beat.strike;
  if (!s || !plan || reduced) return NONE;
  if (s.by === who) {
    const p = plan.path[who];
    const style = plan.style[who];
    if (s.phase === "windup") {
      const lift = (LIFT[style] ?? 0) * plan.boxes[who].bodyH;
      const spin = style === "roll" ? SPIN_TURNS * 360 * (who === "me" ? 1 : -1) : 0;
      return { kind: "dash", ms: beat.ms, ...p, back: s.surge ? BACK.surge : BACK.plain, lift, spin };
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

/** A ranged strike's shot, shown during the wind-up: from just ahead of the attacker's chest to the target's centre. */
export type Shot = {
  id: number;
  kind: "bolt" | "lob" | "quake";
  by: Who;
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Delay into the wind-up and flight time (ms); delay + fly = the wind-up: the shot lands on the contact. */
  delay: number;
  fly: number;
  /** Arc height of a lob (cqw). */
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

export function shotOf(beat: Beat, plan: StagePlan | null, reduced: boolean): Shot | null {
  const s = beat.strike;
  if (!s || !plan || reduced || s.phase !== "windup") return null;
  const style = plan.style[s.by];
  if (style !== "bolt" && style !== "lob" && style !== "quake") return null;
  const att = plan.boxes[s.by];
  const tgt = plan.boxes[s.by === "me" ? "rival" : "me"];
  const p = plan.path[s.by];
  const ground = style === "quake";
  const ahead = ground ? 0 : att.bodyW * SHOT_AHEAD * Math.sign(tgt.footX - att.footX);
  const from = { x: att.footX + p.tx + ahead, y: att.footY + p.ty - (ground ? 0 : att.bodyH * 0.55) };
  const to = { x: tgt.footX, y: tgt.footY - (ground ? 0 : tgt.bodyH * 0.5) };
  const delay = Math.round(beat.ms * SHOT_LAUNCH);
  const arc = style === "lob" ? STAGE_H * 0.22 : 0;
  const element = plan.element[s.by];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const sign = dx < 0 ? -1 : 1;
  // a lob points up when it leaves and down when it lands (softer than the true tangent: the flight speeds up)
  const tilt = (rise: number) => (Math.atan2((dy + rise) * sign, dx * sign) * 180) / Math.PI;
  return {
    id: s.id,
    kind: style,
    by: s.by,
    from,
    to,
    delay,
    fly: beat.ms - delay,
    arc,
    parts: ground ? QUAKE_FX : element === null ? [] : (BOLT_FX[element] ?? []),
    width: ground ? quakeWidth(plan, to.y) : plan.boxes.rival.bodyH * BOLT_OF_RIVAL_HEIGHT * (s.by === "rival" ? BOLT_NEAR : 1),
    mirror: dx < 0,
    tilt: [tilt(-2.5 * arc), tilt(2.5 * arc)],
  };
}

// ---- drawn effects along a strike ----------------------------------------------------------------------------------------

/** A drawn effect placed on the stage: its frames, centre or anchor point, width (cqw) and when it starts in its beat. */
export type Wave = { parts: readonly string[]; x: number; y: number; width: number; at: number; frame: number };

/** The crack wave is as wide as ~1.3 bodies of the far rival, and bigger nearer the camera (lower on the stage). */
const quakeWidth = (plan: StagePlan, y: number) => Math.min(plan.boxes.rival.bodyH * 1.1, 17) * (0.6 + 0.9 * (y / STAGE_H));
/** Where the wave comes up on its way (share of the line between the feet); the last one, at the target, is the contact. */
export const QUAKE_STEPS = [0.32, 0.66] as const;
/** The wave starts when the arms come down in the drawing, a little later than a shot leaves. */
export const QUAKE_LAUNCH = 0.5;

/**
 * A stomp's crack wave. Wind-up: it breaks the ground at two spots on the way (crack, spikes, rubble: done by the
 * contact), then the first crack opens under the target. Hit-stop: the spikes come up at the target, then the rubble;
 * the impact beat keeps that wave (same for every hit, so it tells nothing about its size).
 */
export function quakeOf(beat: Beat, plan: StagePlan | null, reduced: boolean): Wave[] {
  const s = beat.strike;
  if (!s || !plan || reduced || plan.style[s.by] !== "quake") return [];
  const att = plan.boxes[s.by];
  const tgt = plan.boxes[s.by === "me" ? "rival" : "me"];
  const spot = (k: number) => {
    const y = att.footY + (tgt.footY - att.footY) * k;
    // near the foot of the stage the wave is kept inside it
    const width = quakeWidth(plan, y);
    return { x: att.footX + (tgt.footX - att.footX) * k, y: Math.min(y, STAGE_H - width * 0.04), width };
  };
  if (s.phase !== "windup") return [{ ...spot(1), parts: QUAKE_FX.slice(1), at: 0, frame: 110 }];
  const launch = Math.round(beat.ms * QUAKE_LAUNCH);
  const frame = Math.round(((beat.ms - launch) * 0.6) / QUAKE_FX.length);
  const last = beat.ms - frame;
  const gap = (last - launch) / QUAKE_STEPS.length;
  return [...QUAKE_STEPS.map((k, i) => ({ ...spot(k), parts: QUAKE_FX, at: Math.round(launch + gap * i), frame })), { ...spot(1), parts: QUAKE_FX.slice(0, 1), at: last, frame }];
}

/** Speed lines and dust behind a melee attacker (they move with it): once over the travel, the last frame at the contact. */
export type Trail = { parts: readonly string[]; /** Right end (left end when mirrored): the runner's rear foot at home. */ x: number; y: number; width: number; mirror: boolean };

/** Where the rear foot is (share of the body width from its middle), and the widest trail (cqw). */
export const TRAIL_REAR = 0.36;
export const TRAIL_MAX = 26;

export function trailOf(beat: Beat, who: Who, plan: StagePlan | null, reduced: boolean): Trail | null {
  const s = beat.strike;
  // the hit-stop keeps it (the drawing fades there by itself)
  if (!s || !plan || reduced || s.by !== who || s.phase === "impact" || isRanged(plan.style[who])) return null;
  const b = plan.boxes[who];
  const mirror = who === "rival";
  // at the rear foot, so the lines show behind the body instead of under it (the stage cuts them at its edge at first)
  return { parts: DASH_FX, x: b.footX + (mirror ? 1 : -1) * b.bodyW * TRAIL_REAR, y: b.footY, width: Math.min(Math.max(b.bodyH, b.bodyW * 0.9) * 0.95, TRAIL_MAX), mirror };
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
