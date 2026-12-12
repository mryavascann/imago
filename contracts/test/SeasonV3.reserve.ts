// SeasonVaultV3 seeded reserve: the treasury funds a reserve that releases at most `seedPerSeason` into the pool
// of each season finalized with a ranked ticket; the season views show the projected pool (seed included).
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { parseEvents, rejectsWith } from "./helpers/game.js";
import { EVO, PRICE, setTime, TOKEN } from "./helpers/season.js";
import { deploySeasonV3, payoutEInt, type SeasonV3Driver } from "./helpers/season3.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const SEED = 30n * TOKEN;

describe("SeasonVaultV3: seeded reserve", function () {
  this.timeout(600_000);
  let signers: any[];
  let treasury: any;

  before(async function () {
    signers = await ethers.getSigners();
    treasury = signers[19];
  });

  /** Everything the vault owes or holds back: open pools (as stored), reserve, unpaid prizes, treasury due, unconfirmed paid deposits. */
  async function owed(s: SeasonV3Driver, upTo: number, unconfirmedPaid = 0n) {
    let sum = BigInt(await s.vault.reserve()) + BigInt(await s.vault.treasuryDue()) + unconfirmedPaid;
    for (let k = 0; k <= upTo; k++) {
      const i = await s.info(k);
      if (!i.finalized) sum += i.pool - i.seed - BigInt(await s.vault.projectedCarry(k)); // stored pool (the view adds the projected seed and carry)
      else {
        const list = [...(await s.vault.prizeList(i.ranked, i.pool)).prizes].map(BigInt);
        sum += list.slice(i.paidRanks).reduce((a, b) => a + b, 0n);
      }
    }
    return sum;
  }

  it("only the treasury funds the reserve (also before genesis); an unpaid deposit is deleted", async function () {
    const s = await deploySeasonV3(conn, treasury.address, { seedPerSeason: SEED, genesisIn: 500 });
    const [a] = signers;
    await s.fund(a, 50n * TOKEN);
    await rejectsWith(s.vault.connect(a).fundReserve(TOKEN), s.vault, "NotTreasury");
    await s.fund(treasury, 70n * TOKEN);
    await rejectsWith(s.vault.connect(treasury).fundReserve(0), s.vault, "ZeroAmount");
    const r = await s.tx(s.vault.connect(treasury).fundReserve(70n * TOKEN)); // before genesis
    const d = s.depositEvent(r);
    const no = s.depositEvent(await s.tx(s.vault.connect(treasury).fundReserve(5n * TOKEN))); // nothing left
    const c = await s.confirm(d.id);
    assert.equal(c.paid, true);
    const ev = parseEvents(s.vault, c.receipt, "ReserveFunded")[0].args;
    assert.deepEqual([BigInt(ev.amount), BigInt(ev.reserve)], [70n * TOKEN, 70n * TOKEN]);
    await s.confirm(no.id);
    assert.equal(BigInt(await s.vault.reserve()), 70n * TOKEN);
    assert.equal((await s.info(0)).pool, SEED, "season 0 projects its seed");
    assert.equal(await s.balance(await s.address), 70n * TOKEN);
  });

  it("seed once per season with a ranked ticket, projected views equal the finalized values, the reserve runs out, unplayed pool rolls on without a seed", async function () {
    const s = await deploySeasonV3(conn, treasury.address, { seedPerSeason: SEED });
    await s.fund(treasury, 70n * TOKEN);
    await s.confirm(s.depositEvent(await s.tx(s.vault.connect(treasury).fundReserve(70n * TOKEN))).id);
    await setTime(conn, s.genesis);
    const ws = signers.slice(0, 4);
    for (const w of ws) await s.fund(w, 50n * TOKEN);
    for (const [k, w] of ws.slice(0, 3).entries()) {
      await s.ticket(w);
      await s.tx(s.game.addPlayed(w.address, 1, false, EVO.plain, 10 + k, 1));
    }
    // only season 0 has tickets so far: it takes 30, every later season sees the 40 left, capped at 30
    assert.deepEqual(await Promise.all([0, 1, 2, 3].map(async (k) => BigInt(await s.vault.projectedSeed(k)))), [SEED, SEED, SEED, SEED]);
    const i0 = await s.info(0);
    assert.equal(i0.pool, 3n * 8_500_000n + SEED, "projected pool = stored pool + seed");
    const projected = [...(await s.vault.prizeTable(0)).prizes].map(BigInt);
    assert.deepEqual(projected, payoutEInt(3, i0.pool, PRICE).prizes.slice(0, 2));
    assert.equal(await owed(s, 1), await s.balance(await s.address), "conservation before closing");

    await setTime(conn, s.seasonEnd(0));
    await s.countAll(0);
    const r = await s.tx(s.vault.finalize(0, await s.rankingV2(0)));
    const seeded = parseEvents(s.vault, r, "Seeded")[0].args;
    assert.deepEqual([BigInt(seeded.amount), BigInt(seeded.reserveLeft)], [SEED, 40n * TOKEN]);
    const f0 = await s.info(0);
    assert.equal(f0.pool, i0.pool, "the finalized pool equals the projection");
    assert.equal(f0.seed, SEED);
    assert.deepEqual([...(await s.vault.prizeTable(0)).prizes].map(BigInt), projected, "the finalized prizes equal the projection");
    assert.equal(await owed(s, 1), await s.balance(await s.address), "conservation after finalize");
    await s.tx(s.vault.pay(0, 10));
    assert.equal(await owed(s, 1), await s.balance(await s.address), "conservation after pay");
    await rejectsWith(s.vault.finalize(0, []), s.vault, "SeasonFinalized"); // seed once

    // season 1: one ticket that never plays; no seed, its pool rolls on, the reserve stays
    await s.ticket(ws[3]);
    await setTime(conn, s.seasonEnd(1));
    await s.countAll(1);
    const i1 = await s.info(1);
    const p1 = i1.pool - i1.seed; // stored pool
    const next1 = (await s.info(2)).pool - (await s.info(2)).seed;
    const r1 = await s.tx(s.vault.finalize(1, []));
    assert.equal(parseEvents(s.vault, r1, "Seeded").length, 0);
    assert.equal((await s.info(1)).seed, 0n);
    assert.equal((await s.info(2)).pool - (await s.info(2)).seed, next1 + p1, "unplayed pool carried, no seed");
    assert.equal(BigInt(await s.vault.reserve()), 40n * TOKEN);

    // season 2: a ranked ticket takes 30; season 3: the last, partial 10; season 4: nothing left
    for (const [season, w] of [[2, ws[0]], [3, ws[1]]] as const) {
      await s.ticket(w);
      await s.tx(s.game.addPlayed(w.address, 1, false, EVO.plain, 5, 1));
      await setTime(conn, s.seasonEnd(season));
      await s.countAll(season);
      await s.tx(s.vault.finalize(season, await s.rankingV2(season)));
      await s.tx(s.vault.pay(season, 10));
    }
    assert.deepEqual([(await s.info(2)).seed, (await s.info(3)).seed], [SEED, 10n * TOKEN]);
    assert.equal(BigInt(await s.vault.reserve()), 0n);
    assert.equal(BigInt(await s.vault.projectedSeed(4)), 0n);
    await setTime(conn, s.seasonEnd(4));
    const r4 = await s.tx(s.vault.finalize(4, []));
    assert.equal(parseEvents(s.vault, r4, "Seeded").length, 0);
    assert.equal(await owed(s, 5), await s.balance(await s.address), "conservation at the end");
  });
});
