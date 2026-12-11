// Which element each arena favours, as a public fact about the arena (the same for every player; it says nothing
// about anyone's hidden element). The rule (@imago/rules battle.js): arena k is element k's place, and every hit of
// a creature whose element equals the arena gets +RULE.arena. Nothing else about the battle depends on the arena.
import { ELEMENTS, RULE } from "@imago/rules";
import { ELEMENT_NAMES } from "../types";

/** Number of arenas: one per element. */
export const ARENA_COUNT: number = ELEMENTS.length;

/** The element arena `arena` favours (arena index = element index: 0 Fire, 1 Grass, 2 Earth, 3 Water). */
export function arenaElement(arena: number): number {
  if (!Number.isInteger(arena) || arena < 0 || arena >= ELEMENTS.length) throw new Error(`No arena ${arena}`);
  return arena;
}

/** The bonus on every hit of the favoured element in its arena. */
export const ARENA_BONUS: number = RULE.arena;

/**
 * The hint for one arena: `short` is the two-word caption under its name ("Grass +5"), `full` the sentence for the
 * accessible name and tooltip. `arenaName` is the arena's display name from the art manifest.
 */
export function arenaHint(arena: number, arenaName: string): { element: number; short: string; full: string } {
  const element = arenaElement(arena);
  const el = ELEMENT_NAMES[element]!;
  return {
    element,
    short: `${el} +${ARENA_BONUS}`,
    full: `${arenaName} arena: every hit of ${/^[AEIOU]/.test(el) ? "an" : "a"} ${el} creature gets +${ARENA_BONUS} here`,
  };
}
