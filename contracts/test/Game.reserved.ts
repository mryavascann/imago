// First-game rivals are single use and retire with the player: the tutorial seeds and the stock seeds reserved for
// battles 3-6 are never offered to anyone else, nobody can decrypt them (and no dice of those battles) while the
// player is mid-career, and the transaction that ends the career retires and reveals them all and opens the dice of
// those battles. Stock empty -> the contract mints the rival (Game.minted.ts). Plus `publish`: the chain-only
// publication of revealed values (KMS proof checked, cleartexts emitted as events).
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { END, MODE, parseEvents, rejectsWith, SEED_KIND, STATUS, VALID, type GameDriver } from "./helpers/game.js";
import { firstGameWorld, hatchFirst, playFirst, type Step } from "./helpers/first.js";
import type { Seed } from "./helpers/scripted.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { pickStockSeed, MINTED_RIVAL_SETUPS, unpackSetup, diceList } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const NATURE = { element: 1, affinity: 0 };
const SCRIPT: Step[] = [{ won: true }, { won: true }, { won: true, evolve: "plain" }, { won: false }, { won: true }, { won: true }];

async function expectHidden(g: GameDriver, label: string, handle: string, parties: string[]) {
  for (const p of parties) assert.equal(await g.allowed(handle, p), false, `${label}: ${p} may not decrypt`);
  assert.equal(await g.isPublic(handle), false, `${label}: not public`);
}

