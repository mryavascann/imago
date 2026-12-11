import { evolutionCode } from "@imago/rules";
import { describe, expect, it } from "vitest";
import type { Creature } from "../types";
import {
  artOf,
  careerFromChain,
  careerOverEyebrow,
  carriedGuesses,
  classAtBattle,
  creatureLabel,
  fleesIfLost,
  formatX2,
  freePlayHatchOpen,
  nestHatchKind,
  gateFor,
  heartIcons,
  heartsView,
  stageHearts,
  lossesOf,
  MAX_HEARTS,
  pendingState,
  projectCareer,
} from "./career";
import { evolutionFromCode } from "./settlement";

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
  candidates: [2, 0, 0],
  seedKind: 0,
  reservedFor: 0,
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
    expect(projectCareer(evo, { won: true, valid: true, evolution: evolutionFromCode(evolutionCode({ element: 1, affinity: 0 }, 1, 2)) }).evolution).toEqual({ class: "plain", battle: 4, remaining: 3 });
    // invalid setup: popped
    expect(projectCareer(c3, { won: false, valid: false }).status).toBe("popped");
    // settled: nothing to project
    expect(projectCareer(creature({ battlesPlayed: 3, wins: 1 }), { won: true, valid: true }).wins).toBe(1);
  });

  it("explains the evolution gate", () => {
    const waiting = gateFor(careerFromChain(creature({ battlesPlayed: 1, wins: 1 })));
    expect(waiting).toMatchObject({ open: false, reason: "needsWins", winsNeeded: 1, tone: "waiting" });
    expect(waiting.headline).toBe("Evolution opens after 2 wins — you have 1");
    const open = gateFor(careerFromChain(creature({ battlesPlayed: 3, wins: 2 })));
    expect(open).toMatchObject({ open: true, tone: "open", headline: "Evolution is open: add it to this battle" });
    expect(open.detail).toMatch(/Battle 5 is the last battle/);
    const last = gateFor(careerFromChain(creature({ battlesPlayed: 4, wins: 2 })));
    expect(last).toMatchObject({ open: true, tone: "last", headline: "Last chance: this is the last battle that can carry evolution" });
    const passed = gateFor(careerFromChain(creature({ battlesPlayed: 5, wins: 2 })));
    expect(passed).toMatchObject({ open: false, reason: "deadlinePassed", tone: "closed", headline: "This career can no longer evolve (the deadline was battle 5)" });
    // not enough battles left to collect the wins before the deadline
    expect(gateFor(careerFromChain(creature({ battlesPlayed: 3, wins: 0 }))).tone).toBe("closed");
    expect(gateFor(careerFromChain(creature({ battlesPlayed: 3, wins: 1 }))).tone).toBe("waiting");
    expect(gateFor(careerFromChain(creature({ battlesPlayed: 3, wins: 2, evolvedAt: 3, evoClass: "plain" })))).toMatchObject({ reason: "alreadyEvolved", headline: "Evolved: Plain" });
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

  it("warns before the battle that can make the hunchling flee", () => {
    const c = careerFromChain(creature({ battlesPlayed: 3, wins: 1, hearts: 1 }));
    expect(fleesIfLost(c, false)).toBe(true);
    // evolving in this battle saves it: an evolved creature never flees
    expect(fleesIfLost(careerFromChain(creature({ battlesPlayed: 3, wins: 2, hearts: 1 })), true)).toBe(false);
    // protected battle: no heart is lost
    expect(fleesIfLost(careerFromChain(creature({ battlesPlayed: 1, wins: 0, hearts: 1 })), false)).toBe(false);
    expect(fleesIfLost(careerFromChain(creature({ battlesPlayed: 3, hearts: 2 })), false)).toBe(false);
  });

  it("says whether hearts are on-chain or after a battle not written yet", () => {
    const chain = heartsView(creature({ battlesPlayed: 1, hearts: 3 }), null);
    expect(chain).toMatchObject({ hearts: 3, source: "chain", afterBattle: null, nextBattle: 2, nextProtected: true, protectedBattles: 2 });
    const c = creature({ battlesPlayed: 3, hearts: 3, lastBattle: 9, lastBattleSettled: false });
    const after = heartsView(c, projectCareer(c, { won: false, valid: true }));
    expect(after).toMatchObject({ hearts: 2, chainHearts: 3, source: "after", afterBattle: 3, nextBattle: 4, nextProtected: false });
  });

  it("cracks only the heart lost in the battle just shown (not yet on-chain), and the stage sees before / after", () => {
    const c = creature({ battlesPlayed: 3, hearts: 3, lastBattle: 9, lastBattleSettled: false });
    const after = heartsView(c, projectCareer(c, { won: false, valid: true }));
    expect(heartIcons(after)).toEqual({ full: 2, cracked: 1, empty: after.max - 3 });
    expect(stageHearts(after)).toEqual({ max: after.max, before: 3, after: 2 });
    // once written on-chain there is no "just lost" heart any more
    const chain = heartsView(creature({ battlesPlayed: 3, hearts: 2 }), null);
    expect(heartIcons(chain)).toEqual({ full: 2, cracked: 0, empty: chain.max - 2 });
    expect(stageHearts(chain)).toEqual({ max: chain.max, before: 2, after: 2 });
    // a won battle cracks nothing
    const won = heartsView(c, projectCareer(c, { won: true, valid: true }));
    expect(heartIcons(won).cracked).toBe(0);
  });
});

