// Battle playback timeline: the owner's script (steps in strike order) turned into timed "beats" the Arena plays.
// Each beat is a full snapshot of the stage, so skipping is "jump to the last beat" and replaying is "start at 0".
//
// What moves is only ever the DRAWN frames: a beat says which action each creature plays (idle / attack / hit), when
// it restarts (`key`) and when it holds its current frame (`frozen`, the hit-stop). Coded effects are impact
// feedback only: the hit-stop, a white flash and a shake of the TARGET's sprite box, a stage shake on a crit or a
// faint, the drawn hit effect, the damage number, the drawn stickers, the HP fill change and the faint fade.
// On the impact frame of the attacker's drawing both creatures freeze for the hit-stop (the target already in its
// first hit frame and flashing), then the target plays its hit frames and shakes, the damage range pops out of the
// TARGET, and (if the target is you) your HP fill drops.
//
// All durations live here: the beat lengths in `Pace`, the effect lengths inside a beat in `STAGE_TIMING`.
import type { BarLevel } from "@imago/rules";
import type { Step, Who } from "./script";

export type Action = "idle" | "attack" | "hit";

export type FighterBeat = {
  action: Action;
  /** Changes whenever the action (re)starts, so the drawn frames play from the first one. */
  key: number;
  /** Hold the current drawn frame (hit-stop): the action goes on from the same frame afterwards. */
  frozen: boolean;
  /** The target's sprite box shakes (after the hit-stop). */
  shake: boolean;
  /** White flash on the target (during the hit-stop). */
  flash: boolean;
  /** Stronger reaction for a crit. */
  heavy: boolean;
  fainted: boolean;
};

export type Pop = {
  id: number;
  /** The creature that WAS HIT: the pop and the hit effect come out of it. */
  on: Who;
  /** The attacker (its element colours the hit effect when that element is public). */
  by: Who;
  label: string;
  crit: boolean;
  surge: boolean;
  effectiveness: string | null;
  expected: { label: string; compare: "above" | "inside" | "below" } | null;
};

/** Text banners: who strikes first, and the round change (shown by the round plaque). */
export type BannerTone = "first" | "round";
export type Banner = { id: number; tone: BannerTone; text: string; side: Who | null };

/** Drawn word stickers on the stage. VICTORY / DEFEAT come with the result, not with a beat. */
export type StickerKind = "crit" | "surge" | "attuned" | "ko";
export type Sticker = { id: number; kind: StickerKind; on: Who; text: string };

/** Size class of a hit, from its damage range (and the crit): only known from the contact on. */
export type SizeClass = "light" | "medium" | "heavy";
/** Range buckets (2k–2k+1) of each class: about 29% light (up to 7), 48% medium (8–13), 23% heavy (14 and up). */
export const SIZE_BUCKETS = { medium: 4, heavy: 7 } as const;
export const sizeOf = (bucket: number, crit: boolean): SizeClass => (crit || bucket >= SIZE_BUCKETS.heavy ? "heavy" : bucket >= SIZE_BUCKETS.medium ? "medium" : "light");

/**
 * The strike a beat belongs to, for the choreography (choreo.ts): its wind-up (the attacker's frames run up to the
 * contact), its hit-stop (the contact: the damage pops) and its impact (recoil and knockback). Nothing about the hit's
 * size shows before the contact: on the wind-up `size` is null and `crit` false, whatever the hit.
 */
export type StrikeBeat = {
  /** The strike's number in the battle (1, 2, 3...). */
  id: number;
  by: Who;
  phase: "windup" | "stop" | "impact";
  /** Surge was announced before the strike (its sticker): a stronger wind-up may show it. */
  surge: boolean;
  size: SizeClass | null;
  crit: boolean;
};

export type Beat = {
  ms: number;
  round: number;
  me: FighterBeat;
  rival: FighterBeat;
  /** Own HP state (the rival never shows one): "full" until the rival's first hit lands. */
  bar: BarShown;
  /** The bar changed on this beat. */
  barChanged: boolean;
  pop: Pop | null;
  banner: Banner | null;
  sticker: Sticker | null;
  /** The strike this beat is part of (null between strikes; left out by stages that never strike, like the warm-up). */
  strike?: StrikeBeat | null;
  /** Id of a stage shake that starts on this beat (crit impact, faint), null when the stage is still. */
  stageShake: number | null;
  /** How many script steps the battle log shows at this beat. */
  log: number;
  done: boolean;
};

