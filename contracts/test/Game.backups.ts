// Backup opponents: a selection stores one primary and two backups (distinct, eligible, contract walk order ==
// `pickPoolOpponent().candidates`); the battle fights the first candidate still active and the view shows that same
// one; only when all three are gone does the battle stop (NoOpponent) and `rematch` re-select. A retired (revealed)
// creature is never fought.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { deployGame, END, parseEvents, rejectsWith, STATUS, VALID } from "./helpers/game.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { pickPoolOpponent, currentOpponent } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

describe("ImagoGame: backup opponents", function () {
  this.timeout(900_000);

  it("primary retired -> backup 1, then backup 2, without rematch; all three gone -> NoOpponent, rematch re-selects", async function () {
    const [alice, bob, seedOwner, stranger] = await ethers.getSigners();
    const g = await deployGame(conn);
    const seeds: number[] = [];
    for (let i = 0; i < 3; i++) seeds.push(await g.hatchSeed(seedOwner, VALID, i));
    const { id: A, receipt } = await g.hatch(alice);

    // the stored candidates are pickPoolOpponent's, from the pools and the public random word of the event
    const ev = parseEvents(g.game, receipt, "OpponentSelected")[0];
    const owners = async (ids: number[]) => Promise.all(ids.map(async (x) => ({ id: x, owner: (await g.creature(x)).owner })));
    const p = await g.pools();
    const r = pickPoolOpponent({ me: { owner: alice.address, evolved: false }, pools: { unevolved: await owners(p.unevolved), evolved: [] }, random: BigInt(ev.args.random) });
    const a0 = await g.creature(A);
    assert.deepEqual(a0.candidates, r.candidates.map((c: any) => c.id), "primary + two backups as pickPoolOpponent");
    assert.equal(new Set(a0.candidates).size, 3, "distinct");
    assert.equal(a0.opponent, a0.candidates[0]);

    // bob's creatures fight until a given seed has made its 4th defence (it retires, SeedDone)
    const retireSeed = async (target: number) => {
      for (let i = 0; i < 20 && (await g.creature(target)).status === STATUS.active; i++) {
        const { id } = await g.hatch(bob);
        const c = await g.creature(id);
        const opp = c.opponent;
        assert.equal((await g.creature(opp)).status, STATUS.active, "only active creatures are fought");
        await g.battle(bob, id, VALID, 0);
      }
      assert.equal((await g.creature(target)).endReason, END.seedDone);
    };

    const [c0, c1, c2] = a0.candidates;
    await retireSeed(c0);
    let a = await g.creature(A);
    const isActive = async (id: number) => (await g.creature(id)).status === STATUS.active;
    const act = new Map<number, boolean>();
    for (const x of a.candidates) act.set(x, await isActive(x));
    assert.equal(a.opponent, currentOpponent(a.candidates, (x: number) => act.get(x)), "view == currentOpponent()");
    assert.equal(a.opponent === c1 || a.opponent === c2, true, "a backup is now shown");
    await rejectsWith(g.game.connect(alice).rematch(A), g.game, "OpponentStillAvailable");

    // retire the shown backup too, then fight the last one without rematch
    const firstBackup = a.opponent;
    await retireSeed(firstBackup);
    a = await g.creature(A);
    const last = firstBackup === c1 ? c2 : c1;
    assert.equal(a.opponent, last, "the remaining backup is shown");
    const { battleId } = await g.battle(alice, A, VALID, 0);
    assert.equal(Number((await g.game.getBattle(battleId)).defender), last, "fought the remaining backup");

    // next selection of A: its candidates come from the pool (seeds left + bob's creatures); retire them all
    a = await g.creature(A);
    for (const x of a.candidates.filter((y: number) => y !== 0)) {
      const v = await g.creature(x);
      if (v.status !== STATUS.active) continue;
      if (v.seed) await retireSeed(x);
      else {
        await conn.ethers.provider.send("evm_increaseTime", [7 * 24 * 3600]);
        await conn.ethers.provider.send("evm_mine", []);
        await g.tx(g.game.connect(stranger).retire(x));
      }
    }
    a = await g.creature(A);
    assert.equal(a.opponent, 0, "all three candidates gone");
    await rejectsWith(g.battle(alice, A, VALID, 0), g.game, "NoOpponent");
    const rm = await g.tx(g.game.connect(alice).rematch(A));
    assert.equal(parseEvents(g.game, rm, "OpponentSelected").length, 1);
    a = await g.creature(A);
    assert.notEqual(a.opponent, 0);
    for (const x of a.candidates.filter((y: number) => y !== 0)) assert.equal((await g.creature(x)).status, STATUS.active, "fresh candidates are active");
  });

  it("a retired (revealed) creature is never fought, even when it is the stored primary", async function () {
    const [alice, bob, seedOwner, stranger] = await ethers.getSigners();
    const g = await deployGame(conn);
    const S = await g.hatchSeed(seedOwner, VALID, 0);
    const { id: B } = await g.hatch(bob);
    await g.battle(bob, B, VALID, 1); // B joins the pool
    // alice hatches until one of her creatures has B as its primary (her creatures are not in the pool)
    let A = 0;
    for (let i = 0; i < 12 && !A; i++) {
      const { id } = await g.hatch(alice);
      if ((await g.creature(id)).candidates[0] === B) A = id;
    }
    assert.ok(A, "B pre-selected as a primary");
    assert.deepEqual((await g.creature(A)).candidates, [B, S, 0]);
    await conn.ethers.provider.send("evm_increaseTime", [7 * 24 * 3600]);
    await conn.ethers.provider.send("evm_mine", []);
    await g.tx(g.game.connect(stranger).retire(B)); // B revealed
    assert.equal((await g.creature(A)).opponent, S);
    const { battleId } = await g.battle(alice, A, VALID, 0);
    assert.equal(Number((await g.game.getBattle(battleId)).defender), S, "never the retired B");
  });
});
