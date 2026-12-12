// The attack moves: what each creature can do on a strike, and which one plays when.
//
// Every move is a track of keys inside the SAME wind-up (playback.ts): it starts at home and its last key is the contact,
// on the frame the damage pops. A melee move has a ground track (how far along the way to the target the feet are) and an
// air track (how high the body is, how far it has turned); a ranged move is a small step and what it sends across.
//
// Which move plays is picked from public, fixed data only (the battle's number and the strike's place in it: round and
// side), so a replay shows the same moves and a move tells nothing about the hit: not its size, not a crit, not the
// effectiveness, not a focus, not a hidden element, not who wins.

/** cubic-bezier(x1, y1, x2, y2) */
export type Ease = readonly [number, number, number, number];
const OUT: Ease = [0.2, 0.7, 0.4, 1];
const RUSH: Ease = [0.55, 0, 0.9, 0.6];
const RISE: Ease = [0.2, 0.6, 0.4, 1];
const FALL: Ease = [0.6, 0, 0.8, 0.4];
const EVEN: Ease = [0.3, 0.2, 0.75, 0.75];
const SOFT: Ease = [0.4, 0, 0.6, 1];

/**
 * Feet along the way: `k` 0 = home, 1 = the contact; "back" = the pull-back, "tap" = the bodies just touch. `side`: off
 * the straight line, as a share of the way's length. `ease` runs to the next key.
 */
export type GroundKey = { t: number; k: number | "back" | "tap"; side?: number; ease?: Ease };
/**
 * Body over the feet: `up` in body heights (the stage fits it under its top edge), `rot` in degrees forward. `ease` is the
 * rise or fall; the turn runs evenly between its keys.
 */
export type AirKey = { t: number; up: number; rot?: number; ease?: Ease };

export type MeleeMove = {
  reach: "melee";
  ground: readonly GroundKey[];
  air: readonly AirKey[];
  /** When the speed lines start: the last rush at the target (share of the wind-up). */
  rush: number;
  /** A crack wave breaks the ground under the target on the contact. */
  wave?: boolean;
  /** Dust under the feet as it leaves the ground (share of the wind-up). */
  dust?: number;
};
/** One flying shot: when it leaves (share of the wind-up), its arc (share of the stage height; negative: below), its size, where it lands (shares of the target's body from its centre). */
export type Throw = { at: number; arc: number; size: number; dx: number; dy: number };
/** One spot where a stomp's wave comes up: share of the line between the feet, and off it (share of its length). */
export type Spot = { k: number; side: number; size: number };
export type RangedMove = { reach: "ranged"; ground: readonly GroundKey[]; air: readonly AirKey[]; throws?: readonly Throw[]; /** Spots that break on one step together. */ waves?: readonly (readonly Spot[])[]; dust?: number };
export type Move = MeleeMove | RangedMove;

const FLAT: readonly AirKey[] = [{ t: 0, up: 0 }, { t: 1, up: 0 }];
/** Pull back, then one accelerating run. */
const RUN: readonly GroundKey[] = [{ t: 0, k: 0, ease: OUT }, { t: 0.3, k: "back", ease: RUSH }, { t: 1, k: 1 }];
/** Pull back, then an even flight (the body is in the air). */
const JUMP: readonly GroundKey[] = [{ t: 0, k: 0, ease: OUT }, { t: 0.28, k: "back", ease: EVEN }, { t: 1, k: 1 }];
/** Touch, fall back, hit: the second touch is the contact. */
const TWICE: readonly GroundKey[] = [{ t: 0, k: 0, ease: OUT }, { t: 0.14, k: "back", ease: RUSH }, { t: 0.5, k: "tap", ease: OUT }, { t: 0.74, k: 0.56, ease: RUSH }, { t: 1, k: 1 }];
const arc = (up: number, rot = 0): readonly AirKey[] => [{ t: 0, up: 0 }, { t: 0.28, up: 0, ease: RISE }, { t: 0.64, up, rot: rot * 0.5, ease: FALL }, { t: 1, up: 0, rot }];

