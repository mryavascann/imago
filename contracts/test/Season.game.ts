// SeasonVault against the REAL ImagoGame on the mock network: a wallet finishes its first game, buys a ticket,
// plays a free-mode career with settled battles; the vault's live standing equals the game's own career score,
// and closing the season pays the wallet its prize.
//
// Pool and first-game stock seeds are sealed with an INVALID setup, so the (valid) challenger wins every battle
// whatever the random draws (as in Game.hcu.ts).
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { deployGame, INVALID, MODE, SEED_KIND, VALID } from "./helpers/game.js";
import { deploySeason, PRICE, setTime, TICKET, TOKEN } from "./helpers/season.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

describe("SeasonVault with the real ImagoGame", function () {
  this.timeout(1_200_000);

  it("first game, ticket, a free career with settled battles: standing = the game's scoreX2; close and pay", async function () {
    const [player, seedOwner, stranger, treasury] = await ethers.getSigners();
    const g = await deployGame(conn);
    for (let i = 0; i < 4; i++) await g.hatchSeed(seedOwner, INVALID, i, SEED_KIND.stock);
    for (let i = 0; i < 3; i++) await g.hatchSeed(seedOwner, INVALID, i);

    // the first game: six battles, the sixth settled by a stranger
    const first = (await g.hatch(player, MODE.firstGame)).id;
    for (let k = 0; k < 6; k++) {
      const prev = await g.pendingSettlement(first);
      const x = await g.enc(player, [...VALID, k % 4]);
      const req = { evolve: false, guessElement: 1, guessAffinity: 2 };
      await g.tx(g.game.connect(player).battle(first, x.handles, x.proof, req, prev.cleartexts, prev.proof));
    }
    await g.settle(Number(await g.game.battleCount()), stranger);
    assert.equal((await g.creature(first)).status, 2, "first game over");

    const s = await deploySeason(conn, treasury.address, { game: g.address });
    await setTime(conn, s.genesis);
    await s.fund(player, 20n * TOKEN);
    await s.ticket(player);
    const t = await s.vault.ticketOf(0, player.address);
    assert.equal(Number(t.state), TICKET.confirmed);
    assert.equal(Number(t.startIndex), (await g.game.creaturesOf(player.address)).length, "the first game is before the ticket");
    assert.deepEqual(await s.standing(0, player.address), { scoreX2: 0, radiant: 0, scarred: 0, counted: [] });

    // a free career: three battles, each settled (the third by a stranger)
    const id = (await g.hatch(player, MODE.free)).id;
    for (let k = 0; k < 3; k++) await g.battle(player, id, VALID, k % 4);
    await g.settle(Number(await g.game.pendingBattle(id)), stranger);
    const c = await g.creature(id);
    assert.equal(c.wins, 3, "INVALID seeds: every battle won");
    assert.ok(c.scoreX2 > 0);
    const st = await s.standing(0, player.address);
    assert.deepEqual(st.counted, [id], "only the free career counts");
    assert.equal(st.scoreX2, c.scoreX2, "standing = the game's career score");

    await setTime(conn, s.seasonEnd(0));
    const before = await s.balance(player.address);
    const pool = (await s.info(0)).pool;
    assert.equal(pool, (PRICE * 85n) / 100n);
    await s.tx(s.vault.connect(stranger).closeSeason(0, [player.address]));
    assert.equal((await s.balance(player.address)) - before, pool, "one ticket: the whole pool");
    assert.equal(await s.balance(treasury.address), PRICE / 10n);
  });
});
