// Battle playback timeline: the owner's script (steps in strike order) turned into timed "beats" the Arena plays.
// Each beat is a full snapshot of the stage, so skipping is "jump to the last beat" and replaying is "start at 0".
//
// What moves is only ever the DRAWN frames: a beat says which action each creature plays (idle / attack / hit) and
// when it restarts (`key`). Coded effects are UI transitions only: shake, flash, the damage pop, the bar change,
// banners and the faint fade. On the impact frame of the attacker's drawing the target reacts: it plays its hit
// frames, shakes and flashes, the damage range pops out of the TARGET, and (if the target is you) your bar changes.
import type { BarLevel } from "@imago/rules";
import type { Step, Who } from "./script";

export type Action = "idle" | "attack" | "hit";

export type FighterBeat = {
  action: Action;
  /** Changes whenever the action (re)starts, so the drawn frames play from the first one. */
  key: number;
  shake: boolean;
  flash: boolean;
  /** Stronger reaction for a crit. */
  heavy: boolean;
  fainted: boolean;
};

export type Pop = {
  id: number;
  /** The creature that WAS HIT: the pop rises out of it. */
  on: Who;
  label: string;
  crit: boolean;
  surge: boolean;
  effectiveness: string | null;
  expected: { label: string; compare: "above" | "inside" | "below" } | null;
};

export type BannerTone = "first" | "round" | "surge" | "attuned" | "crit" | "faint";
export type Banner = { id: number; tone: BannerTone; text: string; side: Who | null };

export type Beat = {
  ms: number;
  round: number;
  me: FighterBeat;
  rival: FighterBeat;
  /** Own HP bar (the rival never has one). */
  bar: BarLevel;
  /** The bar changed on this beat. */
  barChanged: boolean;
  pop: Pop | null;
  banner: Banner | null;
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
  /** Extra stop before a crit lands. */
  critStop: number;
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
  critStop: 350,
  impact: 1150,
  faint: 1400,
  noStrike: 700,
};

/** Impact frame of a drawn attack: about 60% into its frames (the drawings hit around frame 5 of 8). */
export function impactMs(spec: { frames: number; frameMs: number }): number {
  return spec.frameMs * Math.max(1, Math.round(spec.frames * 0.6));
}

const idle = (key: number): FighterBeat => ({ action: "idle", key, shake: false, flash: false, heavy: false, fainted: false });

export function timeline(steps: Step[], pace: Pace = DEFAULT_PACE, rivalName = "The rival"): Beat[] {
  const beats: Beat[] = [];
  let key = 1;
  let id = 1;
  const state = {
    round: 0,
    me: idle(key++),
    rival: idle(key++),
    bar: "aboveHalf" as BarLevel,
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
      log: state.log,
      done: false,
      ...extra,
    });
  };
  const toIdle = (w: Who) => {
    const f = state[w === "me" ? "me" : "rival"];
    if (f.fainted) return;
    if (f.action !== "idle") state[w === "me" ? "me" : "rival"] = { ...idle(key++) };
    else state[w === "me" ? "me" : "rival"] = { ...f, shake: false, flash: false, heavy: false };
  };
  const other = (w: Who): Who => (w === "me" ? "rival" : "me");

  push(pace.enter);
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    switch (s.kind) {
      case "first": {
        state.log = i + 1;
        push(pace.first, {
          banner: { id: id++, tone: "first", side: s.who, text: s.who === "me" ? "You are faster: you strike first" : `${rivalName} is faster and strikes first` },
        });
        break;
      }
      case "attuned": {
        state.log = i + 1;
        push(pace.attuned, { banner: { id: id++, tone: "attuned", side: "me", text: "Attuned!" } });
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
        if (s.surge) push(pace.surge, { banner: { id: id++, tone: "surge", side: attacker, text: "Surge!" } });
        // wind-up: the attacker's drawn attack starts
        state[attacker] = { ...idle(key++), action: "attack" };
        push(pace.windup);
        if (s.crit) push(pace.critStop, { banner: { id: id++, tone: "crit", side: attacker, text: "Critical!" } });
        // impact: the target reacts at the impact frame; the bar step (own bar, after a rival's strike) lands now
        state[target] = { action: "hit", key: key++, shake: true, flash: true, heavy: s.crit, fainted: false };
        let barChanged = false;
        let consumed = i;
        const next = steps[i + 1];
        if (next?.kind === "bar") {
          barChanged = next.level !== state.bar;
          state.bar = next.level;
          consumed = i + 1;
        }
        state.log = consumed + 1;
        push(pace.impact, {
          barChanged,
          pop: {
            id: id++,
            on: target,
            label: s.label,
            crit: s.crit,
            surge: s.surge,
            effectiveness: s.effectiveness,
            expected: s.expected,
          },
        });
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
        toIdle(s.who === "me" ? "rival" : "me");
        state[s.who] = { ...state[s.who], action: "idle", shake: false, flash: false, heavy: false, fainted: true };
        state.log = i + 1;
        push(pace.faint, {
          banner: { id: id++, tone: "faint", side: s.who, text: s.who === "me" ? "Your creature fainted" : `${rivalName} fainted!` },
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