export const MOVES = {
  // ---- melee ----
  /** A straight body slam. */
  charge: { reach: "melee", ground: RUN, air: FLAT, rush: 0.3 },
  /** A high leap that comes down on the target. */
  leap: { reach: "melee", ground: JUMP, air: arc(0.85), rush: 0.28 },
  /** A high leap with a somersault. */
  flip: { reach: "melee", ground: JUMP, air: arc(0.75, 360), rush: 0.28 },
  /** Darts forward, hops back, then lunges. */
  feint: {
    reach: "melee",
    ground: [{ t: 0, k: 0, ease: OUT }, { t: 0.1, k: "back", ease: OUT }, { t: 0.36, k: 0.44, ease: SOFT }, { t: 0.6, k: 0.1, ease: RUSH }, { t: 1, k: 1 }],
    air: [{ t: 0, up: 0 }, { t: 0.36, up: 0, rot: 7, ease: RISE }, { t: 0.48, up: 0.16, rot: -7, ease: FALL }, { t: 0.6, up: 0, rot: -5 }, { t: 1, up: 0 }],
    rush: 0.6,
  },
  /** Two quick touches: a tap, a hop back, and the hit. */
  double: {
    reach: "melee",
    ground: TWICE,
    air: [{ t: 0, up: 0 }, { t: 0.5, up: 0, ease: RISE }, { t: 0.62, up: 0.16, rot: -6, ease: FALL }, { t: 0.74, up: 0, rot: -4 }, { t: 1, up: 0 }],
    rush: 0.14,
  },
  /** Curled up, rolling across. */
  roll: { reach: "melee", ground: RUN, air: [{ t: 0, up: 0 }, { t: 0.3, up: 0 }, { t: 0.6, up: 0, rot: 120 }, { t: 1, up: 0, rot: 360 }], rush: 0.3 },
  /** Rolling in two bounces. */
  bounce: {
    reach: "melee",
    ground: JUMP,
    air: [{ t: 0, up: 0 }, { t: 0.28, up: 0, ease: RISE }, { t: 0.46, up: 0.6, rot: 90, ease: FALL }, { t: 0.66, up: 0, rot: 190, ease: RISE }, { t: 0.82, up: 0.34, rot: 270, ease: FALL }, { t: 1, up: 0, rot: 360 }],
    rush: 0.28,
  },
  /** Rolls in, bounces off and rolls in again. */
  rebound: {
    reach: "melee",
    ground: TWICE,
    air: [{ t: 0, up: 0 }, { t: 0.14, up: 0 }, { t: 0.5, up: 0, rot: 360, ease: RISE }, { t: 0.62, up: 0.22, rot: 290, ease: FALL }, { t: 0.74, up: 0, rot: 220 }, { t: 1, up: 0, rot: 360 }],
    rush: 0.14,
  },
  /** A low swooping dive. */
  dive: { reach: "melee", ground: RUN, air: [{ t: 0, up: 0 }, { t: 0.3, up: 0, ease: RISE }, { t: 0.68, up: 0.12, ease: FALL }, { t: 1, up: 0 }], rush: 0.3 },
  /** Out of the water: up nose first, down nose first. */
  breach: { reach: "melee", ground: JUMP, air: [{ t: 0, up: 0 }, { t: 0.28, up: 0, rot: -16, ease: RISE }, { t: 0.62, up: 0.75, rot: 6, ease: FALL }, { t: 0.88, up: 0.2, rot: 18 }, { t: 1, up: 0 }], rush: 0.28 },
  /** In on an S-shaped line. */
  weave: {
    reach: "melee",
    ground: [{ t: 0, k: 0, ease: OUT }, { t: 0.24, k: "back", ease: SOFT }, { t: 0.5, k: 0.34, side: 0.2, ease: SOFT }, { t: 0.76, k: 0.68, side: -0.16, ease: EVEN }, { t: 1, k: 1 }],
    air: [{ t: 0, up: 0 }, { t: 0.24, up: 0.05, rot: 0, ease: SOFT }, { t: 0.5, up: 0.08, rot: 9, ease: SOFT }, { t: 0.76, up: 0.08, rot: -9, ease: SOFT }, { t: 1, up: 0 }],
    rush: 0.24,
  },
  /** Wings up, then down at the target. */
  swoop: { reach: "melee", ground: [{ t: 0, k: 0, ease: OUT }, { t: 0.38, k: "back", ease: RUSH }, { t: 1, k: 1 }], air: [{ t: 0, up: 0, ease: RISE }, { t: 0.4, up: 0.5, rot: -8, ease: SOFT }, { t: 0.8, up: 0.2, rot: 12 }, { t: 1, up: 0 }], rush: 0.38 },
  /** A heavy belly flop. */
  flop: { reach: "melee", ground: JUMP, air: [{ t: 0, up: 0 }, { t: 0.28, up: 0, ease: RISE }, { t: 0.6, up: 0.42, rot: -12, ease: FALL }, { t: 1, up: 0 }], rush: 0.28 },
  /** Jumps over and comes down stomping. */
  slam: { reach: "melee", ground: JUMP, air: arc(0.6), rush: 0.28, wave: true, dust: 0.26 },
  // ---- ranged ----
  /** One shot, straight. */
  bolt: { reach: "ranged", ground: RUN, air: FLAT, throws: [{ at: 0.4, arc: 0, size: 1, dx: 0, dy: 0 }] },
  /** Three shots, fanned out, landing together. */
  volley: {
    reach: "ranged",
    ground: RUN,
    air: FLAT,
    throws: [
      { at: 0.36, arc: 0.17, size: 0.7, dx: 0, dy: -0.18 },
      { at: 0.42, arc: -0.12, size: 0.7, dx: 0, dy: 0.18 },
      { at: 0.48, arc: 0.02, size: 0.78, dx: 0, dy: 0 },
    ],
  },
  /** One shot thrown high. */
  lob: { reach: "ranged", ground: RUN, air: FLAT, throws: [{ at: 0.4, arc: 0.22, size: 1, dx: 0, dy: 0 }] },
  /** Three shots thrown to different heights, coming down together. */
  rain: {
    reach: "ranged",
    ground: RUN,
    air: FLAT,
    throws: [
      { at: 0.34, arc: 0.36, size: 0.68, dx: 0.2, dy: -0.08 },
      { at: 0.42, arc: 0.25, size: 0.68, dx: -0.2, dy: -0.02 },
      { at: 0.5, arc: 0.14, size: 0.68, dx: 0, dy: 0.12 },
    ],
  },
  /** A stomp: one crack wave runs to the target. */
  quake: { reach: "ranged", ground: RUN, air: FLAT, waves: [[{ k: 0.32, side: 0, size: 1 }], [{ k: 0.66, side: 0, size: 1 }]], dust: 0.3 },
  /** A stomp whose crack splits and closes in on the target from both sides. */
  fork: {
    reach: "ranged",
    ground: RUN,
    air: FLAT,
    waves: [
      [{ k: 0.34, side: 0.17, size: 0.72 }, { k: 0.34, side: -0.17, size: 0.72 }],
      [{ k: 0.68, side: 0.17, size: 0.72 }, { k: 0.68, side: -0.17, size: 0.72 }],
    ],
    dust: 0.3,
  },
} as const satisfies Record<string, Move>;

