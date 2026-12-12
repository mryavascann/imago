// SeasonVaultV3 closing in three phases (count, finalize, pay), each callable by anyone, on the mock network.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { parseEvents, rejectsWith } from "./helpers/game.js";
import { EVO, PRICE, setTime, TOKEN } from "./helpers/season.js";
import { deploySeasonV3, payoutEInt, type SeasonV3Driver } from "./helpers/season3.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const FIRST = 0;
const FREE = 1;
const NEXT_SHARE = PRICE - (PRICE * 8_500n) / 10_000n - (PRICE * 1_000n) / 10_000n;

describe("SeasonVaultV3: count, finalize, pay", function () {
  this.timeout(900_000);
  let signers: any[];
  let treasury: any;
  let stranger: any;

  before(async function () {
    signers = await ethers.getSigners();
    treasury = signers[19];
    stranger = signers[18];
  });

  async function open(): Promise<SeasonV3Driver> {
    const s = await deploySeasonV3(conn, treasury.address);
    await setTime(conn, s.genesis);
    return s;
  }

  async function add(s: SeasonV3Driver, owner: any, evo: number, scoreX2: number, battles = 1) {
    await s.tx(s.game.addPlayed(owner.address, FREE, false, evo, scoreX2, battles));
    return Number(await s.game.creatureCount());
  }

  /** `n` fresh wallets with ETH. */
  async function wallets(n: number) {
    const out: any[] = [];
    for (let i = 0; i < n; i++) {
      const w = ethers.Wallet.createRandom().connect(ethers.provider);
      await (await signers[0].sendTransaction({ to: w.address, value: ethers.parseEther("1") })).wait();
      out.push(w);
    }
    return out;
  }

  it("count: after the end only, confirmed tickets once, settled careers; a long list counts as no careers; low gas reverts", async function () {
    const s = await open();
    const [a, b, c, big, pend] = signers;
    for (const w of [a, b, c, big, pend]) await s.fund(w, 20n * TOKEN);
    await s.tx(s.game.add(big.address, FREE, false, EVO.none, 0));
    await s.tx(s.game.pad(big.address, 400));
    for (const w of [a, b, c, big]) await s.ticket(w);
    const ca = await add(s, a, EVO.none, 10);
    await add(s, b, EVO.none, 6);
    await add(s, big, EVO.radiant, 90); // unreadable: the list is too long
    await rejectsWith(s.vault.count(0, [a.address]), s.vault, "SeasonNotEnded");
    await s.buy(pend); // left pending
    await s.tx(s.game.setPlay(ca, 2, false)); // a's last battle in flight
    await setTime(conn, s.seasonEnd(0));
    await rejectsWith(s.vault.count(0, [a.address]), s.vault, "Unsettled");
    await rejectsWith(s.vault.count(0, [pend.address]), s.vault, "NotCountable"); // pending, not confirmed
    await rejectsWith(s.vault.count(0, [stranger.address]), s.vault, "NotCountable"); // no ticket
    await rejectsWith(s.vault.count(0, [b.address], { gasLimit: 100_000 }), s.vault, "LowGas");
    await s.tx(s.game.setPlay(ca, 2, true)); // settled in the game
    const r = await s.tx(s.vault.connect(stranger).count(0, [a.address, b.address]));
    assert.deepEqual(
      parseEvents(s.vault, r, "Counted").map((e: any) => [e.args.wallet, Number(e.args.scoreX2), e.args.played]),
      [[a.address, 10, true], [b.address, 6, true]],
    );
    await rejectsWith(s.vault.count(0, [a.address]), s.vault, "NotCountable"); // twice
    await s.tx(s.vault.count(0, [big.address]));
    const tb = await s.vault.ticketOf(0, big.address);
    assert.deepEqual([tb.counted, tb.played], [true, false], "unreadable list: counted, not played");
    let p = await s.vault.phase(0);
    assert.deepEqual([Number(p.p), Number(p.done), Number(p.total)], [3, 3, 4], "counting: 3 of 4");
    assert.deepEqual([...(await s.vault.uncounted(0))], [c.address]);
    await s.tx(s.vault.count(0, [c.address])); // c never played: counted, unranked
    assert.equal(await s.vault.counted(0, c.address), true);
    p = await s.vault.phase(0);
    assert.deepEqual([Number(p.p), Number(p.done), Number(p.total)], [3, 4, 4]);
  });

  it("finalize: rejects pending, uncounted, missing, duplicate, foreign and unplayed wallets, each wrong tie-break, out of order, twice", async function () {
    const s = await open();
    const [a, b, c, d, e, idle, late] = signers;
    for (const w of [a, b, c, d, e, idle, late]) await s.fund(w, 20n * TOKEN);
    // a: 20; b: 10 + radiant; c: 10 plain; d: 10 + scarred; e: like c, later ticket; idle: never fought
    for (const w of [a, b, c, d, e, idle]) await s.ticket(w);
    await add(s, a, EVO.none, 20);
    await add(s, b, EVO.radiant, 10);
    await add(s, c, EVO.plain, 10);
    await add(s, d, EVO.scarred, 10);
    await add(s, e, EVO.plain, 10);
    await add(s, idle, EVO.none, 0, 0);
    const pl = await s.buy(late);
    await setTime(conn, s.seasonEnd(0));
    const right = [a, b, c, e, d].map((w) => w.address);
    await rejectsWith(s.vault.finalize(1, []), s.vault, "SeasonNotEnded");
    await rejectsWith(s.vault.finalize(0, right), s.vault, "PendingTickets");
    await s.confirm(pl.id);
    await add(s, late, EVO.none, 1);
    await rejectsWith(s.vault.finalize(0, right), s.vault, "UncountedTickets");
    await s.countAll(0);
    const full = [...right, late.address];
    await rejectsWith(s.vault.finalize(0, right), s.vault, "WrongTicketCount"); // late missing
    await rejectsWith(s.vault.finalize(0, [...right, a.address]), s.vault, "WrongOrder"); // duplicate
    await rejectsWith(s.vault.finalize(0, [...right, stranger.address]), s.vault, "NotRanked"); // foreign
    await rejectsWith(s.vault.finalize(0, [...right, idle.address]), s.vault, "NotRanked"); // never played
    const w = (xs: any[]) => [...xs.map((x) => x.address), late.address];
    await rejectsWith(s.vault.finalize(0, w([b, a, c, e, d])), s.vault, "WrongOrder"); // score
    await rejectsWith(s.vault.finalize(0, w([a, c, b, e, d])), s.vault, "WrongOrder"); // radiant
    await rejectsWith(s.vault.finalize(0, w([a, b, c, d, e])), s.vault, "WrongOrder"); // scarred
    await rejectsWith(s.vault.finalize(0, w([a, b, e, c, d])), s.vault, "WrongOrder"); // ticket order
    assert.deepEqual(await s.rankingV2(0), full);
    await rejectsWith(s.vault.pay(0, 10), s.vault, "NotFinalized");
    await setTime(conn, s.seasonEnd(1));
    await rejectsWith(s.vault.finalize(1, []), s.vault, "PreviousSeasonOpen"); // season 0 has tickets: it blocks
    await s.tx(s.vault.connect(stranger).finalize(0, full));
    await rejectsWith(s.vault.finalize(0, full), s.vault, "SeasonFinalized");
    await rejectsWith(s.vault.count(0, [a.address]), s.vault, "SeasonFinalized");
    for (const [i, x] of full.entries()) assert.equal(Number(await s.vault.rankOf(0, x)), i + 1);
    assert.equal(Number(await s.vault.rankOf(0, idle.address)), 0);
    assert.deepEqual([...(await s.vault.rankedList(0))], full);
  });

  it("pay in pages: 10 played tickets, k = 5 paid 2 + 2 + 1; exact balances; treasury due; nothing twice; dust + 5% carried", async function () {
    const s = await open();
    const ws = signers.slice(0, 10);
    for (const w of ws) await s.fund(w, 20n * TOKEN);
    for (const [k, w] of ws.entries()) {
      await s.ticket(w);
      await add(s, w, EVO.plain, 10 + 3 * ((k * 7) % 10));
    }
    await setTime(conn, s.seasonEnd(0));
    await s.countAll(0);
    const ranked = await s.rankingV2(0);
    const pool = (await s.info(0)).pool;
    const ref = payoutEInt(10, pool, PRICE);
    const nextBefore = (await s.info(1)).pool;
    assert.equal(nextBefore, 10n * NEXT_SHARE);
    const before = await Promise.all(ranked.map((x) => s.balance(x)));
    const tBefore = await s.balance(treasury.address);
    const vBefore = await s.balance(await s.address);
    const rf = await s.tx(s.vault.connect(stranger).finalize(0, ranked));
    const fin = parseEvents(s.vault, rf, "Finalized")[0].args;
    assert.deepEqual([Number(fin.ranked), Number(fin.paidRanks), BigInt(fin.pool), BigInt(fin.dust)], [10, 5, pool, ref.dust]);
    assert.equal((await s.balance(treasury.address)) - tBefore, 10n * 1_000_000n, "treasury due paid at finalize");
    assert.equal((await s.info(1)).pool, nextBefore + ref.dust, "next season: 5% shares + dust");
    for (const [i, x] of ranked.entries()) assert.equal(BigInt(await s.vault.prizeOf(0, x)), ref.prizes[i]);
    assert.deepEqual([...(await s.vault.prizeTable(0)).prizes].map(BigInt), ref.prizes.slice(0, 5));

    const paid: any[] = [];
    for (const page of [2, 2, 1]) {
      const r = await s.tx(s.vault.connect(stranger).pay(0, page));
      paid.push(...parseEvents(s.vault, r, "PrizePaid").map((e: any) => [Number(e.args.rank), e.args.wallet, BigInt(e.args.amount)]));
    }
    assert.deepEqual(paid, ranked.slice(0, 5).map((x, i) => [i + 1, x, ref.prizes[i]]));
    await rejectsWith(s.vault.pay(0, 1), s.vault, "AllPaid");
    for (const [i, x] of ranked.entries()) assert.equal((await s.balance(x)) - before[i], ref.prizes[i], `rank ${i + 1}: exactly its prize`);
    const p = await s.vault.phase(0);
    assert.deepEqual([Number(p.p), Number(p.done), Number(p.total)], [4, 5, 5]);
    const total = ref.prizes.reduce((a, b) => a + b, 0n);
    assert.ok(total <= pool, "never more than the pool");
    const vAfter = await s.balance(await s.address);
    assert.equal(vBefore - vAfter, total + 10n * 1_000_000n);
    assert.equal(vAfter, (await s.info(1)).pool, "the vault holds exactly the carried pool");
  });

  it("idle tickets are not ranked: 20 played + 30 idle; only played ones are paid; idle money stays in the pool", async function () {
    const s = await open();
    const played = await wallets(20);
    const idle = await wallets(30);
    for (const w of [...played, ...idle]) {
      await s.fund(w, 20n * TOKEN);
      await s.ticket(w);
    }
    for (const [k, w] of played.entries()) await add(s, w, k % 3 ? EVO.plain : EVO.radiant, 4 + ((k * 11) % 20));
    for (const w of idle.slice(0, 10)) await add(s, w, EVO.none, 0, 0); // hatched, never fought
    await setTime(conn, s.seasonEnd(0));
    await s.countAll(0, 25);
    const i0 = await s.info(0);
    assert.deepEqual([i0.confirmed, i0.counted, i0.played], [50, 50, 20]);
    const pool = i0.pool;
    assert.equal(pool, 50n * 8_500_000n, "idle tickets' money is in the pool");
    const ref = payoutEInt(20, pool, PRICE);
    const ranked = await s.rankingV2(0);
    assert.equal(ranked.length, 20);
    const before = await Promise.all([...played, ...idle].map((w) => s.balance(w.address)));
    await s.tx(s.vault.finalize(0, ranked));
    while (Number((await s.vault.phase(0)).done) < 10) await s.tx(s.vault.pay(0, 4));
    for (const [i, w] of [...played, ...idle].entries()) {
      const rank = Number(await s.vault.rankOf(0, w.address));
      const gain = (await s.balance(w.address)) - before[i];
      assert.equal(gain, rank ? ref.prizes[rank - 1] : 0n, `${i < 20 ? "played" : "idle"} wallet ${i}`);
      if (i >= 20) assert.equal(rank, 0, "idle: unranked");
    }
    assert.ok(ref.prizes[0] > ref.prizes[9] && ref.prizes[9] >= PRICE, "every paid rank gets at least its ticket back");
    assert.equal((await s.info(1)).pool, 50n * NEXT_SHARE + ref.dust);
  });

  it("nobody played: the whole pool rolls over (plus the 5% shares); unconfirmed paid deposits stay in the vault", async function () {
    const s = await open();
    const [a, b] = signers;
    await s.fund(a, 20n * TOKEN);
    await s.fund(b, 20n * TOKEN);
    await s.ticket(a);
    await s.ticket(b);
    await add(s, a, EVO.none, 0, 0);
    await setTime(conn, s.seasonEnd(0));
    await s.countAll(0);
    const pool = (await s.info(0)).pool;
    await s.tx(s.vault.finalize(0, []));
    await rejectsWith(s.vault.pay(0, 5), s.vault, "AllPaid");
    assert.equal((await s.info(1)).pool, 2n * NEXT_SHARE + pool);
    const late = await s.buy(b); // season 1 ticket, paid, left unconfirmed
    assert.equal(late.season, 1);
    assert.equal(await s.balance(await s.address), (await s.info(1)).pool + PRICE, "carried pool + the unconfirmed paid ticket");
    await setTime(conn, s.seasonEnd(1));
    await rejectsWith(s.vault.finalize(1, []), s.vault, "PendingTickets");
  });
});
