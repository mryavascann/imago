// Settlement with KMS proofs (replay safety) and the cheater penalty ("the creature pops").
//
// Settlement proves ONE public decryption over [winner, challenger validity] (+ the evolution handles on the
// battle that carried the evolution). A result is written once; a proof only fits the battle whose handles it
// signs. An invalid sealed setup (only possible by calling the contract directly) pops the creature.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { deployGame, END, INVALID, NO_EVOLVE, parseEvents, rejectsWith, STATUS, VALID } from "./helpers/game.js";
import { scriptedBattle, type Seed } from "./helpers/scripted.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const coder = ethers.AbiCoder.defaultAbiCoder();

describe("ImagoGame: settlement, replay and popping", function () {
  this.timeout(600_000);
  let lib: string;
  let alice: any;
  let bob: any;
  let seedOwner: any;
  let stranger: any;

  before(async function () {
    [alice, bob, seedOwner, stranger] = await ethers.getSigners();
    lib = await (await ethers.deployContract("BattleLib")).getAddress();
  });

  it("a battle cannot start while the previous one is unsettled; empty, forged and foreign proofs fail", async function () {
    const g = await deployGame(conn, { lib });
    await g.hatchSeed(seedOwner, VALID, 0);
    await g.hatchSeed(seedOwner, VALID, 1);
    const a = (await g.hatch(alice)).id;
    const b = (await g.hatch(bob)).id;
    const { battleId: a1 } = await g.battle(alice, a, VALID, 0);
    const { battleId: b1 } = await g.battle(bob, b, VALID, 0);
    const count = Number(await g.game.battleCount());

    // no settlement attached
    await assert.rejects(g.battle(alice, a, VALID, 0, NO_EVOLVE, { cleartexts: "0x", proof: "0x" }));
    // proof of another battle (bob's) for alice's battle
    const sb = await g.settlement(b1);
    await assert.rejects(g.battle(alice, a, VALID, 0, NO_EVOLVE, sb));
    await assert.rejects(g.game.connect(stranger).settle(a1, sb.cleartexts, sb.proof)); // KMS signature check
    // forged cleartexts with a genuine proof: flipped winner, and validity claimed false
    const sa = await g.settlement(a1);
    const [won, valid] = sa.values as [boolean, boolean];
    assert.equal(valid, true, "an honest setup is valid");
    const flipped = coder.encode(["bool", "bool"], [!won, valid]);
    await assert.rejects(g.game.connect(stranger).settle(a1, flipped, sa.proof)); // KMS signature check
    const framed = coder.encode(["bool", "bool"], [won, false]);
    await assert.rejects(g.game.connect(stranger).settle(a1, framed, sa.proof)); // KMS signature check
    // tampered proof
    const tampered = sa.proof.slice(0, -2) + (sa.proof.endsWith("00") ? "01" : "00");
    await assert.rejects(g.game.connect(stranger).settle(a1, sa.cleartexts, tampered));
    assert.equal(Number(await g.game.battleCount()), count, "nothing was fought");
    assert.equal(Number(await g.game.pendingBattle(a)), a1);
    await rejectsWith(g.game.connect(stranger).settle(999, sa.cleartexts, sa.proof), g.game, "UnknownBattle");

    // anyone settles with the genuine proof, exactly once
    const receipt = await g.tx(g.game.connect(stranger).settle(a1, sa.cleartexts, sa.proof));
    const ev = parseEvents(g.game, receipt, "BattleSettled")[0];
    assert.equal(ev.args.challengerWins, won);
    assert.equal(ev.args.challengerWins, await g.publicDecryptBool((await g.game.getBattle(a1)).winner));
    assert.equal(Number(await g.game.pendingBattle(a)), 0);
    await rejectsWith(g.game.connect(stranger).settle(a1, sa.cleartexts, sa.proof), g.game, "AlreadySettled");
    const view = await g.creature(a);
    assert.equal(view.wins, won ? 1 : 0);
    assert.equal(view.popped, false, "a valid creature is never popped");
    // with nothing pending, the next battle takes empty settlement bytes
    await g.battle(alice, a, VALID, 0, NO_EVOLVE, { cleartexts: "0x", proof: "0x" });
    // and the settlement attached to a battle is the same one-time write: bob's battle settles inside his next battle
    await g.battle(bob, b, VALID, 0);
    assert.equal((await g.game.getBattle(b1)).settled, true);
    await rejectsWith(g.game.connect(stranger).settle(b1, sb.cleartexts, sb.proof), g.game, "AlreadySettled");
  });

  it("every sealed record's validity bit is public; an invalid challenger loses and is popped at settlement", async function () {
    const g = await deployGame(conn, { lib });
    const seed = await g.hatchSeed(seedOwner, VALID, 0);
    const cheater = (await g.hatch(alice)).id;
    const { battleId } = await g.battle(alice, cheater, INVALID, 0);
    const h = await g.game.getCreatureHandles(cheater);
    assert.equal(await g.isPublic(h.record.valid), true, "validity bit public at sealing");
    assert.equal(await g.publicDecryptBool(h.record.valid), false);
    assert.equal(await g.isPublic((await g.game.getCreatureHandles(seed)).record.valid), true, "seeds too");
    assert.equal((await g.creature(cheater)).inPool, true, "it defends until popped");

    // the cheater cannot continue: the settlement inside its own next battle pops it, so that battle reverts
    await rejectsWith(g.battle(alice, cheater, VALID, 0), g.game, "CareerOver");
    // anyone can pop it with the public proof
    const s = await g.settlement(battleId);
    assert.deepEqual(s.values, [false, false], "challenger lost, setup invalid");
    const receipt = await g.tx(g.game.connect(stranger).settle(battleId, s.cleartexts, s.proof));
    const popped = parseEvents(g.game, receipt, "Popped")[0];
    assert.deepEqual([Number(popped.args.id), Number(popped.args.battleId)], [cheater, battleId]);
    const v = await g.creature(cheater);
    assert.deepEqual(
      [v.popped, v.status, v.endReason, v.cardX2, v.scoreX2, v.inPool, v.opponent],
      [true, STATUS.retired, END.popped, 0, 0, false, 0],
    );
    assert.equal(parseEvents(g.game, receipt, "Retired")[0].args.scoreX2, 0n);
    await rejectsWith(g.battle(alice, cheater, VALID, 0), g.game, "CareerOver");
    await rejectsWith(g.game.connect(alice).rematch(cheater), g.game, "CareerOver");
  });

  it("an invalid seed is beaten automatically and popped by a stranger; a valid seed cannot be popped", async function () {
    const g = await deployGame(conn, { lib });
    const bad = await g.hatchSeed(seedOwner, INVALID, 0);
    const good = await g.hatchSeed(seedOwner, VALID, 1);
    let counts = await g.game.poolCounts();
    assert.equal(Number(counts.seeds), 2);

    const proofOf = async (id: number) => {
      const valid = (await g.game.getCreatureHandles(id)).record.valid;
      const res = await conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [valid] });
      return { cleartexts: res.checkSignaturesArgs.abiEncodedCleartexts as string, proof: res.checkSignaturesArgs.decryptionProof as string };
    };
    // a valid challenger always beats the invalid seed
    for (let i = 0; i < 6; i++) {
      const { id } = await g.hatch(alice);
      if ((await g.creature(id)).opponent !== bad) continue;
      const { battleId } = await g.battle(alice, id, VALID, 0);
      assert.equal(await g.publicDecryptBool((await g.game.getBattle(battleId)).winner), true);
      break;
    }

    const pg = await proofOf(good);
    await rejectsWith(g.game.connect(stranger).popSeed(good, pg.cleartexts, pg.proof), g.game, "SetupValid");
    await assert.rejects(g.game.connect(stranger).popSeed(good, coder.encode(["bool"], [false]), pg.proof)); // KMS signature check
    const pb = await proofOf(bad);
    await assert.rejects(g.game.connect(stranger).popSeed(bad, pg.cleartexts, pg.proof)); // KMS signature check
    const receipt = await g.tx(g.game.connect(stranger).popSeed(bad, pb.cleartexts, pb.proof));
    assert.equal(Number(parseEvents(g.game, receipt, "Popped")[0].args.battleId), 0);
    const v = await g.creature(bad);
    assert.deepEqual([v.popped, v.status, v.endReason, v.inPool], [true, STATUS.retired, END.popped, false]);
    counts = await g.game.poolCounts();
    assert.equal(Number(counts.seeds), 1);
    assert.equal((await g.pools()).unevolved.includes(bad), false);
    await rejectsWith(g.game.connect(stranger).popSeed(bad, pb.cleartexts, pb.proof), g.game, "AlreadyPopped");
    const player = (await g.hatch(bob)).id;
    await rejectsWith(g.game.connect(stranger).popSeed(player, pb.cleartexts, pb.proof), g.game, "NotASeed");
  });

  // M2 (backup opponents): the popped primary is replaced by the stored backup without `rematch` (was: NoOpponent
  // + rematch; the all-candidates-gone case is in Game.backups.ts).
  it("a popped creature pre-selected as someone's opponent: the battle fights the backup, no rematch needed", async function () {
    // one seed only, so that the cheater is one of two pool members
    const single = await deployGame(conn, { testable: true, lib });
    await single.queueNature(seedOwner, 1, 2);
    const seed = await single.hatchSeed(seedOwner, VALID, 0);
    const known = new Map<number, Seed>([[seed, { element: 1, affinity: 2, setup: VALID, focus: 0 }]]);
    const cheater = (await single.hatch(alice)).id;
    const { battleId } = await single.battle(alice, cheater, INVALID, 0);
    // bob hatches until one of his creatures has the cheater pre-selected (pool: seed + cheater)
    let victim = 0;
    for (let i = 0; i < 12 && !victim; i++) {
      const { id } = await single.hatch(bob);
      if ((await single.creature(id)).opponent === cheater) victim = id;
    }
    assert.ok(victim, "the cheater was pre-selected for one of bob's creatures");
    assert.deepEqual((await single.creature(victim)).candidates, [cheater, seed, 0], "primary + the only other pool member");
    await single.settle(battleId, stranger); // pops the cheater
    const v = await single.creature(victim);
    assert.equal(v.opponent, seed, "the view shows the backup the battle will fight");
    await rejectsWith(single.game.connect(bob).rematch(victim), single.game, "OpponentStillAvailable");
    const r = await scriptedBattle(single, known, bob, victim, { ...(await single.natureOf(victim)), evo: "none" }, true);
    assert.equal(Number((await single.game.getBattle(r.battleId)).defender), seed, "fought the backup");
  });
});
