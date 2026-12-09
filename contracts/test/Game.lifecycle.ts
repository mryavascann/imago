// Pool, matchmaking, seeds, waiting for rivals, rematch and timeout retirement.
// Every opponent selection seen here is recomputed with `pickPoolOpponent` (@imago/rules) from the pool arrays and
// the random word in the OpponentSelected event.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { DAY, deployGame, END, increaseTime, parseEvents, rejectsWith, STATUS, VALID, type GameDriver } from "./helpers/game.js";
import { scriptedBattle, type Seed } from "./helpers/scripted.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { pickPoolOpponent } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

const seen = { same: 0, other: 0, none: 0, skippedOwn: 0 };

/** Recomputes every OpponentSelected of a receipt from the current pools (selection is the last step of a tx). */
async function checkSelections(g: GameDriver, receipt: any) {
  for (const ev of parseEvents(g.game, receipt, "OpponentSelected")) {
    const id = Number(ev.args.id);
    const me = await g.creature(id);
    const p = await g.pools();
    const withOwner = async (ids: number[]) => Promise.all(ids.map(async (x) => ({ id: x, owner: (await g.creature(x)).owner })));
    const pools = { unevolved: await withOwner(p.unevolved), evolved: await withOwner(p.evolved) };
    const r = pickPoolOpponent({ me: { owner: me.owner, evolved: me.evolvedAt !== 0 }, pools, random: BigInt(ev.args.random) });
    assert.equal(Number(ev.args.opponent), r.chosen ? r.chosen.id : 0, `creature ${id}: opponent as pickPoolOpponent`);
    assert.equal(Number(ev.args.arena), r.chosen ? r.arena : 0, `creature ${id}: arena`);
    const want = r.candidates.map((c: any) => c.id);
    assert.deepEqual(me.candidates, [...want, 0, 0, 0].slice(0, 3), `creature ${id}: primary + backups as pickPoolOpponent`);
    seen[r.pool as "same" | "other" | "none"]++;
    if (r.chosen) {
      const list = r.pool === "same" ? (me.evolvedAt ? pools.evolved : pools.unevolved) : me.evolvedAt ? pools.unevolved : pools.evolved;
      if (Number(BigInt(ev.args.random) % BigInt(list.length)) !== r.index) seen.skippedOwn++;
    }
  }
  return receipt;
}