describe("Nest: a fought battle whose result was already read", () => {
  // Regression: between two battles the contract's pendingBattle() is ALWAYS the last battle, because its result is
  // written on-chain with the next battle transaction. The Nest used to call it "waiting to be read" forever.
  it("does not ask to read a result that was read", () => {
    const c = creature({ battlesPlayed: 2, lastBattle: 5, lastBattleSettled: false });
    const unread = pendingState(c, 5, false);
    expect(unread).toMatchObject({ kind: "unread", battleId: 5, battleNo: 2 });
    const read = pendingState(c, 5, true);
    expect(read.kind).toBe("read");
    expect((read as { text: string }).text).toBe("Battle 2 is done. Its result is written on-chain with your next battle.");
    expect((read as { text: string }).text).not.toMatch(/waiting to be read/);
    expect(pendingState(creature({ battlesPlayed: 6 }), 9, true)).toMatchObject({ kind: "read", text: "Battle 6 is done. Retire to write its result on-chain." });
    expect(pendingState(c, 0, false)).toEqual({ kind: "none" });
  });
});

describe("first game", () => {
  const first = (over: Partial<Creature> = {}) => creature({ mode: 0, hearts: 4, ...over });
  it("uses the first-game rules: 4 hearts, gate open after 2 wins OR after battle 3", () => {
    expect(careerFromChain(first()).mode).toBe("firstGame");
    expect(heartsView(first(), null).max).toBe(4);
    const g2 = gateFor(careerFromChain(first({ battlesPlayed: 2, wins: 1 })));
    expect(g2).toMatchObject({ open: false, tone: "waiting" });
    expect(g2.headline).toMatch(/after battle 3/);
    expect(gateFor(careerFromChain(first({ battlesPlayed: 3, wins: 0 }))).open).toBe(true);
    expect(gateFor(careerFromChain(first({ battlesPlayed: 2, wins: 2 }))).open).toBe(true);
    const last = gateFor(careerFromChain(first({ battlesPlayed: 5, wins: 1 })));
    expect(last).toMatchObject({ open: true, tone: "last" });
    expect(last.detail).toMatch(/end of its life/);
  });
  it("battle 6 unevolved: the end-of-life guesses' class applies when the battle settles; a first game never flees", () => {
    const nature = { element: 2, affinity: 1 };
    const radiant = evolutionFromCode(evolutionCode(nature, 2, 1));
    const c = first({ battlesPlayed: 6, wins: 3, hearts: 2, lastBattleSettled: false, opponent: 0 });
    expect(projectCareer(c, { won: true, valid: true, evolution: radiant })).toMatchObject({ status: "retired", evolution: { class: "radiant", battle: null, remaining: 0 } });
    // losing battle 6 on the last heart, unevolved: in a first game it evolves at the end of its life instead of fleeing
    const lastHeart = first({ battlesPlayed: 6, wins: 0, hearts: 1, lastBattleSettled: false, opponent: 0 });
    expect(projectCareer(lastHeart, { won: false, valid: true, evolution: radiant })).toMatchObject({ status: "retired", evolution: { class: "radiant" } });
    // free play still flees when the last heart goes unevolved
    const freeLastHeart = creature({ mode: 1, battlesPlayed: 5, wins: 0, hearts: 1, lastBattleSettled: false, opponent: 0 });
    expect(projectCareer(freeLastHeart, { won: false, valid: true }).status).toBe("fled");
    // settled on-chain: evolvedAt 7, remaining 0
    expect(careerFromChain(first({ battlesPlayed: 6, evolvedAt: 7, evoClass: "plain", status: "retired", endReason: "finished" })).evolution).toEqual({ class: "plain", battle: null, remaining: 0 });
    expect(classAtBattle({ evolvedAt: 7, evoClass: "plain" }, 6)).toBe("none");
  });
});

