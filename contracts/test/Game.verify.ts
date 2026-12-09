// "6/6 verified": a full career on the PRODUCTION contract (on-chain random natures and dice), both sides retired,
// then everything is opened by public decryption and every battle is recomputed with the @imago/rules engine:
// winner (on-chain settled result and the public winner bit) and both owners' private views must match.
//
// Cast: a seed S (seed owner), bob's creature B, alice's creature A. B fights S four times (S retires after its 4th
// defence), so the pool holds only B when A hatches: A's six battles are all against B. B is retired by timeout.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { DAY, deployGame, END, EVO, increaseTime, MODE, SEED_KIND, STATUS, type GameDriver } from "./helpers/game.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { battle as engineBattle, publishedBattleInput, VALID_SETUPS } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

const CLASS_NAME = ["none", "radiant", "plain", "scarred"];

async function setupOf(g: GameDriver, defenderId: number, setupBattle: number): Promise<number[]> {
  const handle: string =
    setupBattle === 0 ? (await g.game.getCreatureHandles(defenderId)).seedSetup : (await g.game.getBattle(setupBattle)).setup;
  return g.publicSetup(handle);
}

/**
 * The setup + focus with the best engine win rate (over sampled dice) against a known opponent. The battle itself
 * uses the contract's on-chain random dice; this only keeps an unevolved creature from fleeing before battle 6
 * (which would end the scripted career early).
 */
function strongSetup(me: { element: number; affinity: number; evolution: string }, opp: { element: number; affinity: number; setup: number[]; focus: number }, arena: number) {
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  const samples = Array.from({ length: 48 }, () => ({ hits: Array.from({ length: 6 }, () => rnd(4)), crits: Array.from({ length: 3 }, () => rnd(16)), coins: [0, 0] }));
  let best = { setup: VALID_SETUPS[0] as number[], focus: 0, wins: -1 };
  for (let i = 0; i < VALID_SETUPS.length; i += 3) {
    const setup = VALID_SETUPS[i] as number[];
    for (let focus = 0; focus < 4; focus++) {
      let wins = 0;
      for (const dice of samples) {
        const r = engineBattle({ challenger: { setup, focus, ...me }, defender: { ...opp, evolution: "none" }, arena, dice });
        if (r.challengerWins) wins++;
      }
      if (wins > best.wins) best = { setup, focus, wins };
    }
  }
  return best;
}

async function publicNature(g: GameDriver, id: number) {
  const h = await g.game.getCreatureHandles(id);
  return { element: await g.publicDecrypt8(h.nature.element), affinity: await g.publicDecrypt8(h.nature.affinity) };
}

