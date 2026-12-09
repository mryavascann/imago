import { battle, packDice, packSetup, publishedBattleInput } from "@imago/rules";
import { describe, expect, it } from "vitest";
import { chunkList, decodePublished, factsFromEvents, publishGroups, sidesFrom, type PublishCreature } from "./published";
import { verifyBattle } from "./verify";

const dice = { hits: [3, 0, 2, 1, 1, 2], crits: [15, 0, 7], coins: [1, 0] };
const diceList11 = [...dice.hits, ...dice.crits, ...dice.coins];

describe("publication groups", () => {
  it("a full first game is one request of 32 handles", () => {
    const creatures: PublishCreature[] = [{ id: 10, seed: false }, ...[11, 12, 13, 14, 15, 16].map((id) => ({ id, seed: true }))];
    const battles = [1, 2, 3, 4, 5, 6].map((id) => ({ id, diceRevealed: true }));
    const g = publishGroups(creatures, battles);
    expect(g).toHaveLength(1);
    expect(g[0]!.handles).toBe(32);
  });

  it("never puts more than `max` handles in one request and keeps the order", () => {
    const creatures = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, seed: i % 2 === 0 }));
    const battles = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, diceRevealed: i % 3 !== 0 }));
    const g = publishGroups(creatures, battles, 50);
    expect(g.every((x) => x.handles <= 50)).toBe(true);
    expect(g.flatMap((x) => x.creatures.map((c) => c.id))).toEqual(creatures.map((c) => c.id));
    expect(g.flatMap((x) => x.battles.map((b) => b.id))).toEqual(battles.map((b) => b.id));
    expect(chunkList([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("published values", () => {
  it("decodes publishHandles cleartexts (packed with the rules' helpers) in contract order", () => {
    const group = { creatures: [{ id: 7, seed: false }, { id: 8, seed: true }], battles: [{ id: 3, diceRevealed: true }, { id: 4, diceRevealed: false }] };
    const values = [2n, 1n, 0n, 3n, packSetup([4, 4, 4, 4, 2]), packSetup([6, 3, 4, 3, 0]), BigInt(packDice(dice)), packSetup([5, 3, 4, 4, 1])];
    const f = decodePublished(group, values);
    expect(f.natures.get(7)).toEqual({ element: 2, affinity: 1, seedSetup: null });
    expect(f.natures.get(8)).toEqual({ element: 0, affinity: 3, seedSetup: [4, 4, 4, 4, 2] });
    expect(f.battles.get(3)).toEqual({ setup: [6, 3, 4, 3, 0], dice: diceList11 });
    expect(f.battles.get(4)).toEqual({ setup: [5, 3, 4, 4, 1], dice: null });
    expect(() => decodePublished(group, values.slice(1))).toThrow(/Expected 8/);
  });

  it("recomputes a tutorial-rival battle like the rules' publishedBattleInput, and verifies it", () => {
    const f = factsFromEvents(
      [
        { id: 7, element: 1, affinity: 2, seedSetup: [0, 0, 0, 0, 0], seed: false },
        { id: 8, element: 3, affinity: 0, seedSetup: [4, 4, 4, 4, 1], seed: true },
      ],
      [{ battleId: 3, setup: [6, 3, 4, 3, 0], withDice: true, dice: diceList11 }],
    );
    const ctx = { battleId: 3, challenger: 7, defender: 8, defenderSetup: 0, defenderSeedKind: 2, defenderIsSeed: true, challengerClass: "none", defenderClass: "none" } as const;
    const s = sidesFrom(f, ctx);
    expect(s.missing).toBeNull();
    expect(s.defender!.seedWeakening).toEqual({ hit: -7, hp: -26 });
    const ref = publishedBattleInput({
      arena: 2,
      challenger: { nature: { element: 1, affinity: 2 }, setup: [6, 3, 4, 3, 0], evolution: "none" },
      defender: { nature: { element: 3, affinity: 0 }, setup: [4, 4, 4, 4, 1], evolution: "none", seedKind: 2 },
      dice: diceList11,
    });
    const mine = battle({ challenger: s.challenger!, defender: s.defender!, arena: 2, dice: s.dice! });
    expect(mine).toEqual(battle(ref));
    const v = verifyBattle({ battleId: 3, battleNo: 1, arena: 2, challenger: s.challenger, defender: s.defender, dice: s.dice, chain: { settled: true, challengerWins: mine.challengerWins } });
    expect(v.status).toBe("verified");
    const wrong = verifyBattle({ battleId: 3, battleNo: 1, arena: 2, challenger: s.challenger, defender: s.defender, dice: s.dice, chain: { settled: true, challengerWins: !mine.challengerWins } });
    expect(wrong.status).toBe("mismatch");
  });

  it("a player defender fights with the setup of the battle it sealed last; missing values are named", () => {
    const f = factsFromEvents(
      [
        { id: 1, element: 0, affinity: 0, seedSetup: [0, 0, 0, 0, 0], seed: false },
        { id: 2, element: 2, affinity: 3, seedSetup: [0, 0, 0, 0, 0], seed: false },
      ],
      [
        { battleId: 5, setup: [4, 4, 4, 4, 0], withDice: false, dice: Array(11).fill(0) },
        { battleId: 9, setup: [2, 6, 0, 8, 3], withDice: false, dice: Array(11).fill(0) },
      ],
    );
    const s = sidesFrom(f, { battleId: 5, challenger: 1, defender: 2, defenderSetup: 9, defenderSeedKind: 0, defenderIsSeed: false, challengerClass: "none", defenderClass: "plain" });
    expect(s.defender).toMatchObject({ setup: [2, 6, 0, 8], focus: 3, evolution: "plain" });
    expect(s.missing).toMatch(/dice/);
    const t = sidesFrom(f, { battleId: 5, challenger: 1, defender: 3, defenderSetup: 0, defenderSeedKind: 1, defenderIsSeed: true, challengerClass: "none", defenderClass: "none" });
    expect(t.missing).toMatch(/rival #3/);
  });
});
