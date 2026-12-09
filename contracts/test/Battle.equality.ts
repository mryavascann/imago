// Randomized equality: on-chain battle == reference `fightSample` (frozen rule) with the same dice.
// Seeded; set BATTLE_SEED to reproduce a run. Every case checks the winner, all six hits, cumulative damage,
// the shared view and both private views (for valid inputs; for invalid inputs only the winner is defined).
import assert from "node:assert/strict";
import { network } from "hardhat";
import { referenceBattle, seededRng, type Dice, type EvoClass, type Expected, type Side } from "./helpers/reference.js";
import {
  assertMatches,
  battleWithDice,
  connectBattleChain,
  deployHarness,
  guessesFor,
  makeCreature,
  readBattle,
  sealCreature,
  NO_EVOLVE,
} from "./helpers/battle.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

const SEED = Number(process.env.BATTLE_SEED ?? 20261209);
const rnd = seededRng(SEED);
const int = (n: number) => Math.floor(rnd() * n);

const VALID_SETUPS: [number, number, number, number][] = [];
for (let p = 0; p <= 8; p++)
  for (let a = 0; a <= 8; a++)
    for (let s = 0; s <= 8; s++) {
      const v = 16 - p - a - s;
      if (v >= 0 && v <= 8) VALID_SETUPS.push([p, a, s, v]);
    }

type Case = {
  label: string;
  A: Side;
  B: Side;
  arena: number;
  dice: Dice;
  /** Challenger evolves inside this battle (class from public guesses); A.evo is then the resulting class. */
  evolveInBattle?: boolean;
};

function randomSide(evo: EvoClass = "none"): Side {
  const affinity = int(4);
  return {
    setup: VALID_SETUPS[int(VALID_SETUPS.length)],
    focus: rnd() < 0.5 ? affinity : (affinity + 1 + int(3)) % 4,
    element: int(4),
    affinity,
    evo,
  };
}

function randomDice(): Dice {
  return {
    hit: Array.from({ length: 6 }, () => int(4)),
    crit: Array.from({ length: 3 }, () => int(16)),
    coin: [int(2), int(2)],
  };
}

function withSetup(s: Side, setup: [number, number, number, number], focus = s.focus): Side {
  return { ...s, setup, focus };
}

