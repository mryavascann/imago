// First game with an empty stock: the contract mints the rival of battles 3-6 itself (seed kind 4), reserved for that
// player and retired / revealed with them like stock rivals. Its nature (randEuint8(4) x 2), focus (randEuint8(4))
// and setup (entry b0 + 2 b1 + 4 b2 of MINTED_RIVAL_SETUPS, three random bits, chosen under encryption) are drawn at
// the start of the battle that fights it; nobody can decrypt any of it before the player's career ends.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { deployGame, END, MODE, parseEvents, rejectsWith, SEED_KIND, STATUS, VALID, increaseTime, DAY } from "./helpers/game.js";
import { firstGameWorld, hatchFirst } from "./helpers/first.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { battle as engineBattle, mintedRivalSide, publishedBattleInput, unpackSetup, MINTED_RIVAL_SETUPS, VALID_SETUPS } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const CLASS_NAME = ["none", "radiant", "plain", "scarred"];

describe("ImagoGame: stock empty -> rivals minted by the contract", function () {
  this.timeout(1_800_000);
  let lib: string;

  before(async function () {
    lib = await (await ethers.deployContract("BattleLib")).getAddress();
  });

  it("on-chain battle against a minted rival == engine (mintedRivalSide) for every table index", async function () {
    const signers = await ethers.getSigners();
    const { g, known } = await firstGameWorld(conn, lib, signers[0], { stock: 0 });
    const read64 = async (h: string) => BigInt(await conn.fhevm.cleartextDb.readUint64({ euint64: h }));
    let index = 0;
    for (let game = 0; game < 2; game++) {
      const player = signers[1 + game];
      const nature = { element: (game + 1) % 4, affinity: (game * 3 + 2) % 4 };
      const { id } = await hatchFirst(g, player, nature, known);
      for (let k = 0; k < 6; k++) {
        const c = await g.creature(id);
        const dice = { hit: [k % 4, (k + 2) % 4, (k + 1) % 4, 3, 0, (k * 3) % 4], crit: [(k * 5) % 16, (k * 7 + 1) % 16, 3], coin: [k % 2, (k + 1) % 2] };
        const setup = VALID_SETUPS[(k * 113 + game * 41 + 7) % VALID_SETUPS.length] as number[];
        const focus = (k + game) % 4;
        let rival: any = null;
        if (k >= 2) {
          const r = await g.creature(c.opponent);
          assert.deepEqual([r.seedKind, r.reservedFor, r.owner, r.seed, r.inPool], [SEED_KIND.minted, id, g.address, true, false]);
          rival = { index, element: (index + game) % 4, affinity: (index * 3 + 1) % 4, focus: (index + 2) % 4 };
          await g.queueNature(player, rival.element, rival.affinity);
          await g.queueFocus(player, rival.focus);
          await g.queueSetupIndex(player, rival.index);
          index++;
        }
        await g.queueDice(player, dice);
        const req = k === 5 ? { evolve: false, guessElement: 0, guessAffinity: 0 } : undefined;
        const { battleId, receipt } = await g.battle(player, id, setup, focus, req);
        if (!rival) continue;
        const b = await g.game.getBattle(battleId);
        const h = await g.game.getCreatureHandles(Number(b.defender));
        assert.deepEqual(unpackSetup(await read64(h.seedSetup)), [...MINTED_RIVAL_SETUPS[rival.index], rival.focus], `index ${rival.index}: drawn setup`);
        assert.deepEqual(await g.natureOf(Number(b.defender)), { element: rival.element, affinity: rival.affinity });
        const sealed = parseEvents(g.game, receipt, "SeedSealed");
        assert.deepEqual(sealed.map((e: any) => [Number(e.args.id), e.args.setup]), [[Number(b.defender), h.seedSetup]], "SeedSealed when drawn");
        const e = engineBattle({
          challenger: { setup, focus, ...nature, evolution: "none" },
          defender: mintedRivalSide(rival),
          arena: Number(b.arena),
          dice: { hits: dice.hit, crits: dice.crit, coins: dice.coin },
        });
        assert.equal(await g.publicDecryptBool(b.winner), e.challengerWins, `index ${rival.index}: winner`);
        assert.deepEqual(await g.cleartextView(battleId), e.privateView, `index ${rival.index}: every view byte`);
        assert.equal(Number(b.weakHit), 0, "no weakening");
        assert.equal((await g.battleHandles(battleId)).defenderValid, ethers.ZeroHash, "valid by construction: no validity handle");
      }
    }
    assert.equal(index, 8, "all eight table entries fought");
  });

  it("a minted rival is never revealed mid-career (nobody, not public, no pop, no dice); the career end reveals it", async function () {
    const [player, seedOwner, stranger] = await ethers.getSigners();
    const g = await deployGame(conn, { lib });
    const parties = [player.address, seedOwner.address, stranger.address, g.address];
    const { id } = await g.hatch(player, MODE.firstGame);
    for (let k = 0; k < 3; k++) await g.battle(player, id, VALID, k % 4);
    const fought = Number((await g.game.getBattle(3)).defender);
    const next = (await g.creature(id)).opponent;
    for (const r of [fought, next]) {
      const v = await g.creature(r);
      assert.deepEqual([v.seedKind, v.status, v.reservedFor], [SEED_KIND.minted, STATUS.active, id]);
      await rejectsWith(g.game.connect(stranger).popSeed(r, "0x", "0x"), g.game, "SeedReserved");
      await rejectsWith(g.game.connect(stranger).publish([r], [], "0x", "0x"), g.game, "NotRetired");
    }
    const h = await g.game.getCreatureHandles(fought);
    for (const x of [h.nature.element, h.nature.affinity, h.seedSetup]) {
      for (const p of parties.slice(0, 3)) assert.equal(await g.allowed(x, p), false, "nobody may decrypt the minted rival");
      assert.equal(await g.isPublic(x), false, "not public");
    }
    await assert.rejects(g.publicDecrypt8(h.nature.element), "public decryption refused");
    assert.equal((await g.game.getCreatureHandles(next)).nature.element, ethers.ZeroHash, "the next rival is drawn only when fought");
    const dice = (await g.game.getBattle(3)).dice;
    assert.equal(await g.isPublic(dice), false);
    await rejectsWith(g.game.connect(stranger).revealDice(3), g.game, "NotBothRetired");

    // the owner goes idle: the timeout retirement releases both rivals; the fought one opens, the undrawn one has nothing
    await increaseTime(conn, 7 * DAY);
    const receipt = await g.tx(g.game.connect(stranger).retire(id));
    const retired = parseEvents(g.game, receipt, "Retired").map((e: any) => [Number(e.args.id), Number(e.args.reason)]);
    assert.deepEqual(retired, [[id, END.timeout], [id + 1, END.withPlayer], [id + 2, END.withPlayer], [fought, END.withPlayer], [next, END.withPlayer]]);
    for (const x of [h.nature.element, h.nature.affinity, h.seedSetup, dice]) assert.equal(await g.isPublic(x), true, "revealed with the player");
    await rejectsWith(g.game.connect(stranger).publish([next], [], "0x", "0x"), g.game, "NothingToPublish");
    await rejectsWith(g.game.connect(stranger).popSeed(fought, "0x", "0x"), g.game, "SetupValid");
  });

  it("stock-empty first game (production contract, on-chain draws) completes and verifies 6/6 from publish events", async function () {
    const [alice, , stranger] = await ethers.getSigners();
    const g = await deployGame(conn, { lib });
    assert.equal(Number(await g.game.stockCount()), 0);
    const A = (await g.hatch(alice, MODE.firstGame)).id;
    const pick = (i: number) => VALID_SETUPS[(i * 131 + 7) % VALID_SETUPS.length] as number[];
    for (let k = 0; k < 6; k++) {
      const req = k === 3 ? { evolve: true, guessElement: 1, guessAffinity: 3 } : k === 5 ? { evolve: false, guessElement: 0, guessAffinity: 0 } : undefined;
      await g.battle(alice, A, pick(30 + k), (k + 1) % 4, req);
    }
    const settle = await g.settle((await g.creature(A)).lastBattle, stranger);
    assert.equal((await g.creature(A)).status, STATUS.retired);
    assert.equal(parseEvents(g.game, settle, "DiceRevealed").length, 6, "every battle's dice open with the career");

    // From here on: only events. One publication (32 handles) by a stranger.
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
    assert.equal(pc.handles.length, 32);
    await g.tx(g.game.connect(stranger).publish([A, ...rivalIds], battleIds, pc.cleartexts, pc.proof));

    ev = await logs();
    const one = (name: string, key: string, id: number) => ev.find((e: any) => e.name === name && Number(e.args[key]) === id);
    const creatureOf = (id: number) => {
      const e = one("CreaturePublished", "id", id)!.args;
      return { nature: { element: Number(e.element), affinity: Number(e.affinity) }, seedSetup: [...e.seedSetup].map(Number) };
    };
    const kindOf = (id: number) => Number(one("SeedKind", "id", id)?.args.kind ?? SEED_KIND.pool);
    assert.deepEqual(rivalIds.map(kindOf), [SEED_KIND.tutorial1, SEED_KIND.tutorial2, SEED_KIND.minted, SEED_KIND.minted, SEED_KIND.minted, SEED_KIND.minted]);
    for (const r of rivalIds.slice(2)) {
      const s = creatureOf(r).seedSetup;
      assert.ok(MINTED_RIVAL_SETUPS.some((t: number[]) => t.join("-") === s.slice(0, 4).join("-")), `minted rival ${r} has a table setup (${s})`);
    }
    const evolvedIn = one("Evolved", "id", A);
    const evoClass = one("EvolutionSettled", "id", A);
    let verified = 0;
    for (const f of fought) {
      const bid = Number(f.args.battleId);
      const pub = one("BattlePublished", "battleId", bid)!.args;
      assert.equal(pub.withDice, true);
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
    console.log(`      stock-empty first game: ${verified}/6 verified from events`);
    assert.equal(verified, 6, "6/6 verified");
  });
});
