// SeasonVaultV3 against the REAL ImagoGame on the mock network: a wallet finishes its first game, buys a ticket,
// plays a free career; `count` refuses while its last battle is unsettled, then counts the game's own score;
// finalize and pay. Seeds are sealed INVALID so the valid challenger wins every battle (as in Game.hcu.ts).
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { deployGame, INVALID, MODE, rejectsWith, SEED_KIND, VALID } from "./helpers/game.js";
import { PRICE, setTime, TOKEN } from "./helpers/season.js";
import { deploySeasonV3, payoutEInt } from "./helpers/season3.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

describe("SeasonVaultV3 with the real ImagoGame", function () {
  this.timeout(1_200_000);

  it("first game, ticket, a free career; unsettled blocks count; count = game scoreX2; finalize; pay", async function () {
    const [player, seedOwner, stranger, treasury] = await ethers.getSigners();
    const g = await deployGame(conn);
    for (let i = 0; i < 4; i++) await g.hatchSeed(seedOwner, INVALID, i, SEED_KIND.stock);
    for (let i = 0; i < 3; i++) await g.hatchSeed(seedOwner, INVALID, i);
    const first = (await g.hatch(player, MODE.firstGame)).id;
    for (let k = 0; k < 6; k++) {
      const prev = await g.pendingSettlement(first);
      const x = await g.enc(player, [...VALID, k % 4]);
      await g.tx(g.game.connect(player).battle(first, x.handles, x.proof, { evolve: false, guessElement: 1, guessAffinity: 2 }, prev.cleartexts, prev.proof));
    }
    await g.settle(Number(await g.game.battleCount()), stranger);

    const s = await deploySeasonV3(conn, treasury.address, { game: g.address });
    await setTime(conn, s.genesis);
    await s.fund(player, 20n * TOKEN);
    await s.ticket(player);
    let st = await s.standing(0, player.address);
    assert.deepEqual([st.counted, st.played], [[], false], "the first game does not count");

    const id = (await g.hatch(player, MODE.free)).id;
    for (let k = 0; k < 3; k++) await g.battle(player, id, VALID, k % 4);
    st = await s.standing(0, player.address);
    assert.deepEqual([st.counted, st.played, st.unsettled], [[id], true, id], "the third battle is not settled yet");

    await setTime(conn, s.seasonEnd(0));
    await rejectsWith(s.vault.count(0, [player.address]), s.vault, "Unsettled");
    await g.settle(Number(await g.game.pendingBattle(id)), stranger);
    const c = await g.creature(id);
    assert.equal(c.wins, 3);
    await s.tx(s.vault.connect(stranger).count(0, [player.address]));
    st = await s.standing(0, player.address);
    assert.equal(st.scoreX2, c.scoreX2, "standing = the game's career score");

    const pool = (await s.info(0)).pool;
    const ref = payoutEInt(1, pool, PRICE);
    const before = await s.balance(player.address);
    await s.tx(s.vault.connect(stranger).finalize(0, [player.address]));
    await s.tx(s.vault.connect(stranger).pay(0, 10));
    assert.equal((await s.balance(player.address)) - before, ref.prizes[0], "one ranked ticket: its prize");
    assert.equal(ref.prizes[0], pool, "N = 1: k = 1 takes the whole pool");
    assert.equal(await s.balance(treasury.address), PRICE / 10n);
  });

  it("a battle fought after the end makes the creature late: its earlier positive score is left out and it does not play", async function () {
    const [player, seedOwner, stranger, treasury, other] = await ethers.getSigners();
    const g = await deployGame(conn);
    for (let i = 0; i < 3; i++) await g.hatchSeed(seedOwner, INVALID, i);
    const s = await deploySeasonV3(conn, treasury.address, { game: g.address });
    await setTime(conn, s.genesis);
    for (const w of [player, other]) {
      await s.fund(w, 20n * TOKEN);
      await s.ticket(w);
    }
    const id = (await g.hatch(player, MODE.free)).id;
    await g.battle(player, id, VALID, 0);
    await g.battle(player, id, VALID, 1); // settles the first
    await g.settle(Number(await g.game.pendingBattle(id)), stranger);
    const o = (await g.hatch(other, MODE.free)).id;
    await g.battle(other, o, VALID, 2);
    await g.settle(Number(await g.game.pendingBattle(o)), stranger);
    const end = s.seasonEnd(0);
    await setTime(conn, end);
    const before = await s.standing(0, player.address);
    const onTime = (await g.creature(id)).scoreX2;
    assert.deepEqual([before.scoreX2, before.played], [onTime, true], "at the end: the on-time score");
    await g.battle(player, id, VALID, 3); // fought after the end
    const c = await g.creature(id);
    assert.ok(Number((await g.game.getCreature(id)).lastActive) >= end && c.scoreX2 > 0);
    const after = await s.standing(0, player.address);
    assert.deepEqual([after.scoreX2, after.played, after.unsettled], [0, false, 0], "late: no positive score, not played, its unsettled battle ignored");
    await s.tx(s.vault.connect(stranger).count(0, [player.address, other.address])); // not blocked by the unsettled late battle
    await s.tx(s.vault.finalize(0, [other.address]));
    assert.equal(Number(await s.vault.rankOf(0, player.address)), 0);
    console.log(`      on-time score ${onTime}, after a late battle: counted 0 (game shows ${c.scoreX2})`);
  });
});