describe("Nest: the last step of a first game says Finish, free play says Retire", () => {
  it("names the same verb as the primary button, and never says flee in a first game", () => {
    const first = pendingState(creature({ mode: 0, battlesPlayed: 6 }), 9, true);
    expect(first).toMatchObject({ kind: "read", text: "Battle 6 is done. Finish the first game to write its result on-chain." });
    expect((first as { text: string }).text).not.toMatch(/retire|flee/i);
    expect(pendingState(creature({ mode: 1, battlesPlayed: 6 }), 9, true)).toMatchObject({ text: "Battle 6 is done. Retire to write its result on-chain." });
    // before the last battle both modes keep the same line
    expect(pendingState(creature({ mode: 0, battlesPlayed: 3 }), 9, true)).toMatchObject({ text: "Battle 3 is done. Its result is written on-chain with your next battle." });
  });
});

describe("Nest: free-play hatching waits until the first game is over", () => {
  const first = (over: Partial<Creature> = {}) => creature({ mode: 0, ...over });
  it("is hidden while the wallet's first game is still open or in play", () => {
    expect(freePlayHatchOpen([], true)).toBe(false);
    expect(freePlayHatchOpen([first({ status: "active", battlesPlayed: 2 })], false)).toBe(false);
    expect(freePlayHatchOpen([first({ status: "active", battlesPlayed: 6 })], false)).toBe(false);
  });
  it("shows once the first game's creature retired, also beside a free-play creature in play", () => {
    expect(freePlayHatchOpen([first({ status: "retired", endReason: "finished", battlesPlayed: 6 })], false)).toBe(true);
    expect(freePlayHatchOpen([creature({ status: "active" }), first({ status: "retired", endReason: "finished" })], false)).toBe(true);
    // a first-game rival (a seed) is not the wallet's own first game
    expect(freePlayHatchOpen([first({ seed: true, status: "active" })], false)).toBe(true);
  });
});

describe("Nest: the free-play hatch is never offered while the first-game answer is unknown", () => {
  it("is the first game without a wallet and while the answer is open or unknown; free play only on a known 'used'", () => {
    expect(nestHatchKind(false, undefined)).toBe("first-game");
    expect(nestHatchKind(true, true)).toBe("first-game");
    // a failed read (RPC trouble) is NOT 'used': hatching for free play here would spend the first game for good
    expect(nestHatchKind(true, undefined)).toBe("unknown");
    expect(nestHatchKind(true, false)).toBe("free-play");
  });
});

describe("the card's career-over line speaks to the owner only", () => {
  it("says 'your' only to the wallet that owns the creature", () => {
    expect(careerOverEyebrow(creature({ mode: 0 }), true)).toBe("Your first game is over");
    expect(careerOverEyebrow(creature({ mode: 0 }), false)).toBe("First game over");
    expect(careerOverEyebrow(creature({ mode: 1 }), true)).toBe("Career over");
    expect(careerOverEyebrow(creature({ mode: 1 }), false)).toBe("Career over");
  });
});

describe("card: guesses are shown only when the career carried them", () => {
  it("never evolved (free play, fled or finished): no guesses", () => {
    expect(carriedGuesses(creature({ status: "retired", endReason: "fled", battlesPlayed: 5 }))).toBe(false);
    expect(carriedGuesses(creature({ status: "retired", endReason: "finished", battlesPlayed: 6 }))).toBe(false);
  });
  it("an in-life evolution carried them", () => {
    expect(carriedGuesses(creature({ evolvedAt: 3, evoClass: "radiant" }))).toBe(true);
    expect(carriedGuesses(creature({ mode: 0, evolvedAt: 4, evoClass: "plain" }))).toBe(true);
  });
  it("a first game's end-of-life guesses carried them", () => {
    expect(carriedGuesses(creature({ mode: 0, evolvedAt: 7, evoClass: "scarred", status: "retired" }))).toBe(true);
  });
});
