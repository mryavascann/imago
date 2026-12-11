import { describe, expect, it } from "vitest";
import { STAT_NAMES } from "../types";
import { battle, RULE } from "@imago/rules";
import { ANY_SCENARIO, simulate } from "./sim";
import { AFFINITY_SIGNS, ATTUNED_REMINDER, ELEMENT_SIGNS, ELEMENT_WHEEL, elementsFromEffect, FIRST_STRIKE_LINE, FOCUS_FEEDBACK, TERMS } from "./terms";

describe("element signs", () => {
  it("keeps the two rules apart: effectiveness is you vs the rival, the arena only when it is your element (+RULE.arena)", () => {
    expect(ELEMENT_SIGNS[0]).toMatch(/YOUR element with the RIVAL's/);
    expect(ELEMENT_SIGNS[0]).toMatch(/nothing about the arena/);
    expect(ELEMENT_SIGNS[1]).toMatch(/only when it IS your element/);
    expect(ELEMENT_SIGNS[1]).toContain(`about ${RULE.arena} above`);
    expect(TERMS.effectiveness.text).toMatch(/nothing about the arena/);
  });

  it("narrows your element from the rival's visible element exactly as the rule engine decides effectiveness", () => {
    let checked = 0;
    for (const relation of ["superior", "neutral", "weak"] as const)
      for (let seed = 1; seed <= 12; seed++) {
        const b = simulate({ ...ANY_SCENARIO, seed, relation });
        if (!b) continue;
        expect(elementsFromEffect(b.input.defender.element, relation), `${relation} seed ${seed}`).toContain(b.input.challenger.element);
        checked++;
      }
    expect(checked).toBeGreaterThan(20);
    expect(ELEMENT_WHEEL).toBe("Fire > Grass > Earth > Water > Fire");
    expect(elementsFromEffect(1, "superior")).toEqual([0]); // very effective against Grass: you are Fire
    expect(elementsFromEffect(1, "weak")).toEqual([2]); // not very effective against Grass: you are Earth
    expect(elementsFromEffect(1, "neutral").sort()).toEqual([1, 3]);
  });
});

describe("focus feedback", () => {
  it("has one sentence per focus, naming that stat, in the same order as the affinity signs", () => {
    expect(FOCUS_FEEDBACK).toHaveLength(4);
    FOCUS_FEEDBACK.forEach((line, i) => {
      expect(line.startsWith(`If ${STAT_NAMES[i]} is your affinity`)).toBe(true);
      expect(AFFINITY_SIGNS[i]!.stat).toBe(STAT_NAMES[i]);
    });
    expect(ATTUNED_REMINDER).toMatch(/“Attuned!” is the only certain sign/);
    expect(ATTUNED_REMINDER).toMatch(/about half/);
  });
});

describe("first strike line (battle notes)", () => {
  it("says what the rules do: more Speed strikes first in every round, a Speed focus that matches adds RULE.fB[2], a tie goes to the defender", () => {
    expect(FIRST_STRIKE_LINE).toMatch(/Speed/);
    expect(FIRST_STRIKE_LINE).toContain(`+${RULE.fB[2]}`);
    expect(FIRST_STRIKE_LINE).toMatch(/every round/);
    expect(FIRST_STRIKE_LINE).toMatch(/equal Speed/i);
    expect(FIRST_STRIKE_LINE).toMatch(/defender/);
    const dice = { hits: [0, 0, 0, 0, 0, 0], crits: [15, 15, 15], coins: [0, 0] };
    const fbSpeed = RULE.fB[2]!;
    const side = (speed: number, focus = 0, affinity = 1) => ({ setup: [4, 4, speed, 8 - speed], focus, element: 0, affinity });
    // equal Speed: the defender
    expect(battle({ challenger: side(4), defender: side(4), arena: 3, dice }).firstStriker).toBe("defender");
    // one point more: that side
    expect(battle({ challenger: side(5), defender: side(4), arena: 3, dice }).firstStriker).toBe("challenger");
    expect(battle({ challenger: side(4), defender: side(5), arena: 3, dice }).firstStriker).toBe("defender");
    // a matched Speed focus adds RULE.fB[2]: equal points, the focused side goes first
    expect(battle({ challenger: side(4, 2, 2), defender: side(4), arena: 3, dice }).firstStriker).toBe("challenger");
    expect(battle({ challenger: side(4, 2, 2), defender: side(4 + fbSpeed), arena: 3, dice }).firstStriker).toBe("defender");
  });
});
