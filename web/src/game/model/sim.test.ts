import { describe, expect, it } from "vitest";
import { ANY_SCENARIO, relationOf, replayWithSetup, simulate, type End, type Scenario } from "./sim";

const sc = (over: Partial<Scenario>): Scenario => ({ ...ANY_SCENARIO, ...over });

describe("engine-generated dev battles", () => {
  it("is deterministic for a seed", () => {
    const a = simulate(sc({ seed: 7 }))!;
    const b = simulate(sc({ seed: 7 }))!;
    expect(a.input).toEqual(b.input);
    expect(simulate(sc({ seed: 8 }))!.input).not.toEqual(a.input);
  });

  it("uses the rule's element ring", () => {
    for (let seed = 1; seed < 40; seed++) {
      const b = simulate(sc({ seed }))!;
      expect(relationOf(b.input.challenger.element, b.input.defender.element)).toBe(b.result.relation);
    }
  });

  it("finds every end the playground offers", () => {
    const ends: End[] = ["koRival1", "koRival2", "koRival3", "koMe1", "koMe2", "koMe3", "winPoints", "lossPoints", "tie"];
    for (const end of ends) {
      const b = simulate(sc({ end, seed: 3 }));
      expect(b, end).not.toBeNull();
      if (end.startsWith("koRival")) expect(b!.result.fainted.defender).toBe(true);
      if (end.startsWith("koMe")) expect(b!.result.fainted.challenger).toBe(true);
      if (end === "tie") expect(b!.hpLeft.me).toBe(b!.hpLeft.rival);
    }
  });

  it("honours speed, surge, crit, relation, arena and Attuned!", () => {
    const fast = simulate(sc({ speed: "me", surge: "yes", crit: "yes" }))!;
    expect(fast.result.speedDiff).toBeGreaterThanOrEqual(4);
    expect(fast.steps.some((s) => s.kind === "strike" && s.crit && s.by === "me")).toBe(true);
    const even = simulate(sc({ speed: "even" }))!;
    expect(even.result.firstStriker).toBe("defender");
    expect(simulate(sc({ relation: "weak" }))!.result.relation).toBe("weak");
    const home = simulate(sc({ arenaMine: "yes" }))!;
    expect(home.input.arena).toBe(home.input.challenger.element);
    expect(simulate(sc({ attuned: "yes" }))!.steps.some((s) => s.kind === "attuned")).toBe(true);
  });

  it("evolves with guesses that give the requested class", () => {
    for (const cls of ["radiant", "plain", "scarred"] as const) {
      const b = simulate(sc({ evolution: cls }))!;
      expect(b.evolution?.cls).toBe(cls);
      expect(b.input.challenger.evolution).toBe(cls);
      const { element, affinity } = b.input.challenger;
      expect(b.evolution!.guessElement === element).toBe(cls !== "scarred");
      if (cls !== "scarred") expect(b.evolution!.guessAffinity === affinity).toBe(cls === "radiant");
      // a Radiant creature never sees "Attuned!": attunement is permanent
      if (cls === "radiant") expect(b.steps.some((s) => s.kind === "attuned")).toBe(false);
    }
  });

  it("pops an invalid setup: the challenger loses; an invalid rival loses", () => {
    const me = simulate(sc({ popped: "me" }))!;
    expect(me.result.valid.challenger).toBe(false);
    expect(me.result.challengerWins).toBe(false);
    const rival = simulate(sc({ popped: "rival" }))!;
    expect(rival.result.valid.defender).toBe(false);
    expect(rival.result.challengerWins).toBe(true);
  });

  it("the first tutorial rival is weak", () => {
    let wins = 0;
    for (let seed = 1; seed <= 50; seed++) if (simulate(sc({ seed, rival: "tutorial1" }))!.result.challengerWins) wins++;
    expect(wins).toBeGreaterThanOrEqual(49);
  });
});

describe("replaying a drawn battle with another setup (dev playgrounds)", () => {
  it("keeps arena, rival, natures and dice; only the outcome may change", () => {
    const base = simulate(sc({ seed: 7, rival: "tutorial1", mySetup: [6, 3, 4, 3], myFocus: 0 }))!;
    for (const [setup, focus] of [[[8, 0, 8, 0], 2], [[0, 8, 0, 8], 1], [[4, 4, 4, 4], 3]] as [number[], number][]) {
      const r = replayWithSetup(base, setup, focus)!;
      expect(r.input.arena).toBe(base.input.arena);
      expect(r.input.defender).toEqual(base.input.defender);
      expect(r.input.dice).toEqual(base.input.dice);
      expect(r.input.challenger).toMatchObject({ element: base.input.challenger.element, affinity: base.input.challenger.affinity, setup, focus });
    }
    expect(replayWithSetup(base, [9, 0, 0, 7], 0)).toBeNull();
  });
});
