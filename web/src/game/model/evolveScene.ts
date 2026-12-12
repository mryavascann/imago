// The evolution scene as data: when each moment happens, what is on the stage at any time, which sounds play, and what
// a skip or reduced motion leaves out. Pure. EvolutionReveal.tsx draws it and evolve.css animates it; both take every
// time from here.
//
// Nothing of the result may show before the flash: until `flash` the scene of every class and every creature is the
// same scene (same times, same drawings, no sound). sceneAt is the only place that says what is shown, and the test
// compares it across all classes and creatures for every moment before the flash.
import type { CreatureRef, Look } from "../../art/manifest";

export type EvolvedClass = "radiant" | "plain" | "scarred";

/** Start of each moment in ms from the start of the scene. */
export type EvolveTimes = {
  /** The ribbons rise and wrap around the creature. */
  ribbons: number;
  /** It turns into a white silhouette and pulses larger. */
  white: number;
  /** The one flash; the jingle of the class starts with it. */
  flash: number;
  /** Under the flash the evolved drawing takes the unevolved one's place. */
  swap: number;
  /** The burst (Radiant, Plain) or the cracks (Scarred). */
  effect: number;
  /** The class stamp lands. */
  stamp: number;
  /** The words and the way on are there. */
  end: number;
};

/** The stage dims and the rays turn from 0 on. */
export const EVOLVE_TIMES: EvolveTimes = { ribbons: 600, white: 1400, flash: 2200, swap: 2380, effect: 2460, stamp: 3000, end: 3400 };
/** Reduced motion: the unevolved creature, then the evolved one in its place, then the stamp. */
export const EVOLVE_TIMES_REDUCED: EvolveTimes = { ribbons: 0, white: 0, flash: 600, swap: 600, effect: 600, stamp: 900, end: 900 };

/** On the Arena the scene waits at most this long for its drawings; then the result shows without it. */
export const EVOLVE_MAX_WAIT_MS = 600;

/** What bursts out of the flash. `size` is in heights of the creature's frame box. */
export type EvolveEffect = { kind: "burst" | "crack"; frames: 4 | 3; frameMs: number; size: number; opacity: number };

export const EVOLVE_EFFECT: Record<EvolvedClass, EvolveEffect> = {
  radiant: { kind: "burst", frames: 4, frameMs: 150, size: 2.1, opacity: 1 },
  plain: { kind: "burst", frames: 4, frameMs: 130, size: 1.65, opacity: 0.65 },
  scarred: { kind: "crack", frames: 3, frameMs: 200, size: 1.4, opacity: 1 },
};

export type EvolveMoment = "dim" | keyof EvolveTimes;
export type EvolveInput = { cls: EvolvedClass; after: CreatureRef; reduced: boolean };
export type EvolveCue = { at: number; sound: string[] };

export type EvolveState = {
  moment: EvolveMoment;
  creature: CreatureRef;
  look: Look;
  /** The class the stage may show: null until the swap. */
  cls: EvolvedClass | null;
  effect: EvolveEffect | null;
  stamp: boolean;
  over: boolean;
};

export const timesOf = (reduced: boolean): EvolveTimes => (reduced ? EVOLVE_TIMES_REDUCED : EVOLVE_TIMES);

/** What is on the stage `t` ms after the start (Infinity: the end state, also after a skip or on a later visit). */
export function sceneAt(x: EvolveInput, t: number): EvolveState {
  const T = timesOf(x.reduced);
  const order: EvolveMoment[] = ["ribbons", "white", "flash", "swap", "effect", "stamp", "end"];
  const moment = x.reduced ? (t >= T.end ? "end" : t >= T.swap ? "swap" : "dim") : (order.filter((m) => t >= T[m as keyof EvolveTimes]).at(-1) ?? "dim");
  if (t < T.swap) return { moment, creature: { kind: "hatchling" }, look: "plain", cls: null, effect: null, stamp: false, over: false };
  return {
    moment,
    creature: x.after,
    look: x.cls,
    cls: x.cls,
    effect: !x.reduced && t >= T.effect && t < T.end ? EVOLVE_EFFECT[x.cls] : null,
    stamp: t >= T.stamp,
    over: t >= T.end,
  };
}

/** The times at which sceneAt changes (the screen re-renders only then; everything between is CSS). */
export const sceneMarks = (reduced: boolean): number[] => [...new Set(Object.values(timesOf(reduced)))].filter((t) => t > 0).sort((a, b) => a - b);

/** The sounds: the class's jingle with the flash (with the swap when there is no flash), the stamp with the stamp. */
export function sceneCues(x: Pick<EvolveInput, "cls" | "reduced">): EvolveCue[] {
  const T = timesOf(x.reduced);
  return [
    { at: T.flash, sound: [`sting-evolve-${x.cls}`, "sting-evolve"] },
    { at: T.stamp, sound: ["stamp"] },
  ];
}

/** A skip at `t`: what has not sounded yet, at once; the stamp a moment after the jingle when both are left. */
export function skipCues(x: Pick<EvolveInput, "cls" | "reduced">, t: number): { sound: string[]; delayMs: number }[] {
  const left = sceneCues(x).filter((c) => c.at > t);
  return left.map((c, i) => ({ sound: c.sound, delayMs: i * 300 }));
}

/** Keys that skip the scene: any key but the ones that move the focus, scroll the page or only modify another. */
const NOT_SKIP = new Set(["Tab", "Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
export const isSkipKey = (e: { key: string; repeat?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): boolean =>
  !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !NOT_SKIP.has(e.key) && !/^F\d+$/.test(e.key);
