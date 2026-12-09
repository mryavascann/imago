import { describe, expect, it } from "vitest";
import type { Creature } from "../types";
import { artOf, careerFromChain, classAtBattle, creatureLabel, formatX2, gateFor, lossesOf, MAX_HEARTS, projectCareer } from "./career";

const creature = (over: Partial<Creature> = {}): Creature => ({
  id: 1,
  owner: "0x0000000000000000000000000000000000000001",
  mode: 1,
  status: "active",
  endReason: "none",
  seed: false,
  battlesPlayed: 0,
  wins: 0,
  hearts: 3,
  defenses: 0,
  opponent: 2,
  arena: 0,
  inPool: false,
  evolvedAt: 0,
  evoClass: "none",
  guessElement: 0,
  guessAffinity: 0,
  element: 0,
  form: 0,
  cardX2: 0,
  scoreX2: 0,
  lastBattle: 0,
  lastBattleSettled: true,
  setupBattle: 0,
  lastActive: 0,
  popped: false,
  battles: [0, 0, 0, 0, 0, 0],
  ...over,
});

describe("career summary", () => {
  it("shows x2 scores as real numbers", () => {
    expect(formatX2(9)).toBe("4.5");
    expect(formatX2(-10)).toBe("-5");
    expect(formatX2(4)).toBe("2");
    expect(formatX2(0)).toBe("0");
  });

  it("maps the chain record onto the career rules", () => {
    expect(MAX_HEARTS).toBe(3);
    const c = careerFromChain(creature({ battlesPlayed: 4, wins: 2, hearts: 2, evolvedAt: 3, evoClass: "radiant" }));
    expect(c).toEqual({ mode: "free", battlesPlayed: 4, wins: 2, hearts: 2, evolution: { class: "radiant", battle: 3, remaining: 4 }, status: "active" });
    expect(careerFromChain(creature({ status: "retired", endReason: "fled" })).status).toBe("fled");
    expect(careerFromChain(creature({ popped: true, status: "retired", endReason: "popped" })).status).toBe("popped");
  });

  it("projects a decided but unsettled battle: hearts, flee, end of life and the evolution it carried", () => {
    // battle 3 lost (not protected): a heart goes
    const c3 = creature({ battlesPlayed: 3, wins: 0, hearts: 3, lastBattle: 7, lastBattleSettled: false });
    expect(projectCareer(c3, { won: false, valid: true })).toMatchObject({ battlesPlayed: 3, hearts: 2, status: "active" });
    // battle 2 lost: protected
    expect(projectCareer(creature({ battlesPlayed: 2, lastBattleSettled: false }), { won: false, valid: true }).hearts).toBe(3);
    // last heart lost unevolved: flees
    expect(projectCareer(creature({ battlesPlayed: 5, hearts: 1, lastBattleSettled: false }), { won: false, valid: true }).status).toBe("fled");
    // battle 6: retires
    expect(projectCareer(creature({ battlesPlayed: 6, wins: 3, hearts: 2, lastBattleSettled: false, opponent: 0 }), { won: true, valid: true })).toMatchObject({ wins: 4, status: "retired" });
    // the pending battle carried the evolution
    const evo = creature({ battlesPlayed: 4, wins: 2, evolvedAt: 4, lastBattleSettled: false });
    expect(projectCareer(evo, { won: true, valid: true, evolution: { radiant: false, elementRight: true, element: 1 } }).evolution).toEqual({ class: "plain", battle: 4, remaining: 3 });
    // invalid setup: popped
    expect(projectCareer(c3, { won: false, valid: false }).status).toBe("popped");
    // settled: nothing to project
    expect(projectCareer(creature({ battlesPlayed: 3, wins: 1 }), { won: true, valid: true }).wins).toBe(1);
  });

  it("explains the evolution gate", () => {
    expect(gateFor(careerFromChain(creature({ battlesPlayed: 1, wins: 1 })))).toMatchObject({ open: false, reason: "needsWins", winsNeeded: 1 });
    const open = gateFor(careerFromChain(creature({ battlesPlayed: 3, wins: 2 })));
    expect(open.open).toBe(true);
    expect(open.text).toMatch(/battle 4/);
    expect(gateFor(careerFromChain(creature({ battlesPlayed: 5, wins: 2 })))).toMatchObject({ open: false, reason: "deadlinePassed" });
    expect(gateFor(careerFromChain(creature({ battlesPlayed: 3, wins: 2, evolvedAt: 3, evoClass: "plain" }))).reason).toBe("alreadyEvolved");
  });

  it("labels, art and losses", () => {
    expect(creatureLabel(creature({ opponent: 0 }))).toBe("waiting for rivals");
    expect(creatureLabel(creature(), false)).toBe("rival left");
    expect(creatureLabel(creature({ seed: true }))).toBe("seed");
    expect(creatureLabel(creature({ popped: true }))).toBe("popped");
    expect(artOf(creature())).toEqual({ ref: { kind: "hatchling" }, look: "plain" });
    expect(artOf(creature({ evolvedAt: 4, evoClass: "none" })).ref).toEqual({ kind: "hatchling" });
    expect(artOf(creature({ evolvedAt: 4, evoClass: "scarred", element: 3, guessAffinity: 1 }))).toEqual({ ref: { kind: "creature", element: 3, path: "endurance" }, look: "scarred" });
    expect(classAtBattle({ evolvedAt: 4, evoClass: "radiant" }, 3)).toBe("none");
    expect(classAtBattle({ evolvedAt: 4, evoClass: "radiant" }, 4)).toBe("radiant");
    expect(lossesOf(creature({ battlesPlayed: 4, wins: 1, lastBattleSettled: false }))).toBe(2);
  });
});
