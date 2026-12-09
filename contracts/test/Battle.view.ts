// Private view: contract == engine. For seeded cases (valid and invalid inputs, every evolution class), the view
// bytes each owner decrypts with user decryption equal `battle().privateView` from @imago/rules
// (packages/rules/src). Set VIEW_SEED to reproduce another run.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { seededRng, type Dice, type EvoClass, type Side } from "./helpers/reference.js";
import { battleWithDice, connectBattleChain, deployHarness, makeCreature, sealCreature } from "./helpers/battle.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { battle as engineBattle, VALID_SETUPS } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

const SEED = Number(process.env.VIEW_SEED ?? 20261210);
const rnd = seededRng(SEED);
const int = (n: number) => Math.floor(rnd() * n);
const CLASSES: EvoClass[] = ["none", "radiant", "plain", "scarred"];

type Case = { label: string; A: Side; B: Side; arena: number; dice: Dice };

function randomSide(evo: EvoClass): Side {
  const affinity = int(4);
  return {
    setup: [...VALID_SETUPS[int(VALID_SETUPS.length)]] as [number, number, number, number],
    focus: rnd() < 0.5 ? affinity : int(4),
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

function buildCases(): Case[] {
  const cases: Case[] = [];
  for (let i = 0; i < 16; i++) {
    const A = randomSide(CLASSES[i % 4]);
    const B = randomSide(CLASSES[(i >> 2) % 4]);
    cases.push({ label: `random #${i} (${A.evo} vs ${B.evo})`, A, B, arena: int(4), dice: randomDice() });
  }
  // a long fight with a faint and crits, and invalid inputs (computed with 8-bit wrapping on both sides)
  cases.push({
    label: "faint and crits",
    A: { setup: [8, 0, 8, 0], focus: 2, element: 0, affinity: 2, evo: "none" },
    B: { setup: [8, 0, 7, 1], focus: 3, element: 1, affinity: 0, evo: "none" },
    arena: 0,
    dice: { hit: [3, 0, 0, 0, 0, 0], crit: [0, 0, 0], coin: [1, 1] },
  });
  cases.push({ label: "invalid challenger: sum 32", A: { ...randomSide("none"), setup: [8, 8, 8, 8] }, B: randomSide("none"), arena: int(4), dice: randomDice() });
  cases.push({ label: "invalid challenger: wrap to 16 (200+72)", A: { ...randomSide("none"), setup: [200, 72, 0, 0] }, B: randomSide("none"), arena: int(4), dice: randomDice() });
  cases.push({ label: "invalid challenger: focus 4", A: { ...randomSide("none"), setup: [4, 4, 4, 4], focus: 4 }, B: randomSide("plain"), arena: int(4), dice: randomDice() });
  cases.push({ label: "invalid defender", A: randomSide("radiant"), B: { ...randomSide("none"), setup: [9, 7, 0, 0] }, arena: int(4), dice: randomDice() });
  return cases;
}

const toEngineSide = (s: Side) => ({ setup: s.setup, focus: s.focus, element: s.element, affinity: s.affinity, evolution: s.evo });

describe("Battle: private view equals the @imago/rules engine (user decryption)", function () {
  this.timeout(3_600_000);
  const CASES = buildCases();
  let h: Awaited<ReturnType<typeof deployHarness>>;
  let ownerA: any;
  let ownerB: any;
  let nextId = 1;

  before(async function () {
    console.log(`      seed = ${SEED} (set VIEW_SEED to reproduce), cases = ${CASES.length}`);
    [ownerA, ownerB] = await ethers.getSigners();
    h = await deployHarness(conn);
  });

  for (const c of CASES) {
    it(c.label, async function () {
      const cId = nextId++;
      const dId = nextId++;
      const e = engineBattle({
        challenger: toEngineSide(c.A),
        defender: toEngineSide(c.B),
        arena: c.arena,
        dice: { hits: c.dice.hit, crits: c.dice.crit, coins: c.dice.coin },
      });
      await makeCreature(conn, h, ownerA, cId, c.A.element, c.A.affinity, c.A.evo);
      await makeCreature(conn, h, ownerB, dId, c.B.element, c.B.affinity, c.B.evo);
      await sealCreature(conn, h, ownerB, dId, c.B);
      const { battleId } = await battleWithDice(conn, h, ownerA, cId, dId, c.A, c.dice, c.arena);

      const v = await h.harness.getBattle(battleId);
      const latest = await ethers.provider.getBlock("latest");
      const options = { validity: { startTimestamp: Math.min(latest.timestamp, Math.floor(Date.now() / 1000)) - 60, durationDays: 1 } };
      const dec = (handle: string, user: string): Promise<number> =>
        conn.fhevm.helpers.decryptUint8({ euint8: handle, contractAddress: h.address, userAddress: user, options }).then(Number);

      const onChain = {
        hitView: await Promise.all([...v.hitView].map((x: string) => dec(x, ownerA.address))),
        flags: await dec(v.flags, ownerA.address),
        barsA: await dec(v.barsA, ownerA.address),
        barsB: await dec(v.barsB, ownerB.address),
        extraA: await dec(v.extraA, ownerA.address),
        attunedShownB: await dec(v.attunedShownB, ownerB.address),
      };
      // the shared values decrypt the same for the defender
      assert.deepEqual(await Promise.all([...v.hitView].map((x: string) => dec(x, ownerB.address))), onChain.hitView, "defender sees the same hit buckets");
      assert.equal(await dec(v.flags, ownerB.address), onChain.flags, "defender sees the same flags");

      assert.deepEqual(onChain, e.privateView, `${c.label}: private view`);
      assert.equal(await conn.fhevm.helpers.decryptPublicBool({ ebool: v.challengerWins }), e.challengerWins, `${c.label}: winner`);
    });
  }
});
