import { describe, expect, it } from "vitest";
import { battle, ELEMENTS, RULE } from "@imago/rules";
import { ELEMENT_NAMES } from "../types";
import { ARENA_BONUS, arenaElement, arenaHint } from "./arenaElement";

describe("arena → element", () => {
  const dice = { hits: [0, 0, 0, 0, 0, 0], crits: [15, 15, 15], coins: [0, 0] };
  const side = (element: number) => ({ setup: [4, 4, 4, 4], focus: 0, element, affinity: 1 });

  it("is exactly what the rule engine does: only the arena's own element gets the bonus, on both sides", () => {
    expect(ELEMENT_NAMES.map((n) => n.toLowerCase())).toEqual([...ELEMENTS]);
    expect(ARENA_BONUS).toBe(RULE.arena);
    expect(ARENA_BONUS).toBeGreaterThan(0);
    for (let arena = 0; arena < ELEMENTS.length; arena++)
      for (let mine = 0; mine < ELEMENTS.length; mine++)
        for (let theirs = 0; theirs < ELEMENTS.length; theirs++) {
          const b = battle({ challenger: side(mine), defender: side(theirs), arena, dice });
          expect(b.arenaBonus.challenger, `arena ${arena}, challenger ${mine}`).toBe(arenaElement(arena) === mine ? ARENA_BONUS : 0);
          expect(b.arenaBonus.defender, `arena ${arena}, defender ${theirs}`).toBe(arenaElement(arena) === theirs ? ARENA_BONUS : 0);
        }
  });

  it("words the hint as the rule is, and refuses an arena that does not exist", () => {
    expect(arenaHint(1, "Forest")).toEqual({ element: 1, short: `Grass +${RULE.arena}`, full: `Forest arena: every hit of a Grass creature gets +${RULE.arena} here` });
    expect(arenaHint(2, "Canyon")).toMatchObject({ short: `Earth +${RULE.arena}`, full: `Canyon arena: every hit of an Earth creature gets +${RULE.arena} here` });
    expect(() => arenaElement(4)).toThrow();
    expect(() => arenaElement(-1)).toThrow();
  });
});