function buildCases(): Case[] {
  const cases: Case[] = [];
  const add = (label: string, c: Omit<Case, "label">) => cases.push({ label, ...c });

  // all four affinities, matched on both sides
  for (let aff = 0; aff < 4; aff++) {
    const A = { ...randomSide(), affinity: aff, focus: aff };
    const B = { ...randomSide(), affinity: (aff + 1) % 4, focus: (aff + 1) % 4 };
    add(`affinity ${aff} matched (both)`, { A, B, arena: int(4), dice: randomDice() });
  }
  // focus not matched on either side
  for (let i = 0; i < 2; i++) {
    const A = randomSide();
    const B = randomSide();
    add(`focus missed (both) #${i}`, {
      A: { ...A, focus: (A.affinity + 2) % 4 },
      B: { ...B, focus: (B.affinity + 1) % 4 },
      arena: int(4),
      dice: randomDice(),
    });
  }
  // element relations: superior, weak, same, opposite
  for (const [rel, delta] of [
    ["superior", 1],
    ["weak", 3],
    ["same", 0],
    ["opposite", 2],
  ] as const) {
    const A = randomSide();
    const B = { ...randomSide(), element: (A.element + delta) % 4 };
    add(`element ${rel}`, { A, B, arena: int(4), dice: randomDice() });
  }
  // arena = challenger's element, arena = defender's element
  {
    const A = randomSide();
    const B = randomSide();
    add("arena = challenger element", { A, B, arena: A.element, dice: randomDice() });
    const A2 = randomSide();
    const B2 = { ...randomSide(), element: (A2.element + 1) % 4 };
    add("arena = defender element", { A: A2, B: B2, arena: B2.element, dice: randomDice() });
  }
  // equal speed (defender strikes first, no crit)
  for (let i = 0; i < 2; i++) {
    const A = withSetup(randomSide(), [4, 4, 4, 4], 0);
    const B = withSetup(randomSide(), [5, 3, 4, 4], 1);
    A.affinity = 1; // attunement on Armor: speed stays 4
    B.affinity = 3; // attunement on Vitality: speed stays 4
    add(`equal speed #${i}`, { A, B, arena: int(4), dice: randomDice() });
  }
  // speed difference >= 4 and >= 6, both directions, low crit dice to force crits
  {
    const A = withSetup({ ...randomSide(), affinity: 0 }, [6, 2, 6, 2], 0); // speed 6
    const B = withSetup({ ...randomSide(), affinity: 0 }, [6, 6, 2, 2], 1); // speed 2
    add("challenger faster by 4", { A, B, arena: int(4), dice: { ...randomDice(), crit: [0, 1, 2] } });
    const A2 = withSetup({ ...randomSide(), affinity: 2 }, [4, 4, 8, 0], 2); // speed 11
    const B2 = withSetup({ ...randomSide(), affinity: 0 }, [8, 4, 0, 4], 1); // speed 0
    add("challenger faster by 11", { A: A2, B: B2, arena: int(4), dice: randomDice() });
    const A3 = withSetup({ ...randomSide(), affinity: 3 }, [8, 6, 0, 2], 3); // speed 0
    const B3 = withSetup({ ...randomSide(), affinity: 2 }, [4, 2, 6, 4], 2); // speed 9
    add("defender faster by 9", { A: A3, B: B3, arena: int(4), dice: { ...randomDice(), crit: [3, 15, 8] } });
    const A4 = withSetup({ ...randomSide(), affinity: 1 }, [6, 4, 2, 4], 0); // speed 2
    const B4 = withSetup({ ...randomSide(), affinity: 1 }, [4, 4, 6, 2], 0); // speed 6 -> diff 4
    add("defender faster by 4", { A: A4, B: B4, arena: int(4), dice: randomDice() });
    const A5 = withSetup({ ...randomSide(), affinity: 1 }, [4, 4, 2, 6], 0); // speed 2
    const B5 = withSetup({ ...randomSide(), affinity: 1 }, [4, 2, 8, 2], 0); // speed 8 -> diff 6
    add("defender faster by 6", { A: A5, B: B5, arena: int(4), dice: randomDice() });
  }
  // faint in round 1: A = 8-0-8-0 Speed-attuned (speed 11, power 8), B = 8-0-7-1 (hp 41, speed 7), A superior + arena
  {
    const A: Side = { setup: [8, 0, 8, 0], focus: 2, element: 0, affinity: 2, evo: "none" };
    const B: Side = { setup: [8, 0, 7, 1], focus: 3, element: 1, affinity: 0, evo: "none" };
    add("faint in round 1 (first striker crits)", { A, B, arena: 0, dice: { hit: [3, 0, 0, 0, 0, 0], crit: [0, 0, 0], coin: [1, 1] } });
    const A2: Side = { setup: [0, 8, 0, 8], focus: 0, element: 2, affinity: 1, evo: "none" };
    const B2: Side = { setup: [8, 0, 8, 0], focus: 0, element: 1, affinity: 0, evo: "none" };
    add("faint in round 2 or 3 (long fight)", { A: A2, B: B2, arena: 1, dice: { hit: [3, 3, 3, 3, 3, 3], crit: [0, 0, 0], coin: [0, 1] } });
  }
  // invalid inputs: challenger must lose
  {
    const base = randomSide();
    add("invalid: sum 32", { A: withSetup(base, [8, 8, 8, 8]), B: randomSide(), arena: int(4), dice: randomDice() });
    add("invalid: stat 9", { A: withSetup(base, [9, 7, 0, 0]), B: randomSide(), arena: int(4), dice: randomDice() });
    add("invalid: focus 4", { A: withSetup(base, [4, 4, 4, 4], 4), B: randomSide(), arena: int(4), dice: randomDice() });
    add("invalid: wrap to 16 (200+72)", { A: withSetup(base, [200, 72, 0, 0]), B: randomSide(), arena: int(4), dice: randomDice() });
    add("invalid: sum 15", { A: withSetup(base, [8, 7, 0, 0]), B: randomSide(), arena: int(4), dice: randomDice() });
    add("invalid defender, valid challenger", { A: randomSide(), B: withSetup(randomSide(), [8, 8, 0, 1]), arena: int(4), dice: randomDice() });
  }
  // evolution classes on both sides (test setter), every combination of one class per side
  const classes: EvoClass[] = ["radiant", "plain", "scarred"];
  for (const ca of ["none", ...classes] as EvoClass[])
    for (const cb of classes) {
      add(`evolved: challenger ${ca}, defender ${cb}`, { A: randomSide(ca), B: randomSide(cb), arena: int(4), dice: randomDice() });
    }
  // evolution inside the battle transaction (plan A with evolve = true)
  for (const c of classes) {
    add(`evolve in battle -> ${c}`, { A: randomSide(c), B: randomSide(), arena: int(4), dice: randomDice(), evolveInBattle: true });
  }
  // Radiant with a focus that misses the affinity: attunement still applies
  {
    const A = randomSide("radiant");
    add("radiant ignores focus", { A: { ...A, focus: (A.affinity + 1) % 4 }, B: randomSide("radiant"), arena: A.element, dice: randomDice() });
  }
  // random fill up to 64 cases
  while (cases.length < 64) {
    const pick = (): EvoClass => (rnd() < 0.7 ? "none" : classes[int(3)]);
    add(`random #${cases.length}`, { A: randomSide(pick()), B: randomSide(pick()), arena: int(4), dice: randomDice() });
  }
  return cases;
}

