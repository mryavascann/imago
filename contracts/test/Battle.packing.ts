// On-chain packing round trip: the game's packers (BattleLib.packSetup, packDice, unpackSetup) on random encrypted
// values, including the wrapped bytes of invalid setups, equal the @imago/rules packers and decoders bit for bit.
// (The view handles are checked bit for bit against the engine in Battle.view.ts; the evolution code and the minted
// setup table in Game.acl.ts and Game.minted.ts.)
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain, deployHarness, encrypt8 } from "./helpers/battle.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { packSetup, unpackSetup, packDice, unpackDice } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

describe("Battle: packed setup and dice round-trip (random values)", function () {
  this.timeout(600_000);

  it("packSetup / packDice / unpackSetup == @imago/rules for 24 random cases", async function () {
    const [owner] = await ethers.getSigners();
    const h = await deployHarness(conn);
    let seed = 20261212;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const db = conn.fhevm.cleartextDb;
    for (let t = 0; t < 24; t++) {
      const setup = t % 4 === 0 ? [255, 200, rnd(256), 0, rnd(256)] : [rnd(9), rnd(9), rnd(9), rnd(9), rnd(4)];
      const dice = { hits: Array.from({ length: 6 }, () => rnd(4)), crits: Array.from({ length: 3 }, () => rnd(16)), coins: [rnd(2), rnd(2)] };
      const enc = await encrypt8(conn, h.address, owner.address, [...setup, ...dice.hits, ...dice.crits, ...dice.coins]);
      await (await h.harness.connect(owner).packInputs(enc.handles, enc.proof)).wait();
      const ps = BigInt(await db.readUint64({ euint64: await h.harness.packedSetup() }));
      const pd = Number(await db.readUint32({ euint32: await h.harness.packedDice() }));
      assert.equal(ps, packSetup(setup), `case ${t}: packed setup`);
      assert.deepEqual(unpackSetup(ps), setup);
      assert.equal(pd, packDice(dice), `case ${t}: packed dice`);
      assert.deepEqual(unpackDice(pd), dice);
      const back = await Promise.all([...(await h.harness.unpacked())].map(async (x: string) => Number(await db.readUint8({ euint8: x }))));
      assert.deepEqual(back, setup, `case ${t}: unpackSetup on-chain`);
    }
  });
});
