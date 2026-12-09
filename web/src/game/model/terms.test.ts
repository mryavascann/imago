import { describe, expect, it } from "vitest";
import { STAT_NAMES } from "../types";
import { RULE } from "@imago/rules";
import { ANY_SCENARIO, simulate } from "./sim";
import { AFFINITY_SIGNS, ATTUNED_REMINDER, ELEMENT_SIGNS, ELEMENT_WHEEL, elementsFromEffect, FOCUS_FEEDBACK, TERMS } from "./terms";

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
