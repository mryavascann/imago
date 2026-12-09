// The three worked battles of the frozen rule (packages/rules/reference/huy-ornek-dovus.mjs), reproduced exactly on-chain.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { referenceBattle, type Dice, type Side } from "./helpers/reference.js";
import {
  armorT,
  assertMatches,
  battleWithDice,
  connectBattleChain,
  deployHarness,
  encrypt8,
  makeCreature,
  readBattle,
  readSealed,
  sealCreature,
} from "./helpers/battle.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { unpackShared, unpackOwnChallenger, unpackOwnDefender } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

type Example = {
  name: string;
  A: Side;
  B: Side;
  arena: number;
  dice: Dice;
  eff: { A: [number, number, number, number, number]; B: [number, number, number, number, number] }; // P, Armor, Speed, Vitality, hp
  hitsA: number[];
  hitsB: number[];
  hpLeft: [number, number]; // max(0, .)
  challengerWins: boolean;
};

// Values copied from the rule text (section 10). Crit dice of example 3 are irrelevant (equal speed).
const EXAMPLES: Example[] = [
  {
    name: "Example 1: heavy hitter vs Speed-affine, neutral element",
    A: { setup: [8, 2, 2, 4], focus: 0, element: 0, affinity: 0, evo: "none" },
    B: { setup: [4, 2, 8, 2], focus: 2, element: 2, affinity: 2, evo: "none" },
    arena: 1,
    dice: { hit: [2, 3, 1, 0, 0, 2], crit: [5, 12, 1], coin: [1, 0] },
    eff: { A: [11, 2, 2, 4, 50], B: [4, 2, 11, 2, 44] },
    hitsA: [15, 14, 13],
    hitsB: [24, 9, 16],
    hpLeft: [1, 2],
    challengerWins: false,
  },
  {
    name: "Example 2: armored tank, superior element, challenger's arena",
    A: { setup: [2, 6, 0, 8], focus: 1, element: 3, affinity: 1, evo: "none" },
    B: { setup: [6, 0, 6, 4], focus: 0, element: 0, affinity: 0, evo: "none" },
    arena: 3,
    dice: { hit: [3, 1, 2, 2, 1, 3], crit: [0, 9, 15], coin: [0, 1] },
    eff: { A: [2, 9, 0, 8, 58], B: [9, 0, 6, 4, 50] },
    hitsA: [18, 17, 16],
    hitsB: [16, 8, 9],
    hpLeft: [25, 0],
    challengerWins: true,
  },
  {
    name: "Example 3: equal speed (defender first), weak element",
    A: { setup: [5, 3, 4, 4], focus: 3, element: 1, affinity: 3, evo: "none" },
    B: { setup: [5, 3, 4, 4], focus: 3, element: 0, affinity: 3, evo: "none" },
    arena: 2,
    dice: { hit: [0, 0, 3, 3, 2, 1], crit: [0, 0, 0], coin: [1, 1] },
    eff: { A: [5, 3, 4, 4, 54], B: [5, 3, 4, 4, 54] },
    hitsA: [6, 9, 8],
    hitsB: [7, 10, 8],
    hpLeft: [29, 31],
    challengerWins: false,
  },
];

