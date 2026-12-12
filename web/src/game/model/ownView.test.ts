// An unwatched battle's result does not leak on the owner's own screens: wins, losses, hearts and the evolution stay
// as they were before that battle, with one marker, until the battle is watched (or skipped to its end).
import { evolutionCode } from "@imago/rules";
import { describe, expect, it } from "vitest";
import type { Creature } from "../types";
import { ownView, toWatchText } from "./ownView";
import { evolutionFromCode } from "./settlement";

const creature = (over: Partial<Creature> = {}): Creature => ({
  id: 54,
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

// battle 3 fought (id 77), not on-chain yet: the chain still holds 2 wins and 3 hearts from battles 1-2
const fought = (over: Partial<Creature> = {}) => creature({ battlesPlayed: 3, wins: 2, hearts: 3, lastBattle: 77, lastBattleSettled: false, ...over });
const lost = { won: false, valid: true };
const won = { won: true, valid: true };

describe("own view: an unwatched battle's result does not leak", () => {
  it("nothing pending: the chain as it is, no marker", () => {
    const v = ownView({ c: creature({ battlesPlayed: 2, wins: 1, hearts: 2 }), pendingBattleId: 0, settlement: null, watched: false, own: true });
    expect(v).toMatchObject({ toWatch: null, marker: null, masked: false, wins: 1, losses: 1, fought: 2, decided: true });
    expect(v.pending.kind).toBe("none");
    expect(v.hearts).toMatchObject({ hearts: 2, source: "chain" });
  });

  it("fought and unwatched: the state before that battle plus one marker, even when the result is known here", () => {
    for (const settlement of [null, won, lost]) {
      const v = ownView({ c: fought(), pendingBattleId: 77, settlement, watched: false, own: true });
      expect(v).toMatchObject({ masked: true, marker: "1 battle to watch", toWatch: { battleId: 77, battleNo: 3 }, wins: 2, losses: 0, fought: 3 });
      expect(v.hearts).toMatchObject({ hearts: 3, source: "chain", nextBattle: 4 });
      expect(v.career).toMatchObject({ battlesPlayed: 2, wins: 2, hearts: 3, status: "active" });
      expect(v.pending.kind).toBe("unread");
      expect(v.decided).toBe(!!settlement);
    }
    expect(toWatchText(1)).toBe("1 battle to watch");
  });

  it("an evolution carried by the unwatched battle stays hidden too", () => {
    const radiant = evolutionFromCode(evolutionCode({ element: 1, affinity: 0 }, 1, 0));
    const c = fought({ evolvedAt: 3 });
    const masked = ownView({ c, pendingBattleId: 77, settlement: { ...won, evolution: radiant }, watched: false, own: true });
    expect(masked.career.evolution).toBeNull();
    const shown = ownView({ c, pendingBattleId: 77, settlement: { ...won, evolution: radiant }, watched: true, own: true });
    expect(shown.career.evolution?.class).toBe("radiant");
  });

  it("fought and watched, not settled yet: the decided result shows", () => {
    const w = ownView({ c: fought(), pendingBattleId: 77, settlement: won, watched: true, own: true });
    expect(w).toMatchObject({ masked: false, marker: null, toWatch: null, wins: 3, losses: 0, fought: 3 });
    expect(w.pending.kind).toBe("read");
    const l = ownView({ c: fought(), pendingBattleId: 77, settlement: lost, watched: true, own: true });
    expect(l).toMatchObject({ wins: 2, losses: 1 });
    expect(l.hearts).toMatchObject({ hearts: 2, chainHearts: 3, source: "after", afterBattle: 3 });
    // watched but the result is not in this browser (cache cleared): the chain, without the marker
    const unknown = ownView({ c: fought(), pendingBattleId: 77, settlement: null, watched: true, own: true });
    expect(unknown).toMatchObject({ masked: false, marker: null, wins: 2, losses: 0, decided: false });
  });

  it("settled: the chain, whatever this browser watched", () => {
    const c = creature({ battlesPlayed: 3, wins: 3, hearts: 3, lastBattle: 77, lastBattleSettled: true });
    for (const watched of [true, false]) {
      const v = ownView({ c, pendingBattleId: 77, settlement: won, watched, own: true });
      expect(v).toMatchObject({ masked: false, marker: null, wins: 3, losses: 0 });
      expect(v.hearts.source).toBe("chain");
    }
  });

  it("first game, battle 6 fought and unwatched: no 'over' and no end-of-life class until watched; a first game never flees", () => {
    const radiant = evolutionFromCode(evolutionCode({ element: 2, affinity: 1 }, 2, 1));
    const c = creature({ mode: 0, battlesPlayed: 6, wins: 0, hearts: 1, lastBattle: 90, lastBattleSettled: false, opponent: 0 });
    const masked = ownView({ c, pendingBattleId: 90, settlement: { ...lost, evolution: radiant }, watched: false, own: true });
    expect(masked).toMatchObject({ masked: true, marker: "1 battle to watch", toWatch: { battleNo: 6 }, wins: 0, losses: 5 });
    expect(masked.career).toMatchObject({ battlesPlayed: 5, status: "active", evolution: null });
    expect(masked.hearts).toMatchObject({ hearts: 1, max: 4, source: "chain" });
    const shown = ownView({ c, pendingBattleId: 90, settlement: { ...lost, evolution: radiant }, watched: true, own: true });
    expect(shown.career).toMatchObject({ status: "retired", evolution: { class: "radiant" } });
    expect(shown.career.status).not.toBe("fled");
  });

  it("free play: a flee decided in the unwatched battle stays hidden until it is watched", () => {
    const c = creature({ mode: 1, battlesPlayed: 4, wins: 0, hearts: 1, lastBattle: 80, lastBattleSettled: false });
    const masked = ownView({ c, pendingBattleId: 80, settlement: lost, watched: false, own: true });
    expect(masked.career.status).toBe("active");
    expect(masked.hearts.hearts).toBe(1);
    expect(ownView({ c, pendingBattleId: 80, settlement: lost, watched: true, own: true }).career.status).toBe("fled");
  });

  it("a creature that is not the viewer's: never masked, no marker", () => {
    const v = ownView({ c: fought(), pendingBattleId: 77, settlement: null, watched: false, own: false });
    expect(v).toMatchObject({ masked: false, marker: null, toWatch: null, wins: 2, losses: 0 });
    expect(v.hearts.source).toBe("chain");
  });
});

describe("own view: the creature's look (art, and so its name) as its owner may see it now", () => {
  // battle 4 carried the evolution (guessed Grass / affinity 1); its settlement is decided but not on-chain yet
  const evolving = (over: Partial<Creature> = {}) =>
    creature({ battlesPlayed: 4, wins: 2, hearts: 2, lastBattle: 88, lastBattleSettled: false, evolvedAt: 4, guessElement: 1, guessAffinity: 1, ...over });
  const scarred = { won: true, valid: true, evolution: evolutionFromCode(evolutionCode({ element: 3, affinity: 0 }, 1, 1)) };

  it("evolving battle watched: the evolved creature (true element, guessed path, class) before the chain writes it", () => {
    const v = ownView({ c: evolving(), pendingBattleId: 88, settlement: scarred, watched: true, own: true });
    expect(v.art).toEqual({ ref: { kind: "creature", element: 3, path: "endurance" }, look: "scarred" });
  });

  it("evolving battle not watched yet: still the hunchling", () => {
    const v = ownView({ c: evolving(), pendingBattleId: 88, settlement: scarred, watched: false, own: true });
    expect(v.art).toEqual({ ref: { kind: "hatchling" }, look: "plain" });
  });

  it("result not known in this browser: the chain's look", () => {
    const v = ownView({ c: evolving(), pendingBattleId: 88, settlement: null, watched: true, own: true });
    expect(v.art).toEqual({ ref: { kind: "hatchling" }, look: "plain" });
  });

  it("someone else's creature: only what the chain shows", () => {
    const v = ownView({ c: evolving(), pendingBattleId: 88, settlement: scarred, watched: true, own: false });
    expect(v.art).toEqual({ ref: { kind: "hatchling" }, look: "plain" });
  });

  it("evolution already on-chain: the chain's look, also while a later battle waits to be watched", () => {
    const c = creature({ battlesPlayed: 5, wins: 3, lastBattle: 99, lastBattleSettled: false, evolvedAt: 3, evoClass: "radiant", element: 2, guessElement: 2, guessAffinity: 0 });
    for (const watched of [true, false]) {
      const v = ownView({ c, pendingBattleId: 99, settlement: won, watched, own: true });
      expect(v.art).toEqual({ ref: { kind: "creature", element: 2, path: "attack" }, look: "radiant" });
    }
  });

  it("first game, battle 6 watched with the end-of-life guesses: the automatic evolution's look", () => {
    const c = creature({ mode: 0, battlesPlayed: 6, wins: 1, hearts: 1, lastBattle: 66, lastBattleSettled: false, evolvedAt: 0, guessElement: 0, guessAffinity: 2 });
    const plain = { won: false, valid: true, evolution: evolutionFromCode(evolutionCode({ element: 0, affinity: 1 }, 0, 2)) };
    const v = ownView({ c, pendingBattleId: 66, settlement: plain, watched: true, own: true });
    expect(v.art).toEqual({ ref: { kind: "creature", element: 0, path: "attack" }, look: "plain" });
  });
});