export type Pace = {
  enter: number;
  first: number;
  attuned: number;
  round: number;
  surge: number;
  /** From the start of the attack frames to the impact frame. */
  windup: number;
  /** Hit-stop at the impact frame: attacker and target both hold their frame. */
  hitStop: number;
  /** Hit-stop of a heavy hit that is not a crit. */
  heavyHitStop: number;
  /** Hit-stop of a crit. */
  critHitStop: number;
  /** From the impact frame to the next action, hit-stop included. */
  impact: number;
  faint: number;
  noStrike: number;
};

/**
 * Default pace: a full three-round battle plays in about 15 s (12–18 s with Surge, crits and "Attuned!").
 * `windup` should match the impact frame of the drawn attack (see `impactMs`).
 */
export const DEFAULT_PACE: Pace = {
  enter: 900,
  first: 1300,
  attuned: 1400,
  round: 750,
  surge: 900,
  windup: 500,
  hitStop: 80,
  heavyHitStop: 110,
  critHitStop: 140,
  impact: 1300,
  faint: 1500,
  noStrike: 700,
};

/** Lengths of the effects inside a beat (ms). The stage applies them as CSS custom properties. */
export const STAGE_TIMING = {
  /** White flash on the target, starting with the hit-stop. */
  flash: 80,
  /** Shake of the target's sprite box (4–8 px), after the hit-stop. */
  shake: 260,
  /** Stage shake (12–20 px, decaying) on a crit or a faint. */
  stageShake: 220,
  /** Drawn hit effect: four frames at 14 fps. */
  fxFrame: 71,
  fxFrames: 4,
  /** Element effect of the attacker (when public). */
  elementFx: 420,
  /** Damage number: pops from 2x to 1x with a bounce, then rises and fades. */
  popIn: 400,
  popOut: 700,
  /** HP fill: drops at once; the ghost trail waits, then catches up. */
  ghostDelay: 400,
  ghostCatchUp: 500,
  /** Sticker stamp-in. */
  sticker: 320,
} as const;

/**
 * What the own bar shows: "full" before the rival's first hit (every creature starts at its own maximum HP, whatever
 * its Vitality), then the range the battle view gives after each received hit.
 */
export type BarShown = BarLevel | "full";
/**
 * HP fill length per state, as a share of the slot: full is the whole slot (the creature's own maximum); after a hit
 * a representative length of the range (the exact HP is never shown).
 */
export const BAR_FILL: Record<BarShown, number> = { full: 1, aboveHalf: 0.82, halfToQuarter: 0.42, belowQuarter: 0.16, fainted: 0 };
/** Drawn fill colour per state (the fainted state shows the empty slot). */
export const BAR_COLOUR: Record<BarShown, "green" | "yellow" | "red" | null> = { full: "green", aboveHalf: "green", halfToQuarter: "yellow", belowQuarter: "red", fainted: null };

/** Impact frame of a drawn attack: about 60% into its frames (the drawings hit around frame 5 of 8). */
export function impactMs(spec: { frames: number; frameMs: number }): number {
  return spec.frameMs * Math.max(1, Math.round(spec.frames * 0.6));
}

const idle = (key: number): FighterBeat => ({ action: "idle", key, frozen: false, shake: false, flash: false, heavy: false, fainted: false });