describe("Battle: rule section 10 examples", function () {
  this.timeout(600_000);

  for (const [i, ex] of EXAMPLES.entries()) {
    it(ex.name, async function () {
      const [ownerA, ownerB] = await ethers.getSigners();
      const h = await deployHarness(conn);
      const cId = 2 * i + 1;
      const dId = 2 * i + 2;

      // the reference itself agrees with the frozen numbers
      const e = referenceBattle(ex.A, ex.B, ex.arena, ex.dice);
      assert.deepEqual(e.hitsA, ex.hitsA, "reference hits A");
      assert.deepEqual(e.hitsB, ex.hitsB, "reference hits B");
      assert.equal(e.challengerWins, ex.challengerWins, "reference winner");

      await makeCreature(conn, h, ownerA, cId, ex.A.element, ex.A.affinity, "none");
      await makeCreature(conn, h, ownerB, dId, ex.B.element, ex.B.affinity, "none");
      await sealCreature(conn, h, ownerB, dId, ex.B);
      const { battleId } = await battleWithDice(conn, h, ownerA, cId, dId, ex.A, ex.dice, ex.arena);

      // effective stats (sealed records)
      for (const [id, eff] of [
        [cId, ex.eff.A],
        [dId, ex.eff.B],
      ] as const) {
        const s = await readSealed(conn, h.harness, id);
        assert.equal(s.valid, true);
        assert.equal(s.attuned, true);
        assert.equal(s.power, eff[0], "effective Power");
        assert.equal(s.armorT, armorT(eff[1]), "armor multiplier T");
        assert.equal(s.speed, eff[2], "effective Speed");
        assert.equal(s.hp, eff[4], "HP");
      }

      const on = await readBattle(conn, h.harness, battleId);
      const strike = e.aFirst
        ? [ex.hitsA[0], ex.hitsB[0], ex.hitsA[1], ex.hitsB[1], ex.hitsA[2], ex.hitsB[2]]
        : [ex.hitsB[0], ex.hitsA[0], ex.hitsB[1], ex.hitsA[1], ex.hitsB[2], ex.hitsA[2]];
      assert.deepEqual(on.hits, strike, "every hit");
      assert.equal(on.challengerWins, ex.challengerWins, "winner");
      const dmgToA = ex.hitsB.reduce((x, y) => x + y, 0);
      const dmgToB = ex.hitsA.reduce((x, y) => x + y, 0);
      assert.equal(Math.max(0, ex.eff.A[4] - dmgToA), ex.hpLeft[0], "final HP A");
      assert.equal(Math.max(0, ex.eff.B[4] - dmgToB), ex.hpLeft[1], "final HP B");
      assert.equal(e.aFirst ? on.dmgToFirst : on.dmgToSecond, dmgToA, "cumulative damage to A");
      assert.equal(e.aFirst ? on.dmgToSecond : on.dmgToFirst, dmgToB, "cumulative damage to B");
      assertMatches(on, e, ex.dice, ex.name);

      // the winner is publicly decryptable, and the owners can decrypt exactly their view
      const v = await h.harness.getBattle(battleId);
      assert.equal(await conn.fhevm.helpers.decryptPublicBool({ ebool: v.challengerWins }), ex.challengerWins);
      // permit start: earlier of the chain clock (checked on-chain) and the wall clock (checked by the SDK)
      const latest = await ethers.provider.getBlock("latest");
      const options = { validity: { startTimestamp: Math.min(latest.timestamp, Math.floor(Date.now() / 1000)) - 60, durationDays: 1 } };
      const args = (user: string) => ({ contractAddress: h.address, userAddress: user, options });
      const shared = (user: string) => conn.fhevm.helpers.decryptUint64({ euint64: v.shared, ...args(user) }).then((x: any) => unpackShared(x));
      const ownA = (user: string) => conn.fhevm.helpers.decryptUint16({ euint16: v.ownA, ...args(user) }).then((x: any) => unpackOwnChallenger(x));
      const ownB = (user: string) => conn.fhevm.helpers.decryptUint8({ euint8: v.ownB, ...args(user) }).then((x: any) => unpackOwnDefender(x));
      assert.equal((await shared(ownerB.address)).hitView[0], strike[0] >> 1, "shared hit visible to defender");
      assert.equal((await shared(ownerA.address)).hitView[0], strike[0] >> 1, "shared hit visible to challenger");
      assert.equal((await ownA(ownerA.address)).barsA, e.barsA, "challenger reads own bars");
      assert.equal((await ownB(ownerB.address)).barsB, e.barsB, "defender reads own bars");
      await assert.rejects(ownB(ownerA.address), "challenger must not read defender bars");
      await assert.rejects(ownA(ownerB.address), "defender must not read challenger bars and extra");
    });
  }

  it("plan B (seal + battleSealed) gives the same result as plan A for example 1", async function () {
    const [ownerA, ownerB] = await ethers.getSigners();
    const h = await deployHarness(conn);
    const ex = EXAMPLES[0];
    await makeCreature(conn, h, ownerA, 1, ex.A.element, ex.A.affinity, "none");
    await makeCreature(conn, h, ownerB, 2, ex.B.element, ex.B.affinity, "none");
    await sealCreature(conn, h, ownerB, 2, ex.B);
    await sealCreature(conn, h, ownerA, 1, ex.A);
    const dice = [...ex.dice.hit, ...ex.dice.crit, ...ex.dice.coin];
    const enc = await encrypt8(conn, h.address, ownerA.address, dice);
    await (await h.harness.connect(ownerA).battleSealedWithDice(1, 2, enc.handles, enc.proof, ex.arena)).wait();
    const on = await readBattle(conn, h.harness, 0);
    assertMatches(on, referenceBattle(ex.A, ex.B, ex.arena, ex.dice), ex.dice, "plan B example 1");
  });
});