describe("ImagoGame: pool, matchmaking, seeds, waiting, rematch, timeout", function () {
  this.timeout(900_000);
  let lib: string;
  let alice: any, bob: any, carol: any, seedOwner: any, stranger: any;

  before(async function () {
    [alice, bob, carol, seedOwner, stranger] = await ethers.getSigners();
    lib = await (await ethers.deployContract("BattleLib")).getAddress();
  });

  it("empty pool: hatching starts no career (NoRivals); own seeds are not rivals", async function () {
    const g = await deployGame(conn, { lib });
    await rejectsWith(g.game.connect(alice).hatch(1), g.game, "NoRivals");
    await g.hatchSeed(alice, VALID, 0);
    await rejectsWith(g.game.connect(alice).hatch(1), g.game, "NoRivals");
    assert.equal(Number(await g.game.creatureCount()), 1);
    const { id, receipt } = await g.hatch(bob);
    await checkSelections(g, receipt);
    assert.equal((await g.creature(id)).opponent, 1);
    const counts = await g.game.poolCounts();
    assert.deepEqual([counts.unevolved, counts.evolved, counts.seeds, counts.players].map(Number), [1, 0, 1, 0]);
  });

  it("seed lifecycle: flagged, counted apart, never challenges, no score, retires after 4 defences, no timeout", async function () {
    const g = await deployGame(conn, { lib });
    const e = await g.enc(seedOwner, [4, 4, 4, 4, 1]);
    const receipt = await g.tx(g.game.connect(seedOwner).hatchSeed(e.handles, e.proof));
    const hatched = parseEvents(g.game, receipt, "Hatched")[0];
    assert.equal(hatched.args.seed, true);
    const S = Number(hatched.args.id);
    const sealed = parseEvents(g.game, receipt, "SeedSealed")[0];
    assert.deepEqual([...sealed.args.setup], [...(await g.game.getCreatureHandles(S)).seedSetup]);
    assert.equal(Number(await g.game.seedCount()), 1);
    for (let k = 1; k <= 4; k++) {
      // all challengers are alice's: her own creatures are never her rivals, so S is always the opponent
      const { id } = await g.hatch(alice);
      assert.equal((await g.creature(id)).opponent, S);
      await g.battle(alice, id, VALID, 0);
      const s = await g.creature(S);
      assert.equal(s.defenses, k);
      assert.equal(s.status, k < 4 ? STATUS.active : STATUS.retired);
    }
    const s = await g.creature(S);
    assert.deepEqual([s.endReason, s.inPool, s.scoreX2, s.hearts, s.battlesPlayed], [END.seedDone, false, 0, 0, 0]);
    const counts = await g.game.poolCounts();
    assert.equal(Number(counts.seeds), 0);
    assert.equal(Number(counts.players), 4, "the four challengers defend now");
    await increaseTime(conn, 8 * DAY);
    const S2 = await g.hatchSeed(seedOwner, VALID, 0);
    await increaseTime(conn, 8 * DAY);
    await rejectsWith(g.game.connect(stranger).retire(S2), g.game, "NotRetirable");
    assert.equal(Number(await g.game.seedCount()), 2);
  });

  it("waiting for rivals mid-career, rematch, and a retired pre-selected opponent", async function () {
    const g = await deployGame(conn, { testable: true, lib });
    await g.queueNature(seedOwner, 1, 1);
    const S = await g.hatchSeed(seedOwner, VALID, 0);
    const known = new Map<number, Seed>([[S, { element: 1, affinity: 1, setup: VALID, focus: 0 }]]);
    const { id: A, receipt } = await g.hatch(alice);
    await checkSelections(g, receipt);
    const nA = await g.natureOf(A);
    for (let k = 0; k < 4; k++) await checkSelections(g, (await scriptedBattle(g, known, alice, A, { ...nA, evo: "none" }, true)).receipt);
    assert.equal((await g.creature(S)).status, STATUS.retired, "the only rival retired");
    const a = await g.creature(A);
    assert.equal(a.opponent, 0, "waiting for rivals");
    await rejectsWith(g.battle(alice, A, VALID, 0), g.game, "NoOpponent");
    await rejectsWith(g.game.connect(alice).rematch(A), g.game, "NoRivals");
    await rejectsWith(g.game.connect(bob).rematch(A), g.game, "NotOwner");
    const S2 = await g.hatchSeed(seedOwner, VALID, 2);
    await checkSelections(g, await g.tx(g.game.connect(alice).rematch(A)));
    assert.equal((await g.creature(A)).opponent, S2);
    await rejectsWith(g.game.connect(alice).rematch(A), g.game, "OpponentStillAvailable");
    await g.battle(alice, A, VALID, 0);
  });

  it("timeout: anyone retires a creature inactive for 7 days; it leaves the pool and its nature and setups open", async function () {
    const g = await deployGame(conn, { lib });
    await g.hatchSeed(seedOwner, VALID, 0);
    const { id: A } = await g.hatch(alice);
    const { battleId } = await g.battle(alice, A, [6, 2, 4, 4], 1);
    assert.equal((await g.creature(A)).inPool, true);
    await rejectsWith(g.game.connect(stranger).retire(A), g.game, "NotRetirable");
    await increaseTime(conn, 7 * DAY - 120);
    await rejectsWith(g.game.connect(stranger).retire(A), g.game, "NotRetirable");
    await increaseTime(conn, 120);
    const receipt = await g.tx(g.game.connect(stranger).retire(A));
    assert.equal(Number(parseEvents(g.game, receipt, "Retired")[0].args.reason), END.timeout);
    const a = await g.creature(A);
    assert.deepEqual([a.status, a.endReason, a.inPool, a.opponent], [STATUS.retired, END.timeout, false, 0]);
    const h = await g.game.getCreatureHandles(A);
    assert.equal(await g.publicDecrypt8(h.nature.element), (await g.natureOf(A)).element);
    const b = await g.game.getBattle(battleId);
    assert.deepEqual(await Promise.all([...b.setup].map((x: string) => g.publicDecrypt8(x))), [6, 2, 4, 4, 1]);
    await rejectsWith(g.battle(alice, A, VALID, 0), g.game, "CareerOver");
    await rejectsWith(g.game.connect(stranger).retire(A), g.game, "NotRetirable");
    // the unsettled battle can still be settled by anyone; the career stays retired
    await g.settle(battleId, stranger);
    assert.equal((await g.creature(A)).status, STATUS.retired);
  });

  it("matchmaking: same state first (>= 5 eligible), else the other state; own creatures skipped; all selections == pickPoolOpponent", async function () {
    const g = await deployGame(conn, { testable: true, lib });
    const known = new Map<number, Seed>();
    const seed = async (n: { element: number; affinity: number }, focus: number) => {
      await g.queueNature(seedOwner, n.element, n.affinity);
      const id = await g.hatchSeed(seedOwner, VALID, focus);
      known.set(id, { ...n, setup: VALID, focus });
    };
    await seed({ element: 0, affinity: 1 }, 0);
    await seed({ element: 1, affinity: 2 }, 1);
    await seed({ element: 2, affinity: 3 }, 2);
    // carol evolves (Radiant) and moves to the evolved pool
    await g.queueNature(carol, 3, 0);
    const { id: C, receipt } = await g.hatch(carol);
    await checkSelections(g, receipt);
    const nC = { element: 3, affinity: 0 };
    await checkSelections(g, (await scriptedBattle(g, known, carol, C, { ...nC, evo: "none" }, true)).receipt);
    await checkSelections(g, (await scriptedBattle(g, known, carol, C, { ...nC, evo: "none" }, true)).receipt);
    const evo = { evolve: true, guessElement: 3, guessAffinity: 0 };
    await checkSelections(g, (await scriptedBattle(g, known, carol, C, { ...nC, evo: "radiant" }, true, evo)).receipt);
    assert.deepEqual((await g.pools()).evolved, [C]);
    // bob: fewer than 5 eligible unevolved -> his creatures are matched with the evolved pool (carol)
    const bobs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const { id, receipt: r } = await g.hatch(bob);
      await checkSelections(g, r);
      assert.equal((await g.creature(id)).opponent, C, "other state");
      bobs.push(id);
    }
    // more seeds: now >= 5 eligible unevolved for alice; bob's own creatures in the pool are skipped for bob
    for (let i = 0; i < 4; i++) await seed({ element: i, affinity: (i + 2) % 4 }, i);
    for (const id of bobs) await checkSelections(g, (await g.battle(bob, id, VALID, 0)).receipt);
    for (let i = 0; i < 6; i++) {
      const who = i % 2 ? bob : alice;
      const { id, receipt: r } = await g.hatch(who);
      await checkSelections(g, r);
      const opp = await g.creature((await g.creature(id)).opponent);
      assert.notEqual(opp.owner, who.address, "never an own creature");
      await checkSelections(g, (await g.battle(who, id, VALID, i % 4)).receipt);
    }
    console.log(`      selections: same ${seen.same}, other ${seen.other}, none ${seen.none}, start index on an own creature ${seen.skippedOwn}`);
    assert.ok(seen.same > 0 && seen.other > 0 && seen.none > 0, "every branch observed");
  });
});
