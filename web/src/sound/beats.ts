// The battle's sounds, read off the playback timeline (game/model/playback.ts). Pure: the beat that just started (and
// the one before it) in, the cues to play out. BattlePlayback calls it from one effect each time the shown beat changes.
//
//   banner "first"   -> strike-first          banner "round" -> round-start
//   a fighter starts its attack frames -> swing (the windup; the hit lands one `windup` later)
//   a damage pop      -> hit-light, or hit-heavy on a crit (the rival's hits a little lower)
//   sticker attuned / surge / ko -> attuned / surge / ko
//   the last beat     -> sting-victory or sting-defeat (when the result is known), then heart-lose if a heart was lost
//
// The same pop and crit sticker sit on two consecutive beats (hit-stop, then impact): every banner / pop / sticker id
// sounds once (`seen`). Skipping jumps to the last beat: only the result sounds. Holding a beat (Watch, dev pages):
// nothing sounds.
import type { Beat, FighterBeat } from "../game/model/playback";

export type Cue = {
  event: string;
  /** Playback rate multiplier (before the small random variation). */
  rate?: number;
  /** Start this much later (ms). */
  delayMs?: number;
};

/** "play": the next beat in order; "skip": a jump (Skip, or anything that is not the next beat); "hold": parked. */
export type BeatMode = "play" | "skip" | "hold";

export type BeatSoundInput = {
  mode: BeatMode;
  /** Ids (banner / pop / sticker) that already sounded in this run. */
  seen: ReadonlySet<number>;
  /** Result of the shown side, null when not known (nothing plays at the end then). */
  won: boolean | null;
  /** Hearts lost in this battle (0 when not known). */
  heartsLost: number;
};

/** The rival's swings and hits sound a little lower than the player's. */
export const RIVAL_RATE = 0.92;
/** heart-lose comes after the result jingle has started. */
export const HEART_DELAY_MS = 900;

const starts = (prev: FighterBeat | undefined, cur: FighterBeat) => cur.action === "attack" && (!prev || prev.action !== "attack" || prev.key !== cur.key);

export function soundsForBeat(prev: Beat | null, beat: Beat, input: BeatSoundInput): { cues: Cue[]; seen: number[] } {
  const cues: Cue[] = [];
  const seen: number[] = [];
  if (input.mode === "hold") return { cues, seen };
  const fresh = (id: number) => {
    if (input.seen.has(id) || seen.includes(id)) return false;
    seen.push(id);
    return true;
  };
  if (input.mode === "play") {
    if (beat.banner && fresh(beat.banner.id)) cues.push({ event: beat.banner.tone === "first" ? "strike-first" : "round-start" });
    if (beat.sticker && beat.sticker.kind !== "crit" && fresh(beat.sticker.id)) cues.push({ event: beat.sticker.kind });
    if (starts(prev?.me, beat.me)) cues.push({ event: "swing" });
    if (starts(prev?.rival, beat.rival)) cues.push({ event: "swing", rate: RIVAL_RATE });
    if (beat.pop && fresh(beat.pop.id)) {
      // the crit sticker rides on the same beat as its pop: it is the heavy hit, not a sound of its own
      if (beat.sticker?.kind === "crit") fresh(beat.sticker.id);
      cues.push({ event: beat.pop.crit ? "hit-heavy" : "hit-light", ...(beat.pop.by === "rival" ? { rate: RIVAL_RATE } : {}) });
    }
  } else {
    // a jump: whatever the skipped beats carried never sounds later either
    for (const id of [beat.banner?.id, beat.pop?.id, beat.sticker?.id]) if (id !== undefined) fresh(id);
  }
  if (beat.done && !prev?.done && input.won !== null) {
    cues.push({ event: input.won ? "sting-victory" : "sting-defeat" });
    if (input.heartsLost > 0) cues.push({ event: "heart-lose", delayMs: HEART_DELAY_MS });
  }
  return { cues, seen };
}