export function timeline(steps: Step[], pace: Pace = DEFAULT_PACE, rivalName = "The rival"): Beat[] {
  const beats: Beat[] = [];
  let key = 1;
  let id = 1;
  let strikes = 0;
  const state = {
    round: 0,
    me: idle(key++),
    rival: idle(key++),
    bar: "full" as BarShown,
    log: 0,
  };
  const push = (ms: number, extra: Partial<Beat> = {}) => {
    beats.push({
      ms,
      round: state.round,
      me: { ...state.me },
      rival: { ...state.rival },
      bar: state.bar,
      barChanged: false,
      pop: null,
      banner: null,
      sticker: null,
      strike: null,
      stageShake: null,
      log: state.log,
      done: false,
      ...extra,
    });
  };
  const toIdle = (w: Who) => {
    const f = state[w];
    if (f.fainted) return;
    if (f.action !== "idle") state[w] = { ...idle(key++) };
    else state[w] = { ...f, frozen: false, shake: false, flash: false, heavy: false };
  };
  const other = (w: Who): Who => (w === "me" ? "rival" : "me");

  push(pace.enter);
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    switch (s.kind) {
      case "first": {
        state.log = i + 1;
        push(pace.first, {
          banner: { id: id++, tone: "first", side: s.who, text: s.who === "me" ? "You strike first!" : "The rival strikes first!" },
        });
        break;
      }
      case "attuned": {
        state.log = i + 1;
        push(pace.attuned, { sticker: { id: id++, kind: "attuned", on: "me", text: "Attuned!" } });
        break;
      }
      case "round": {
        toIdle("me");
        toIdle("rival");
        state.round = s.round;
        state.log = i + 1;
        push(pace.round, { banner: { id: id++, tone: "round", side: null, text: `Round ${s.round}/3` } });
        break;
      }
      case "strike": {
        const attacker = s.by;
        const target = other(attacker);
        toIdle("me");
        toIdle("rival");
        if (s.surge) push(pace.surge, { sticker: { id: id++, kind: "surge", on: attacker, text: "Surge!" } });
        // wind-up: the attacker's drawn attack starts and plays up to its impact frame
        // numbered on their own (1, 2, 3...), so the number says nothing about the hits before it
        const sid = ++strikes;
        const size = sizeOf(s.bucket, s.crit);
        const strike = (phase: StrikeBeat["phase"]): StrikeBeat =>
          phase === "windup" ? { id: sid, by: attacker, phase, surge: s.surge, size: null, crit: false } : { id: sid, by: attacker, phase, surge: s.surge, size, crit: s.crit };
        state[attacker] = { ...idle(key++), action: "attack" };
        push(pace.windup, { strike: strike("windup") });
        // hit-stop: both hold their frame; the target is in its first hit frame, flashing; the number pops
        // the hit-stop grows with the hit's size (the impact beat shrinks by as much: the strike's length never changes)
        const stop = s.crit ? pace.critHitStop : size === "heavy" ? pace.heavyHitStop : pace.hitStop;
        const pop: Pop = { id: id++, on: target, by: attacker, label: s.label, crit: s.crit, surge: s.surge, effectiveness: s.effectiveness, expected: s.expected };
        const sticker: Sticker | null = s.crit ? { id: id++, kind: "crit", on: target, text: "Critical!" } : null;
        state[attacker] = { ...state[attacker], frozen: true };
        state[target] = { action: "hit", key: key++, frozen: true, shake: false, flash: true, heavy: s.crit, fainted: false };
        push(stop, { pop, sticker, strike: strike("stop") });
        // impact: frames run again, the target shakes; a crit shakes the stage; the bar step (own bar, after a
        // rival's strike) lands now
        state[attacker] = { ...state[attacker], frozen: false };
        state[target] = { ...state[target], frozen: false, flash: false, shake: true };
        let barChanged = false;
        let consumed = i;
        const next = steps[i + 1];
        if (next?.kind === "bar") {
          barChanged = next.level !== state.bar;
          state.bar = next.level;
          consumed = i + 1;
        }
        state.log = consumed + 1;
        push(Math.max(0, pace.impact - stop), { barChanged, pop, sticker, strike: strike("impact"), stageShake: s.crit ? id++ : null });
        i = consumed;
        break;
      }
      case "bar": {
        // a bar step not right after a strike (never produced by the script): show it on its own
        state.bar = s.level;
        state.log = i + 1;
        push(pace.noStrike, { barChanged: true });
        break;
      }
      case "faint": {
        toIdle(other(s.who));
        state[s.who] = { ...state[s.who], action: "idle", frozen: false, shake: false, flash: false, heavy: false, fainted: true };
        state.log = i + 1;
        push(pace.faint, {
          sticker: { id: id++, kind: "ko", on: s.who, text: s.who === "me" ? "Your creature fainted" : `${rivalName} fainted!` },
          stageShake: id++,
        });
        break;
      }
      case "noStrike": {
        state.log = i + 1;
        push(pace.noStrike);
        break;
      }
    }
  }
  toIdle("me");
  toIdle("rival");
  state.log = steps.length;
  push(0, { done: true });
  return beats;
}

/** Total play time of a timeline in ms. */
export const durationOf = (beats: Beat[]) => beats.reduce((t, b) => t + b.ms, 0);
