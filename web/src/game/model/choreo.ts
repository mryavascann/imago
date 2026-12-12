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
import { creatureEntry, hasBack, type ArtManifest, type CreatureRef, type View } from "../../art/manifest";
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
 * - bolt: a spinning element shot in a straight line (embermoth's ember burst, thornspring's leaf slash)
 * - lob: an element shot thrown in an arc (shellwhale's spout)
 * - quake: a stomp whose dust runs along the ground to the target (fungolem slams the ground)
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
export type StagePlan = { style: Record<Who, StrikeStyle>; path: Record<Who, Path>; boxes: Record<Who, Box> };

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
  return { style, path: { me: path("me"), rival: path("rival") }, boxes };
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

/** A ranged strike's shot, shown during the wind-up: from the attacker's chest to the target's centre. */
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
};

export function shotOf(beat: Beat, plan: StagePlan | null, reduced: boolean): Shot | null {
  const s = beat.strike;
  if (!s || !plan || reduced || s.phase !== "windup") return null;
  const style = plan.style[s.by];
  if (style !== "bolt" && style !== "lob" && style !== "quake") return null;
  const att = plan.boxes[s.by];
  const tgt = plan.boxes[s.by === "me" ? "rival" : "me"];
  const p = plan.path[s.by];
  const ground = style === "quake";
  const from = { x: att.footX + p.tx, y: att.footY + p.ty - (ground ? 0 : att.bodyH * 0.55) };
  const to = { x: tgt.footX, y: tgt.footY - (ground ? 0 : tgt.bodyH * 0.5) };
  const delay = Math.round(beat.ms * SHOT_LAUNCH);
  return { id: s.id, kind: style, by: s.by, from, to, delay, fly: beat.ms - delay, arc: style === "lob" ? STAGE_H * 0.22 : 0 };
}
