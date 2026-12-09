// Small API additions for the frontend: a wallet's creature ids, the defender's per-battle validity handle (player
// defenders included: it survives the defender's next sealing), readable rule constants, seed kinds and the stock.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { deployGame, INVALID, MODE, rejectsWith, SEED_KIND, VALID } from "./helpers/game.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { SEED_DEFENSES, INACTIVITY_TIMEOUT_SECONDS, AUTO_EVOLVED_AT, LIFESPAN, SEED_KINDS } from "../../packages/rules/src/index.js";
// stockCount, SEED_MINTED: M3

const conn = await connectBattleChain(network);
const { ethers } = conn;

describe("ImagoGame: API additions (creature list, defender validity, constants)", function () {
  this.timeout(600_000);

  it("constants equal @imago/rules; bad seed kind reverts; stock listed apart from the pool", async function () {
    const [, seedOwner] = await ethers.getSigners();
    const g = await deployGame(conn);
    assert.equal(Number(await g.game.SEED_DEFENSES()), SEED_DEFENSES);
    assert.equal(Number(await g.game.INACTIVITY_TIMEOUT()), INACTIVITY_TIMEOUT_SECONDS);
    assert.equal(Number(await g.game.AUTO_EVOLVED_AT()), AUTO_EVOLVED_AT);
    assert.equal(Number(await g.game.LIFESPAN()), LIFESPAN);
    assert.deepEqual(
      await Promise.all(["SEED_POOL", "SEED_STOCK", "SEED_TUTORIAL_1", "SEED_TUTORIAL_2", "SEED_MINTED"].map(async (k) => Number(await g.game[k]()))),
      [SEED_KINDS.pool, SEED_KINDS.stock, SEED_KINDS.tutorial1, SEED_KINDS.tutorial2, SEED_KINDS.minted],
    );
    assert.equal(Number(await g.game.stockCount()), 0);
    const e = await g.enc(seedOwner, [...VALID, 0]);
    await rejectsWith(g.game.connect(seedOwner).hatchSeedKind(2, e.handles, e.proof), g.game, "BadSeedKind");
    const s = await g.hatchSeed(seedOwner, VALID, 0, SEED_KIND.stock);
    assert.deepEqual((await g.game.getStock()).map(Number), [s]);
    assert.equal(Number(await g.game.stockCount()), 1, "stockCount == getStock().length");
    await rejectsWith(g.game.connect(seedOwner).hatchSeedKind(SEED_KIND.minted, e.handles, e.proof), g.game, "BadSeedKind");
    assert.deepEqual(await g.pools(), { unevolved: [], evolved: [] });
    const counts = await g.game.poolCounts();
    assert.equal(Number(counts.seeds), 0, "stock seeds are not pool seeds");
  });

  it("creaturesOf: a wallet's ids in hatch order (seeds included; tutorial seeds belong to the game)", async function () {
    const [alice, seedOwner] = await ethers.getSigners();
    const g = await deployGame(conn);
    const s1 = await g.hatchSeed(seedOwner, VALID, 0);
    const s2 = await g.hatchSeed(seedOwner, VALID, 1, SEED_KIND.stock);
    const f = (await g.hatch(alice, MODE.firstGame)).id;
    const a2 = (await g.hatch(alice)).id;
    assert.deepEqual((await g.game.creaturesOf(alice.address)).map(Number), [f, a2]);
    assert.deepEqual((await g.game.creaturesOf(seedOwner.address)).map(Number), [s1, s2]);
    assert.deepEqual((await g.game.creaturesOf(g.address)).map(Number), [f + 1, f + 2]);
    assert.deepEqual((await g.game.creaturesOf(ethers.ZeroAddress)).map(Number), []);
  });

  it("defenderValid: the defender's validity handle of THAT battle, public, for player defenders too (here an invalid one)", async function () {
    const [alice, bob, seedOwner] = await ethers.getSigners();
    const g = await deployGame(conn);
    await g.hatchSeed(seedOwner, VALID, 0);
    const { id: B } = await g.hatch(bob);
    await g.battle(bob, B, INVALID, 0); // bob's sealed record is invalid (he is popped once this battle settles)
    const bobRecord = (await g.game.getCreatureHandles(B)).record.valid;
    // alice hatches until B is her opponent (pool: seed + B)
    let A = 0;
    for (let i = 0; i < 12 && !A; i++) {
      const { id } = await g.hatch(alice);
      if ((await g.creature(id)).opponent === B) A = id;
    }
    assert.ok(A, "B pre-selected for alice");
    const { battleId } = await g.battle(alice, A, VALID, 0);
    const b = await g.battleHandles(battleId);
    assert.equal(b.defenderValid, bobRecord, "the defender's record of this battle (BattleHandles event)");
    assert.equal(await g.isPublic(b.defenderValid), true);
    assert.equal(await g.publicDecryptBool(b.defenderValid), false, "B was invalid: the page can show 'popped'");
    assert.equal(await g.publicDecryptBool(b.winner), true, "a valid challenger beats an invalid defender");
  });
});
