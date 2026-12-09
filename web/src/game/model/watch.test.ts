import { battle, diceList, evolve, MINTED_RIVAL_SETUPS, packDice, tutorialSeedSide, type Side } from "@imago/rules";
import { describe, expect, it } from "vitest";
import { careersFromEvents, showcase, type WatchEvent } from "./watch";

let k = 0;
const ev = (name: string, args: Record<string, unknown>, block: number): WatchEvent => ({ name, args, txHash: `0x${(++k).toString(16).padStart(64, "0")}`, blockNumber: block, logIndex: k });

/** A first game as the contract would log it: player #1, training rivals #2 #3, minted rivals #4..#7, dice published. */
function firstGameEvents(opts: { evolveIn?: number; tamper?: boolean; publish?: boolean } = {}) {
  const nature = { element: 2, affinity: 1 };
  const events: WatchEvent[] = [ev("Hatched", { id: 1n, owner: "0xP", mode: 0n, seed: false }, 1)];
  const rivals = [2, 3, 4, 5, 6, 7].map((id, i) => ({ id, kind: i === 0 ? 2 : i === 1 ? 3 : 4, element: (i + 1) % 4, affinity: i % 4, focus: (i + 2) % 4 }));
  for (const r of rivals) {
    events.push(ev("Hatched", { id: BigInt(r.id), owner: "0xGame", mode: 0n, seed: true }, 1));
    events.push(ev("SeedKind", { id: BigInt(r.id), kind: BigInt(r.kind), player: 1n }, 1));
  }
  const evolveIn = opts.evolveIn ?? 4;
  const cls = evolve({ ...nature, guessElement: 2, guessAffinity: 1 }).class; // radiant
  let wins = 0;
  for (let n = 1; n <= 6; n++) {
    const r = rivals[n - 1]!;
    const setup = [6, 3, 4, 3];
    const focus = 1;
    const dice = { hits: [n % 4, 1, 2, 3, 0, 1], crits: [n, 3, 9], coins: [1, n % 2] };
    const mintedIndex = n % 8;
    const rSetup = r.kind === 4 ? [...MINTED_RIVAL_SETUPS[mintedIndex]!] : [4, 4, 4, 4];
    const defender: Side =
      r.kind === 4
        ? { setup: rSetup, focus: r.focus, element: r.element, affinity: r.affinity, evolution: "none" }
        : tutorialSeedSide(r.kind === 2 ? 1 : 2, { element: r.element, affinity: r.affinity, focus: r.focus });
    const challenger: Side = { setup, focus, ...nature, evolution: n >= evolveIn ? cls : "none" };
    const res = battle({ challenger, defender, arena: n % 4, dice });
    const won = opts.tamper && n === 3 ? !res.challengerWins : res.challengerWins;
    wins += won ? 1 : 0;
    events.push(ev("BattleFought", { battleId: BigInt(10 + n), challenger: 1n, defender: BigInt(r.id), battleNo: BigInt(n), arena: BigInt(n % 4), defenderSetup: 0n, evolved: n === evolveIn, defenderEvolved: false }, 10 + n));
    if (n === evolveIn) events.push(ev("Evolved", { id: 1n, battleId: BigInt(10 + n), guessElement: 2n, guessAffinity: 1n, evolution: "0x01" }, 10 + n));
    events.push(ev("BattleSettled", { battleId: BigInt(10 + n), challenger: 1n, challengerWins: won, wins: BigInt(wins), hearts: 4n }, 11 + n));
    if (n === evolveIn) events.push(ev("EvolutionSettled", { id: 1n, evoClass: 1n, element: 2n, form: 5n, cardX2: 9n }, 11 + n));
    if (opts.publish !== false) {
      events.push(ev("BattlePublished", { battleId: BigInt(10 + n), setup: [...setup, focus], withDice: true, dice: diceList(packDice(dice)) }, 30));
      events.push(ev("CreaturePublished", { id: BigInt(r.id), element: r.element, affinity: r.affinity, seedSetup: [...rSetup, r.focus] }, 30));
    }
  }
  events.push(ev("Retired", { id: 1n, reason: 1n, scoreX2: BigInt(2 * wins + 9) }, 20));
  for (const r of rivals) events.push(ev("Retired", { id: BigInt(r.id), reason: 6n, scoreX2: 0n }, 20));
  if (opts.publish !== false) events.push(ev("CreaturePublished", { id: 1n, element: 2n, affinity: 1n, seedSetup: [0, 0, 0, 0, 0] }, 30));
  return events;
}

describe("Watch: careers from events alone", () => {
  it("rebuilds a published first game and verifies 6/6 (training rivals weakened, minted rivals from their setup)", () => {
    const careers = careersFromEvents(firstGameEvents());
    expect(careers).toHaveLength(1); // rivals retired "with player" are not careers of their own
    const c = careers[0]!;
    expect(c.creature).toMatchObject({ id: 1, mode: 0, evoClass: "radiant", evolvedAt: 4 });
    expect(c.total).toBe(6);
    expect(c.verified).toBe(6);
    expect(c.fullyVerified).toBe(true);
    expect(c.check.evolution).toEqual({ ok: true, expected: "radiant" });
    expect(c.check.rows[0]!.sides.defender!.seedWeakening).toEqual({ hit: -7, hp: -26 });
    expect(c.check.rows[3]!.sides.challenger!.evolution).toBe("radiant");
    expect(showcase(careers)?.creature.id).toBe(1);
  });

  it("flags a recorded winner that the engine does not reproduce", () => {
    const c = careersFromEvents(firstGameEvents({ tamper: true }))[0]!;
    expect(c.check.rows[2]!.verdict.status).toBe("mismatch");
    expect(c.fullyVerified).toBe(false);
    expect(showcase([c])).toBeNull();
  });

  it("an unpublished career is listed but pending, and is never the showcase", () => {
    const c = careersFromEvents(firstGameEvents({ publish: false }))[0]!;
    expect(c.published).toBe(false);
    expect(c.verified).toBe(0);
    expect(c.check.rows.every((r) => r.verdict.status === "pending")).toBe(true);
    expect(showcase([c])).toBeNull();
  });
});
