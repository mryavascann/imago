// Career view-model: the chain's creature record mapped onto the career rules of @imago/rules (gate, hearts,
// flee, card and score), including the effect of a battle that is decided (public winner) but not settled yet.
import { applyBattle, gateStatus, MODES, PATH_OF_AFFINITY, remainingBattles, type Career, type EvolutionClass, type GateStatus } from "@imago/rules";
import type { CreatureRef, Look } from "../../art/manifest";
import { LIFESPAN, type Creature, type EvoClass } from "../types";
import type { SettlementValues } from "./settlement";
import { classFromBits } from "./settlement";

/** Free play is the only mode the contract opens now. */
const MODE = "free" as const;
export const MAX_HEARTS = MODES[MODE].hearts;

/** Score units: every career score is kept doubled (x2) on-chain; this shows the real number. */
export function formatX2(x2: number): string {
  const v = x2 / 2;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function evolutionOf(c: Creature, cls: EvoClass | EvolutionClass): Career["evolution"] {
  if (!c.evolvedAt || cls === "none") return null;
  return { class: cls, battle: c.evolvedAt, remaining: remainingBattles(c.evolvedAt, LIFESPAN) };
}

function statusOf(c: Creature): Career["status"] {
  if (c.popped || c.endReason === "popped") return "popped";
  if (c.status === "retired") return c.endReason === "fled" ? "fled" : "retired";
  return "active";
}

/** The career exactly as the chain stores it now (settled battles only). */
export function careerFromChain(c: Creature): Career {
  return { mode: MODE, battlesPlayed: c.battlesPlayed, wins: c.wins, hearts: c.hearts, evolution: evolutionOf(c, c.evoClass), status: statusOf(c) };
}

/**
 * The career once the last battle is settled. `pending` is the public settlement of `c.lastBattle` when that
 * battle is not settled on-chain yet (null otherwise). Mirrors the contract: the pending battle is the last own
 * battle; the evolution, if this battle carried it, takes effect in it.
 */
export function projectCareer(c: Creature, pending: SettlementValues | null): Career {
  const now = careerFromChain(c);
  if (c.lastBattleSettled || !pending || c.battlesPlayed === 0) return now;
  const evolvedHere = c.evolvedAt === c.battlesPlayed;
  const before: Career = {
    ...now,
    battlesPlayed: c.battlesPlayed - 1,
    evolution: evolvedHere ? null : now.evolution,
    status: "active",
  };
  const evolution = evolvedHere && pending.evolution ? classFromBits(pending.evolution.radiant, pending.evolution.elementRight) : undefined;
  try {
    const after = applyBattle(before, { won: pending.won, valid: pending.valid, evolution });
    // the contract keeps free-play creatures "retired" at the end of life (no automatic evolution in this mode)
    return after;
  } catch {
    return now;
  }
}

/** Evolution gate for the next battle, with a plain-language reason. */
export function gateFor(career: Career): GateStatus & { text: string } {
  const g = gateStatus(career);
  const text =
    g.reason === "open"
      ? `The evolution gate is open: you can evolve in battle ${g.nextBattle}${g.deadline ? ` (the last chance is battle ${g.deadline - 1})` : ""}.`
      : g.reason === "needsWins"
        ? `The evolution gate opens after ${MODES[career.mode].gateWins} wins: ${g.winsNeeded} more to go${g.deadline ? `, before battle ${g.deadline}` : ""}.`
        : g.reason === "alreadyEvolved"
          ? "Already evolved."
          : g.reason === "deadlinePassed"
            ? `Too late to evolve: evolution must come before battle ${g.deadline}.`
            : "The career is over.";
  return { ...g, text };
}

/** Evolution class the creature fought with in its own battle number `battleNo` (the evolution battle counts). */
export function classAtBattle(c: Pick<Creature, "evolvedAt" | "evoClass">, battleNo: number, pendingClass?: EvolutionClass): EvolutionClass {
  if (!c.evolvedAt || battleNo < c.evolvedAt) return "none";
  return c.evoClass !== "none" ? c.evoClass : (pendingClass ?? "none");
}

export type CreatureLabel = "active" | "waiting for rivals" | "rival left" | "retired" | "fled" | "popped" | "timed out" | "seed" | "seed retired";

/** Short state label for lists. `rivalActive`: whether the pre-selected rival is still in the pool (if known). */
export function creatureLabel(c: Creature, rivalActive?: boolean): CreatureLabel {
  if (c.popped) return "popped";
  if (c.seed) return c.status === "retired" ? "seed retired" : "seed";
  if (c.status === "retired") return c.endReason === "fled" ? "fled" : c.endReason === "timeout" ? "timed out" : "retired";
  if (c.opponent === 0 && c.battlesPlayed < LIFESPAN && c.lastBattleSettled) return "waiting for rivals";
  if (rivalActive === false) return "rival left";
  return "active";
}

/** Art of a creature: the hatchling until its evolution is settled, then element x path of the GUESSED affinity. */
export function artOf(c: Pick<Creature, "evolvedAt" | "evoClass" | "element" | "guessAffinity">): { ref: CreatureRef; look: Look } {
  if (!c.evolvedAt || c.evoClass === "none") return { ref: { kind: "hatchling" }, look: "plain" };
  const element = (c.element & 3) as 0 | 1 | 2 | 3;
  return { ref: { kind: "creature", element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" }, look: c.evoClass };
}

/** Losses so far (own settled battles minus wins). */
export function lossesOf(c: Creature): number {
  const settled = c.battlesPlayed - (c.lastBattleSettled ? 0 : 1);
  return Math.max(0, settled - c.wins);
}