describe("Battle: equality with the reference rule (randomized)", function () {
  this.timeout(3_600_000);
  const CASES = buildCases();
  let h: Awaited<ReturnType<typeof deployHarness>>;
  let ownerA: any;
  let ownerB: any;
  let nextId = 1;
  const coverage = { koRound1: 0, ko: 0, aWins: 0, bWins: 0, crit: 0, equalSpeed: 0, diff4: 0, diff6: 0 };

  before(async function () {
    console.log(`      seed = ${SEED} (set BATTLE_SEED to reproduce), cases = ${CASES.length}`);
    [ownerA, ownerB] = await ethers.getSigners();
    h = await deployHarness(conn);
  });

  for (const c of CASES) {
    it(c.label, async function () {
      const cId = nextId++;
      const dId = nextId++;
      const e: Expected = referenceBattle(c.A, c.B, c.arena, c.dice);
      await makeCreature(conn, h, ownerA, cId, c.A.element, c.A.affinity, c.evolveInBattle ? "none" : c.A.evo);
      await makeCreature(conn, h, ownerB, dId, c.B.element, c.B.affinity, c.B.evo);
      await sealCreature(conn, h, ownerB, dId, c.B);
      const req = c.evolveInBattle ? guessesFor(c.A.element, c.A.affinity, c.A.evo) : NO_EVOLVE;
      const { battleId } = await battleWithDice(conn, h, ownerA, cId, dId, c.A, c.dice, c.arena, req);
      const on = await readBattle(conn, h.harness, battleId);
      assertMatches(on, e, c.dice, c.label);
      if (!e.validA) assert.equal(on.challengerWins, false, "invalid challenger loses");

      // coverage bookkeeping
      const dS = e.profA.S - e.profB.S;
      if (e.ko) coverage.ko++;
      if (e.ko && e.strikeHits.slice(2).every((x) => x === 0)) coverage.koRound1++;
      if (e.challengerWins) coverage.aWins++;
      else coverage.bWins++;
      if (e.crits.some(Boolean)) coverage.crit++;
      if (dS === 0) coverage.equalSpeed++;
      if (Math.abs(dS) >= 4) coverage.diff4++;
      if (Math.abs(dS) >= 6) coverage.diff6++;
    });
  }

  after(function () {
    console.log(`      coverage: ${JSON.stringify(coverage)}`);
    assert.ok(coverage.koRound1 >= 1, "a faint in round 1 is covered");
    assert.ok(coverage.equalSpeed >= 1 && coverage.diff4 >= 1 && coverage.diff6 >= 1, "speed cases covered");
    assert.ok(coverage.crit >= 1, "a crit is covered");
  });
});