export type MoveId = keyof typeof MOVES;
export const moveSpec = (id: MoveId): Move => MOVES[id];
export const isRanged = (id: MoveId): boolean => MOVES[id].reach === "ranged";

/**
 * The moves of each creature (manifest name), read from its drawn attack frames: the hunchling jumps; magmaback and
 * quartzram ram; geodillo is a ball on frames 3-5; riptide swims; fungolem stomps; embermoth, thornspring and shellwhale
 * throw their element and come over themselves once in a while. A hunchling's element is hidden: it never throws.
 */
export const MOVES_BY_CREATURE: Readonly<Record<string, readonly MoveId[]>> = {
  hunchling: ["flip", "double", "feint"],
  embermoth: ["bolt", "lob", "swoop"],
  magmaback: ["charge", "double", "flop"],
  thornspring: ["bolt", "volley", "leap"],
  fungolem: ["quake", "fork", "slam"],
  quartzram: ["charge", "feint", "double"],
  geodillo: ["roll", "bounce", "rebound"],
  riptide: ["dive", "breach", "weave"],
  shellwhale: ["lob", "rain", "flop"],
};

// ---- which one ------------------------------------------------------------------------------------------------------------

/** A small fixed hash of a string (FNV-1a with a final mix), 0..2^32-1. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Index of the move of the battle's strike number `strike` (1, 2, 3...), out of `count`. The two sides take turns in the
 * same order every round, so the strike's number says both the round and the side (odd: whoever strikes first).
 *
 * The hash of the battle picks where the turn through the moves starts and which way it goes; each strike then takes the
 * next one, so no creature repeats its last move and three rounds show three different ones. Two creatures of the same
 * kind (`same`) share one turn: neither copies what the other has just done.
 */
export function moveIndex(battle: string, strike: number, count: number, same: boolean): number {
  if (count < 2) return 0;
  const side = same ? 0 : (strike - 1) % 2;
  const step = same ? strike - 1 : Math.floor((strike - 1) / 2);
  const h = hash(`${battle}:${side}`);
  const way = h & 1 ? 1 : count - 1;
  return ((h >>> 1) % count + way * step) % count;
}
