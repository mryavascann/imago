// Armed evolution: the two guesses chosen in the Lab, kept in this browser until the next battle. Nothing is sent
// when they are chosen: the Arena setup seals them into that battle's transaction (as the EvolveRequest it always
// carried). An armed choice belongs to one creature and one battle number; after that battle it is stale.
import { ELEMENT_NAMES, NO_EVOLVE, STAT_NAMES, type EvolveRequest } from "../types";

export type ArmedEvolution = {
  creatureId: number;
  /** The battle the guesses ride with. */
  forBattle: number;
  guessElement: number;
  guessAffinity: number;
  /** "now": evolve in that battle (fought evolved). "endOfLife": first game only, the guesses apply when it finishes. */
  when: "now" | "endOfLife";
};

/** The armed choice if it is for this creature's next battle, else null (stale or someone else's). */
export function armedFor(a: ArmedEvolution | null | undefined, creatureId: number, nextBattle: number): ArmedEvolution | null {
  return a && a.creatureId === creatureId && a.forBattle === nextBattle ? a : null;
}

/** "Water / Speed". */
export const guessText = (a: Pick<ArmedEvolution, "guessElement" | "guessAffinity">) =>
  `${ELEMENT_NAMES[a.guessElement] ?? "?"} / ${STAT_NAMES[a.guessAffinity] ?? "?"}`;

/**
 * What the battle transaction carries. `gateOpen`: evolution can ride with this battle. `endOfLife`: first game,
 * battle 6, still unevolved: the battle must carry two guesses (applied at the finish unless it evolves now).
 */
export function evolveRequestFor(a: ArmedEvolution | null, gateOpen: boolean, endOfLife: boolean): EvolveRequest {
  if (!a) return NO_EVOLVE;
  if (a.when === "now" && gateOpen) return { evolve: true, guessElement: a.guessElement, guessAffinity: a.guessAffinity };
  if (endOfLife) return { evolve: false, guessElement: a.guessElement, guessAffinity: a.guessAffinity };
  return NO_EVOLVE;
}

/** The line shown on the setup and right before the wallet opens. */
export function armedSummary(a: ArmedEvolution | null, gateOpen: boolean, endOfLife: boolean): string {
  const req = evolveRequestFor(a, gateOpen, endOfLife);
  if (req.evolve) return `Evolution armed: ${guessText(req)} — sealed with this battle`;
  if (endOfLife && a) return `End-of-life guesses: ${guessText(a)} — sealed with this battle, applied when you finish`;
  if (endOfLife) return "Your two end-of-life guesses are missing: make them in the Lab";
  return "No evolution in this battle";
}

/** A reason the battle cannot be sealed yet because of the guesses (first game, battle 6, unevolved, none made). */
export function guessBlocker(a: ArmedEvolution | null, endOfLife: boolean): string | null {
  return endOfLife && !a ? "Make your two end-of-life guesses in the Lab first: they are sealed into this battle." : null;
}
