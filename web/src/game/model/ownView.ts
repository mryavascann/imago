// The creature in play as its OWNER may see it right now. A fought battle's result is part of the fun of watching it:
// until the player has watched that battle to its end (or skipped to the end) in this browser, none of their own
// screens may show its outcome. Wins, losses, hearts and the evolution class then stay as they were BEFORE that battle,
// and one marker says that a battle waits to be watched. Once watched, the battle's decided result shows everywhere.
// Display only: the chain, the settlement and every transaction are untouched (they keep using projectCareer).
import type { Creature } from "../types";
import { artOf, careerFromChain, gateFor, heartsView, lossesOf, pendingState, projectCareer, type HeartsView, type PendingState } from "./career";
import { PATH_OF_AFFINITY, type Career } from "@imago/rules";
import type { SettlementValues } from "./settlement";

/** The one marker every own screen shows for a battle that waits to be watched (same words everywhere). */
export const toWatchText = (n: number) => `${n} battle${n === 1 ? "" : "s"} to watch`;

export type OwnViewInput = {
  c: Creature;
  /** The contract's pending battle of `c` (fought, result not written on-chain yet); 0 when none. */
  pendingBattleId: number;
  /** The decided public result of that battle, when this browser knows it. */
  settlement: SettlementValues | null;
  /** This browser played that battle to its end (or skipped to the end). */
  watched: boolean;
  /** The viewer owns `c`. Anyone else sees the creature as before (nothing is masked). */
  own: boolean;
};

export type OwnView = {
  /** The fought battle that waits to be watched, if any. */
  toWatch: { battleId: number; battleNo: number } | null;
  /** `toWatchText(1)` while a battle waits to be watched, else null. */
  marker: string | null;
  /** The result of the pending battle may be shown (and the next battle's state is known). */
  masked: boolean;
  pending: PendingState;
  /** The career as shown: before the unwatched battle while masked, else with the decided result. */
  career: Career;
  wins: number;
  losses: number;
  /** Own battles fought so far (the unwatched one included: that it was fought is no secret). */
  fought: number;
  hearts: HeartsView;
  gate: ReturnType<typeof gateFor>;
  /** The pending battle's result is known here (it may still be masked). */
  decided: boolean;
  /**
   * The creature's look as shown (its drawing, and so its name): an evolution the pending battle carried shows once
   * that battle is watched, before the chain writes it with the next transaction. Anyone else sees the chain's look.
   */
  art: ReturnType<typeof artOf>;
};

/**
 * The look of `c` once the pending battle's decided evolution is shown: the true element from the public evolution
 * code, the path of the guessed affinity (as the contract's `form`), the class. Else the chain's look.
 */
export function seenArt(c: Creature, career: Career, values: SettlementValues | null): ReturnType<typeof artOf> {
  const evo = values?.evolution;
  const cls = career.evolution?.class;
  if (c.evoClass !== "none" || c.lastBattleSettled || !evo || !cls || cls === "none") return artOf(c);
  const element = (evo.element & 3) as 0 | 1 | 2 | 3;
  return { ref: { kind: "creature", element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" }, look: cls };
}

/** The career just before the creature's last own battle (mirrors projectCareer's starting point). */
function careerBefore(c: Creature): Career {
  const now = careerFromChain(c);
  const evolvedHere = c.evolvedAt === c.battlesPlayed;
  return { ...now, battlesPlayed: c.battlesPlayed - 1, evolution: evolvedHere ? null : now.evolution, status: "active" };
}

export function ownView({ c, pendingBattleId, settlement, watched, own }: OwnViewInput): OwnView {
  const pendingId = c.lastBattleSettled || c.battlesPlayed === 0 ? 0 : pendingBattleId;
  const decided = !pendingId || !!settlement;
  const masked = own && !!pendingId && !watched;
  if (masked) {
    const career = careerBefore(c);
    const battleNo = c.battlesPlayed;
    return {
      toWatch: { battleId: pendingId, battleNo },
      marker: toWatchText(1),
      masked: true,
      pending: pendingState(c, pendingId, false),
      career,
      wins: c.wins,
      losses: lossesOf(c),
      fought: c.battlesPlayed,
      hearts: heartsView(c, null),
      gate: gateFor(career),
      decided,
      art: artOf(c),
    };
  }
  const values = pendingId ? settlement : null;
  const career = projectCareer(c, values);
  const known = !!pendingId && !!values;
  return {
    toWatch: null,
    marker: null,
    masked: false,
    // the viewer's own "read" state; someone else's creature keeps today's wording (result read once it is known)
    pending: pendingState(c, pendingId, own ? watched : known),
    career,
    wins: known ? career.wins : c.wins,
    losses: known ? Math.max(0, career.battlesPlayed - career.wins) : lossesOf(c),
    fought: c.battlesPlayed,
    hearts: heartsView(c, known ? career : null),
    gate: gateFor(career),
    decided,
    art: own && known ? seenArt(c, career, values) : artOf(c),
  };
}