describe("ImagoGame: first-game rivals (reserved, single use, revealed with the player) and publication", function () {
  this.timeout(1_800_000);
  let lib: string;
  let player: any, seedOwner: any, stranger: any, bob: any, carol: any;

  before(async function () {
    [player, seedOwner, stranger, bob, carol] = await ethers.getSigners();
    lib = await (await ethers.deployContract("BattleLib")).getAddress();
  });

  it("reserved stock seeds leave the stock at selection, are never offered to others, own stock seeds are skipped", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner, { stock: 5, pool: 3 });
    // carol's own stock seed must never be reserved for carol
    const own: Seed = { element: 2, affinity: 2, setup: [4, 4, 4, 4], focus: 2 };
    await g.queueNature(carol, own.element, own.affinity);
    const carolSeed = await g.hatchSeed(carol, own.setup, own.focus, SEED_KIND.stock);
    known.set(carolSeed, own);
    const { id } = await hatchFirst(g, player, NATURE, known);
    const reserved: number[] = [];
    let model: any;
    for (let k = 0; k < 2; k++) {
      const before = await g.pools();
      const stock = (await g.game.getStock()).map(Number);
      const step = await playFirst(g, known, player, id, NATURE, [SCRIPT[k]], model);
      model = step;
      const c = await g.creature(id);
      if (k === 1) {
        // battle 3's rival was selected at the end of battle 2: from the stock, removed at once
        const ev = parseEvents(g.game, step.receipts[0], "OpponentSelected").find((e: any) => Number(e.args.id) === id);
        const owners = await Promise.all(stock.map(async (x) => ({ id: x, owner: (await g.creature(x)).owner })));
        const want = pickStockSeed({ me: { owner: player.address }, stock: owners, random: BigInt(ev.args.random) });
        assert.equal(c.opponent, want.chosen.id, "stock pick == pickStockSeed");
        reserved.push(c.opponent);
        assert.equal((await g.game.getStock()).map(Number).includes(c.opponent), false, "left the stock");
        assert.deepEqual(await g.pools(), before, "pools untouched");
        assert.equal((await g.creature(c.opponent)).reservedFor, id);
      }
    }
    // other wallets: free play never meets a stock seed; another first game reserves a different one
    for (const who of [bob, stranger]) {
      const { id: x } = await g.hatch(who);
      for (const cand of (await g.creature(x)).candidates) assert.equal(cand === 0 || (await g.creature(cand)).seedKind === SEED_KIND.pool, true);
    }
    const { id: c2 } = await hatchFirst(g, carol, NATURE, known);
    const c1 = await playFirst(g, known, carol, c2, NATURE, [SCRIPT[0]]);
    const stockNow = await Promise.all((await g.game.getStock()).map(Number).map(async (x: number) => ({ id: x, owner: (await g.creature(x)).owner })));
    const c2b = await playFirst(g, known, carol, c2, NATURE, [SCRIPT[1]], c1);
    const ev2 = parseEvents(g.game, c2b.receipts[0], "OpponentSelected").find((e: any) => Number(e.args.id) === c2);
    assert.equal((await g.creature(c2)).opponent, pickStockSeed({ me: { owner: carol.address }, stock: stockNow, random: BigInt(ev2.args.random) }).chosen.id, "carol's pick == pickStockSeed (own seed skipped)");
    const carolRival = (await g.creature(c2)).opponent;
    assert.notEqual(carolRival, reserved[0], "a reserved seed is never offered to another first game");
    assert.notEqual(carolRival, carolSeed, "own stock seeds are skipped");
    assert.equal((await g.creature(carolRival)).seedKind, SEED_KIND.stock);
  });

  it("ACL mid-career: tutorial and reserved seeds hidden from everyone, no dice public, no pop; career end reveals all in one tx", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner, { stock: 4 });
    const { id } = await hatchFirst(g, player, NATURE, known);
    const parties = [player.address, seedOwner.address, stranger.address];
    const five = await playFirst(g, known, player, id, NATURE, SCRIPT.slice(0, 5));
    const battles = five.battles;
    const rivals = await Promise.all(battles.map(async (b) => Number((await g.game.getBattle(b)).defender)));
    const next = (await g.creature(id)).opponent;
    assert.deepEqual(rivals.slice(0, 2), [id + 1, id + 2]);
    const all = [...rivals, next];
    for (const r of all) {
      const v = await g.creature(r);
      assert.deepEqual([v.status, v.reservedFor], [STATUS.active, id], `rival ${r} reserved and active`);
      const h = await g.game.getCreatureHandles(r);
      await expectHidden(g, `rival ${r} element`, h.nature.element, parties);
      await expectHidden(g, `rival ${r} affinity`, h.nature.affinity, parties);
      await expectHidden(g, `rival ${r} setup and focus (packed)`, h.seedSetup, parties);
      if (v.seedKind === SEED_KIND.stock) {
        const pv = await conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [h.record.valid] });
        await rejectsWith(g.game.connect(stranger).popSeed(r, pv.checkSignaturesArgs.abiEncodedCleartexts, pv.checkSignaturesArgs.decryptionProof), g.game, "SeedReserved");
      } else {
        await rejectsWith(g.game.connect(stranger).popSeed(r, "0x", "0x"), g.game, "SeedReserved");
      }
    }
    for (const b of battles) {
      await expectHidden(g, `battle ${b} dice (packed)`, (await g.game.getBattle(b)).dice, parties);
      await rejectsWith(g.game.connect(stranger).revealDice(b), g.game, "NotBothRetired");
    }
    await rejectsWith(g.game.connect(stranger).publish([id + 1], [], "0x", "0x"), g.game, "NotRetired");

    // battle 6 (settles battle 5), then the settlement of battle 6 ends the career: everything opens in that tx
    const last = await playFirst(g, known, player, id, NATURE, [SCRIPT[5]], five);
    battles.push(last.battles[0]);
    const receipt = await g.settle(last.battles[0], stranger);
    const retired = parseEvents(g.game, receipt, "Retired").map((e: any) => [Number(e.args.id), Number(e.args.reason)]);
    assert.deepEqual(retired, [[id, END.finished], ...[id + 1, id + 2, ...rivals.slice(2), next].map((r) => [r, END.withPlayer])]);
    assert.deepEqual(parseEvents(g.game, receipt, "DiceRevealed").map((e: any) => Number(e.args.battleId)), battles, "dice of all six battles");
    for (const r of all) {
      const h = await g.game.getCreatureHandles(r);
      for (const x of [h.nature.element, h.nature.affinity, h.seedSetup]) assert.equal(await g.isPublic(x), true);
      if ((await g.creature(r)).seedKind !== SEED_KIND.stock) await rejectsWith(g.game.connect(stranger).popSeed(r, "0x", "0x"), g.game, "SetupValid");
    }
    for (const b of battles) assert.equal(await g.isPublic((await g.game.getBattle(b)).dice), true);
    console.log(`      career-ending settle: ${Number(receipt.gasUsed).toLocaleString("en-US")} gas (mock, incl. mirror)`);
  });

  it("stock runs out -> minted rivals (never the regular pool); every battle's dice open with the career", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner, { stock: 2, pool: 3 });
    const { id } = await hatchFirst(g, player, NATURE, known);
    // the rivals minted for battles 5 and 6: nature, focus and setup index drawn (queued) when each is fought
    const minted = [{ element: 3, affinity: 1, focus: 1, index: 4 }, { element: 0, affinity: 2, focus: 2, index: 1 }];
    const five = await playFirst(g, known, player, id, NATURE, SCRIPT.slice(0, 4));
    const battles = [...five.battles];
    let model: any = five;
    for (const [k, m] of minted.entries()) {
      const rid = (await g.creature(id)).opponent;
      const r = await g.creature(rid);
      assert.deepEqual([r.seedKind, r.reservedFor, r.owner, r.inPool], [SEED_KIND.minted, id, g.address, false], "a minted rival, reserved");
      assert.equal((await g.game.getCreatureHandles(rid)).nature.element, ethers.ZeroHash, "not drawn before its battle");
      await g.queueNature(player, m.element, m.affinity);
      await g.queueFocus(player, m.focus);
      await g.queueSetupIndex(player, m.index);
      known.set(rid, { element: m.element, affinity: m.affinity, setup: [...MINTED_RIVAL_SETUPS[m.index]], focus: m.focus });
      model = await playFirst(g, known, player, id, NATURE, [SCRIPT[4 + k]], model);
      battles.push(model.battles[0]);
    }
    const defenders = await Promise.all(battles.map(async (b) => g.creature(Number((await g.game.getBattle(b)).defender))));
    assert.deepEqual(defenders.map((d) => d.seedKind), [SEED_KIND.tutorial1, SEED_KIND.tutorial2, SEED_KIND.stock, SEED_KIND.stock, SEED_KIND.minted, SEED_KIND.minted]);
    for (const x of (await g.pools()).unevolved) assert.equal((await g.creature(x)).defenses, 0, "the regular pool was never used");
    const receipt = await g.settle(battles[5], stranger);
    assert.deepEqual(parseEvents(g.game, receipt, "DiceRevealed").map((e: any) => Number(e.args.battleId)), battles);
  });

  it("publish: proof checked (wrong cleartext rejected), emitted values == engine inputs, re-publishing re-emits the same", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner, { stock: 4 });
    const { id } = await hatchFirst(g, player, NATURE, known);
    const played: { setup: number[]; focus: number; dice: any }[] = [];
    const { battles } = await playFirst(g, known, player, id, NATURE, SCRIPT);
    for (const b of battles) {
      const bb = await g.game.getBattle(b);
      const setup = unpackSetup(await conn.fhevm.cleartextDb.readUint64({ euint64: bb.setup }));
      played.push({ setup: setup.slice(0, 4), focus: setup[4], dice: diceList(await conn.fhevm.cleartextDb.readUint32({ euint32: bb.dice })) });
    }
    await g.settle(battles[5], stranger);
    const rivals = await Promise.all(battles.map(async (b) => Number((await g.game.getBattle(b)).defender)));
    const creatures = [id, ...rivals];

    // chunk 1: creatures; chunk 2: battles
    const pc = await g.publication(creatures, []);
    const bad = ethers.AbiCoder.defaultAbiCoder().encode(pc.values.map(() => "uint256"), pc.values.map((v, i) => (i === 0 ? (v + 1) % 4 : v)));
    await assert.rejects(g.game.connect(stranger).publish(creatures, [], bad, pc.proof), "a wrong cleartext fails the KMS check");
    const r1 = await g.tx(g.game.connect(stranger).publish(creatures, [], pc.cleartexts, pc.proof));
    const cEv = parseEvents(g.game, r1, "CreaturePublished");
    assert.deepEqual([Number(cEv[0].args.element), Number(cEv[0].args.affinity)], [NATURE.element, NATURE.affinity]);
    for (const [i, r] of rivals.entries()) {
      const k = known.get(r)!;
      const e = cEv[i + 1].args;
      assert.deepEqual([Number(e.element), Number(e.affinity), ...[...e.seedSetup].map(Number)], [k.element, k.affinity, ...k.setup, k.focus], `rival ${r} cleartexts`);
    }
    const pb = await g.publication([], battles);
    const r2 = await g.tx(g.game.connect(stranger).publish([], battles, pb.cleartexts, pb.proof));
    const bEv = parseEvents(g.game, r2, "BattlePublished");
    for (const [i, e] of bEv.entries()) {
      assert.equal(e.args.withDice, true);
      assert.deepEqual([...e.args.setup].map(Number), [...played[i].setup, played[i].focus], `battle ${battles[i]} setup`);
      assert.deepEqual([...e.args.dice].map(Number), played[i].dice, `battle ${battles[i]} dice`);
    }
    // idempotent: publishing again re-emits identical events and changes nothing
    const again = await g.tx(g.game.connect(stranger).publish([], battles, pb.cleartexts, pb.proof));
    assert.deepEqual(parseEvents(g.game, again, "BattlePublished").map((e: any) => e.args.toArray().map(String)), bEv.map((e: any) => e.args.toArray().map(String)));
    void MODE; void VALID;
  });
});