describe("ImagoGame: 6/6 verified (production contract, full reveal, engine recomputation)", function () {
  this.timeout(900_000);

  it("plays, retires both sides, opens nature + setups + dice and recomputes every battle", async function () {
    const [alice, bob, seedOwner, stranger] = await ethers.getSigners();
    const g = await deployGame(conn);
    const owners = new Map<string, any>([[alice.address, alice], [bob.address, bob], [seedOwner.address, seedOwner]]);
    const pick = (i: number) => VALID_SETUPS[(i * 97 + 13) % VALID_SETUPS.length] as number[];

    const S = await g.hatchSeed(seedOwner, [5, 3, 4, 4], 2);
    const B = (await g.hatch(bob)).id;
    for (let k = 0; k < 4; k++) await g.battle(bob, B, pick(k), k % 4);
    assert.equal((await g.creature(S)).endReason, END.seedDone, "the seed retired after 4 defences");
    assert.equal((await g.creature(B)).opponent, 0, "B waits for rivals");

    const A = (await g.hatch(alice)).id;
    assert.equal((await g.creature(A)).opponent, B);
    const nA = await g.natureOf(A); // cleartext DB, only to choose a Radiant guess and strong setups
    const nB = { ...(await g.natureOf(B)), setup: pick(3), focus: 3 }; // B defends with its 4th battle's setup
    let evolvedAt = 0;
    for (let k = 0; k < 6; k++) {
      const pending = await g.pendingSettlement(A);
      const c = await g.creature(A);
      const wins = c.wins + (pending.proof !== "0x" && (pending as any).values[0] === true ? 1 : 0);
      const evolve = !evolvedAt && wins >= 2 && k + 1 <= 5;
      const req = evolve ? { evolve: true, guessElement: nA.element, guessAffinity: nA.affinity } : undefined;
      if (evolve) evolvedAt = k + 1;
      const s = strongSetup({ ...nA, evolution: evolvedAt ? "radiant" : "none" }, nB, c.arena);
      await g.battle(alice, A, s.setup, s.focus, req, pending);
    }
    await g.settle((await g.creature(A)).lastBattle, stranger);
    const a = await g.creature(A);
    // on-chain random dice: an unevolved creature can also flee in battle 6 (3 unprotected losses); both end the career
    assert.deepEqual([a.status, a.battlesPlayed], [STATUS.retired, 6]);
    assert.ok(a.endReason === END.finished || a.endReason === END.fled, "finished, or fled in battle 6");
    if (evolvedAt) assert.equal(a.evoClass, EVO.radiant);
    console.log(`      A: ${a.wins} wins, evolved at battle ${evolvedAt || "-"}, career score x2 ${a.scoreX2}`);

    await increaseTime(conn, 7 * DAY);
    await g.tx(g.game.connect(stranger).retire(B));
    assert.equal((await g.creature(B)).endReason, END.timeout);
    // B's 4th battle was never settled by its owner: anyone can still settle it after retirement
    const lastB = (await g.creature(B)).lastBattle;
    if (Number(await g.game.pendingBattle(B))) await g.settle(lastB, stranger);

    const total = Number(await g.game.battleCount());
    let verified = 0;
    for (let bid = 1; bid <= total; bid++) {
      await g.tx(g.game.connect(stranger).revealDice(bid));
      const b = await g.game.getBattle(bid);
      const cId = Number(b.challenger);
      const dId = Number(b.defender);
      const cView = await g.creature(cId);
      const dView = await g.creature(dId);
      const classOf = (v: any, evolvedHere: boolean) => (evolvedHere || (v.evolvedAt && v.evolvedAt < Number(b.battleNo)) ? CLASS_NAME[v.evoClass] : "none");
      const cSetup = await g.publicSetup(b.setup);
      const dSetup = await setupOf(g, dId, Number(b.defenderSetup));
      const dice = await g.publicDice(b.dice);
      const cn = await publicNature(g, cId);
      const dn = await publicNature(g, dId);
      const e = engineBattle({
        challenger: { setup: cSetup.slice(0, 4), focus: cSetup[4], ...cn, evolution: classOf(cView, b.evolved) },
        defender: { setup: dSetup.slice(0, 4), focus: dSetup[4], ...dn, evolution: b.defenderEvolved ? CLASS_NAME[dView.evoClass] : "none" },
        arena: Number(b.arena),
        dice: { hits: dice.slice(0, 6), crits: dice.slice(6, 9), coins: dice.slice(9, 11) },
      });
      assert.equal(b.settled, true, `battle ${bid} settled`);
      assert.equal(b.challengerWins, e.challengerWins, `battle ${bid}: settled winner`);
      assert.equal(await g.publicDecryptBool(b.winner), e.challengerWins, `battle ${bid}: public winner bit`);
      const ownerA = owners.get(cView.owner);
      const ownerB = owners.get(dView.owner);
      const view = await g.userView(bid, ownerA.address, ownerB.address);
      assert.deepEqual(view, e.privateView, `battle ${bid}: private views`);
      const h = await g.battleHandles(bid);
      assert.equal(await g.userDecrypt64(h.shared, ownerB.address), e.packedView.shared, `battle ${bid}: the defender's owner reads the same shared view`);
      if (cId === A) verified++;
    }
    assert.equal(verified, 6, "6/6 verified");
    assert.equal(total, 10);
  });

  it("first game: 6/6 verified the moment the career ends, from chain events only (publish + @imago/rules)", async function () {
    const [alice, seedOwner, stranger] = await ethers.getSigners();
    const g = await deployGame(conn);
    const pick = (i: number) => VALID_SETUPS[(i * 131 + 7) % VALID_SETUPS.length] as number[];
    for (let i = 0; i < 4; i++) await g.hatchSeed(seedOwner, pick(i), i % 4, SEED_KIND.stock);
    const A = (await g.hatch(alice, MODE.firstGame)).id;
    for (let k = 0; k < 6; k++) {
      const pending = await g.pendingSettlement(A);
      const c = await g.creature(A);
      let req: any = undefined;
      if (k === 3) req = { evolve: true, guessElement: 2, guessAffinity: 1 }; // gate open from battle 4 in any case
      await g.battle(alice, A, pick(20 + k), (k + 2) % 4, req, pending);
      void c;
    }
    const settleReceipt = await g.settle((await g.creature(A)).lastBattle, stranger);
    assert.equal((await g.creature(A)).status, STATUS.retired);

    // From here on: only events. Publication in ONE request / transaction (32 handles <= the relayer's 50), by a
    // stranger.
    const iface = g.game.interface;
    const logs = async () =>
      (await ethers.provider.getLogs({ address: g.address, fromBlock: 0, toBlock: "latest" }))
        .map((l: any) => { try { return iface.parseLog(l); } catch { return null; } })
        .filter(Boolean);
    let ev = await logs();
    const fought = ev.filter((e: any) => e.name === "BattleFought" && Number(e.args.challenger) === A);
    const battleIds = fought.map((e: any) => Number(e.args.battleId));
    const rivalIds = fought.map((e: any) => Number(e.args.defender));
    const pc = await g.publication([A, ...rivalIds], battleIds);
    assert.equal(pc.handles.length, 32, "one first game: 2 + 6 x 3 + 6 x 2 handles");
    await g.tx(g.game.connect(stranger).publish([A, ...rivalIds], battleIds, pc.cleartexts, pc.proof));
    void settleReceipt;

    ev = await logs();
    const one = (name: string, key: string, id: number) => ev.find((e: any) => e.name === name && Number(e.args[key]) === id);
    const creatureOf = (id: number) => {
      const e = one("CreaturePublished", "id", id)!.args;
      return { nature: { element: Number(e.element), affinity: Number(e.affinity) }, seedSetup: [...e.seedSetup].map(Number) };
    };
    const kindOf = (id: number) => Number(one("SeedKind", "id", id)?.args.kind ?? SEED_KIND.pool);
    const evolvedIn = one("Evolved", "id", A);
    const evoClass = one("EvolutionSettled", "id", A);
    let verified = 0;
    for (const f of fought) {
      const bid = Number(f.args.battleId);
      const pub = one("BattlePublished", "battleId", bid)!.args;
      assert.equal(pub.withDice, true, `battle ${bid}: dice published (both sides retired)`);
      const dId = Number(f.args.defender);
      const classHere = evolvedIn && Number(evolvedIn.args.battleId) <= bid ? CLASS_NAME[Number(evoClass!.args.evoClass)] : "none";
      const input = publishedBattleInput({
        arena: Number(f.args.arena),
        challenger: { nature: creatureOf(A).nature, setup: [...pub.setup].map(Number), evolution: classHere },
        defender: { nature: creatureOf(dId).nature, setup: creatureOf(dId).seedSetup, evolution: "none", seedKind: kindOf(dId) },
        dice: [...pub.dice].map(Number),
      });
      const settled = one("BattleSettled", "battleId", bid)!.args;
      if (engineBattle(input).challengerWins === settled.challengerWins) verified++;
    }
    console.log(`      first game: ${verified}/6 verified from events (${rivalIds.map(kindOf).join(",")} seed kinds)`);
    assert.equal(verified, 6, "6/6 verified");
  });
});
