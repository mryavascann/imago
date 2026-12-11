// SeasonVaultV2 empty seasons: `finalize` skips every earlier season that has no ticket (confirmed or pending),
// moves their pools into the finalized season's pool, and takes the reserve seed only for a season with a ranked
// ticket. Skipped seasons read as closed in every view; projections equal what finalize does; `nextToClose`
// names the season to close; the cost of skipping 400 empty seasons.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { mirrorGas } from "./helpers/cost.js";
import { parseEvents, rejectsWith } from "./helpers/game.js";
import { EVO, PRICE, setTime, TOKEN } from "./helpers/season.js";
import { deploySeasonV2, payoutEInt, type SeasonV2Driver } from "./helpers/season2.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const SEED = 30n * TOKEN;
const POOL_SHARE = (PRICE * 8_500n) / 10_000n;
const NEXT_SHARE = PRICE - POOL_SHARE - (PRICE * 1_000n) / 10_000n;
const FREE = 1;

describe("SeasonVaultV2: empty seasons are skipped", function () {
  this.timeout(900_000);
  let signers: any[];
  let treasury: any;
  let stranger: any;

  before(async function () {
    signers = await ethers.getSigners();
    treasury = signers[19];
    stranger = signers[18];
  });

  /** A vault with `reserve` funded and confirmed before genesis; time set to genesis unless `atGenesis` is false. */
  async function deploy(reserve: bigint, atGenesis = true): Promise<SeasonV2Driver> {
    const s = await deploySeasonV2(conn, treasury.address, { seedPerSeason: SEED, genesisIn: 500 });
    await s.fund(treasury, reserve + 100n * TOKEN);
    if (reserve > 0n) await s.confirm(s.depositEvent(await s.tx(s.vault.connect(treasury).fundReserve(reserve))).id);
    if (atGenesis) await setTime(conn, s.genesis);
    return s;
  }

  const play = (s: SeasonV2Driver, w: any, scoreX2: number) => s.tx(s.game.addPlayed(w.address, FREE, false, EVO.plain, scoreX2, 1));
  const reserveOf = async (s: SeasonV2Driver) => BigInt(await s.vault.reserve());
  const phaseOf = async (s: SeasonV2Driver, k: number) => {
    const p = await s.vault.phase(k);
    return [Number(p.p), Number(p.done), Number(p.total)];
  };
  const toClose = async (s: SeasonV2Driver) => {
    const r = await s.vault.nextToClose();
    return [r.any as boolean, Number(r.season)];
  };
  /** Stored pool of a season not closed yet whose previous season is closed (no carry): projected pool - seed. */
  const stored = async (s: SeasonV2Driver, k: number) => {
    assert.equal(BigInt(await s.vault.projectedCarry(k)), 0n);
    const i = await s.info(k);
    return i.pool - i.seed;
  };
  const table = async (s: SeasonV2Driver, k: number) => [...(await s.vault.prizeTable(k)).prizes].map(BigInt);
  /** Reverts with this custom error AND these arguments. */
  async function revertsWithArgs(p: Promise<any>, name: string, args: any[], vault: any) {
    const data = vault.interface.encodeErrorResult(name, args).slice(2).toLowerCase();
    await assert.rejects(p, (err: unknown) => JSON.stringify(err, Object.getOwnPropertyNames(err as object)).toLowerCase().includes(data), `expected ${name}(${args.join(", ")})`);
  }
  async function closeSkipped(s: SeasonV2Driver, k: number) {
    assert.deepEqual(await phaseOf(s, k), [4, 0, 0], `season ${k}: finalized phase, nothing to pay`);
    const i = await s.info(k);
    assert.deepEqual([i.finalized, i.pool, i.seed, i.ranked, i.confirmed, i.paidRanks], [true, 0n, 0n, 0, 0, 0], `season ${k}: reads as finalized`);
    assert.deepEqual(await table(s, k), []);
    assert.equal(BigInt(await s.vault.projectedSeed(k)), 0n);
  }

  it("seasons 1-3 empty, season 4 with tickets: finalize(4) directly; their pools land in season 4; one seed for 0 and one for 4", async function () {
    const s = await deploy(100n * TOKEN);
    const [a, b, c, d, e] = signers;
    for (const w of [a, b, c, d, e]) await s.fund(w, 50n * TOKEN);
    await s.ticket(a);
    await s.ticket(b);
    await play(s, a, 10);
    await play(s, b, 6);
    await setTime(conn, s.seasonEnd(0));
    await s.closeAll(0);
    assert.equal(await reserveOf(s), 70n * TOKEN, "season 0 took its seed");
    const pool1 = await stored(s, 1); // 5% of season 0's tickets + its dust
    assert.ok(pool1 >= 2n * NEXT_SHARE);
    await setTime(conn, s.seasonStart(2));
    await s.confirm((await s.sponsor(treasury, 7n * TOKEN)).id); // a confirmed sponsor deposit in empty season 2
    await setTime(conn, s.seasonStart(4));
    for (const w of [c, d, e]) await s.ticket(w);
    await play(s, c, 12);
    await play(s, d, 8);
    await play(s, e, 4);

    const carry = pool1 + 7n * TOKEN;
    assert.equal(BigInt(await s.vault.projectedCarry(4)), carry);
    assert.deepEqual(await Promise.all([1, 2, 3, 4].map(async (k) => BigInt(await s.vault.projectedSeed(k)))), [SEED, SEED, SEED, SEED], "no ticketed season before 4");
    const projected = await s.info(4);
    const P = 3n * POOL_SHARE + SEED + carry;
    assert.equal(projected.pool, P, "projected pool = stored + seed + carry");
    const ref = payoutEInt(3, P, PRICE);
    assert.deepEqual(await table(s, 4), ref.prizes.slice(0, 2));
    assert.deepEqual(await toClose(s), [false, 0], "season 4 is open, 1-3 are empty");

    await setTime(conn, s.seasonEnd(4));
    assert.deepEqual(await toClose(s), [true, 4]);
    await s.countAll(4);
    const ranked = await s.rankingV2(4);
    const r = await s.tx(s.vault.connect(stranger).finalize(4, ranked));
    const fin = parseEvents(s.vault, r, "Finalized")[0].args;
    assert.deepEqual(
      [Number(fin.season), Number(fin.ranked), Number(fin.paidRanks), BigInt(fin.pool), BigInt(fin.floor), BigInt(fin.dust)],
      [4, 3, 2, P, PRICE, ref.dust],
    );
    const seeded = parseEvents(s.vault, r, "Seeded");
    assert.deepEqual(seeded.map((x: any) => [Number(x.args.season), BigInt(x.args.amount), BigInt(x.args.reserveLeft)]), [[4, SEED, 40n * TOKEN]]);
    assert.equal(await reserveOf(s), 40n * TOKEN, "100 -> 70 (season 0) -> 40 (season 4); nothing for 1-3");
    assert.equal(Number(await s.vault.nextToFinalize()), 5);
    for (const k of [1, 2, 3]) await closeSkipped(s, k);
    const f4 = await s.info(4);
    assert.deepEqual([f4.finalized, f4.pool, f4.seed, f4.ranked], [true, P, SEED, 3]);
    assert.deepEqual(await table(s, 4), ref.prizes.slice(0, 2), "finalized prizes = projection");
    assert.deepEqual(await toClose(s), [false, 0]);

    await rejectsWith(s.vault.count(2, [a.address]), s.vault, "SeasonFinalized");
    await rejectsWith(s.vault.finalize(3, []), s.vault, "SeasonFinalized");
    await rejectsWith(s.vault.pay(2, 1), s.vault, "AllPaid");
    assert.equal(BigInt(await s.vault.prizeOf(2, a.address)), 0n);

    const before = await Promise.all(ranked.map((x) => s.balance(x)));
    await s.tx(s.vault.pay(4, 10));
    const gains = await Promise.all(ranked.map(async (x, i) => (await s.balance(x)) - before[i]));
    assert.deepEqual(gains, ref.prizes);
    assert.equal(gains.reduce((x, y) => x + y, 0n) + ref.dust, P, "prizes + dust = pool");
    const pool5 = await stored(s, 5);
    assert.equal(pool5, 3n * NEXT_SHARE + ref.dust);
    assert.equal(await s.balance(await s.address), (await reserveOf(s)) + pool5, "the vault holds the reserve and the carried pool");
  });

  it("a season with a confirmed or pending ticket blocks a later finalize with PreviousSeasonOpen(thatSeason)", async function () {
    const s = await deploy(0n);
    const [a, b, c, d, x] = signers;
    for (const w of [a, b, c, d, x]) await s.fund(w, 50n * TOKEN);
    await s.ticket(a);
    await play(s, a, 5);
    await setTime(conn, s.seasonStart(2));
    await s.ticket(b);
    await play(s, b, 5);
    await setTime(conn, s.seasonStart(3));
    await s.ticket(c);
    await play(s, c, 5);
    await setTime(conn, s.seasonEnd(3));
    assert.deepEqual(await toClose(s), [true, 0]);
    await revertsWithArgs(s.vault.finalize(3, [c.address]), "PreviousSeasonOpen", [0], s.vault);
    await s.closeAll(0);
    assert.deepEqual(await toClose(s), [true, 2]);
    await revertsWithArgs(s.vault.finalize(3, [c.address]), "PreviousSeasonOpen", [2], s.vault);
    await s.countAll(3); // counting a later season is allowed
    await s.closeAll(2); // skips 1
    await closeSkipped(s, 1);
    assert.deepEqual(await toClose(s), [true, 3]);
    await s.closeAll(3);
    assert.equal(Number(await s.vault.rankOf(3, c.address)), 1);
    assert.deepEqual(await toClose(s), [false, 0]);

    // a pending (unconfirmed) ticket blocks too
    await setTime(conn, s.seasonStart(5));
    const pend = await s.buy(d);
    await setTime(conn, s.seasonStart(6));
    await s.ticket(x);
    await play(s, x, 5);
    await setTime(conn, s.seasonEnd(6));
    assert.deepEqual(await toClose(s), [true, 5]);
    await s.countAll(6);
    await revertsWithArgs(s.vault.finalize(6, [x.address]), "PreviousSeasonOpen", [5], s.vault);
    await s.confirm(pend.id);
    await s.closeAll(5); // d never played: no ranked ticket; skips 4
    await closeSkipped(s, 4);
    assert.deepEqual(await toClose(s), [true, 6]);
    await s.closeAll(6);
    assert.deepEqual(await toClose(s), [false, 0]);
  });

  it("no seed without a ranked ticket: an empty season finalized by itself, and a season whose tickets never played", async function () {
    const s = await deploy(100n * TOKEN);
    const [a] = signers;
    await s.fund(a, 50n * TOKEN);
    await s.confirm((await s.sponsor(treasury, 7n * TOKEN)).id);
    await setTime(conn, s.seasonEnd(0));
    assert.deepEqual(await toClose(s), [false, 0], "an empty season needs no closing");
    const r0 = await s.tx(s.vault.finalize(0, [])); // still allowed
    assert.equal(parseEvents(s.vault, r0, "Seeded").length, 0);
    const f0 = parseEvents(s.vault, r0, "Finalized")[0].args;
    assert.deepEqual([BigInt(f0.pool), BigInt(f0.dust)], [7n * TOKEN, 7n * TOKEN]);
    assert.equal(await reserveOf(s), 100n * TOKEN);
    assert.equal((await s.info(0)).seed, 0n);
    assert.equal(await stored(s, 1), 7n * TOKEN, "the pool moved on");

    await s.ticket(a); // season 1: one ticket that never plays
    assert.equal(BigInt(await s.vault.projectedSeed(1)), SEED, "the projection assumes a ranked ticket");
    await setTime(conn, s.seasonEnd(1));
    await s.countAll(1);
    const r1 = await s.tx(s.vault.finalize(1, []));
    assert.equal(parseEvents(s.vault, r1, "Seeded").length, 0);
    const f1 = parseEvents(s.vault, r1, "Finalized")[0].args;
    assert.deepEqual([Number(f1.ranked), BigInt(f1.pool), BigInt(f1.dust)], [0, 7n * TOKEN + POOL_SHARE, 7n * TOKEN + POOL_SHARE]);
    assert.equal(await reserveOf(s), 100n * TOKEN);
    assert.equal((await s.info(1)).seed, 0n);
    assert.equal(await stored(s, 2), 7n * TOKEN + POOL_SHARE + NEXT_SHARE);
  });

  it("a sponsor deposit confirmed after its season was skipped lands in the open season", async function () {
    const s = await deploy(0n);
    const [a] = signers;
    await s.fund(a, 50n * TOKEN);
    const sp = await s.sponsor(treasury, 5n * TOKEN); // season 0, left pending: not a ticket, does not block
    await setTime(conn, s.seasonStart(2));
    await s.ticket(a);
    await play(s, a, 5);
    await setTime(conn, s.seasonEnd(2));
    await s.closeAll(2); // skips 0 and 1
    await closeSkipped(s, 0);
    await closeSkipped(s, 1);
    const pool3 = await stored(s, 3);
    await s.confirm(sp.id);
    assert.equal(await stored(s, 3), pool3 + 5n * TOKEN, "open season 3");
    assert.equal((await s.info(0)).pool, 0n);
  });

  it("projected seed, pool and prize table equal the finalized values (empty gaps, reserve 40 for three 30 seeds)", async function () {
    const s = await deploy(40n * TOKEN);
    const ws = signers.slice(0, 5);
    for (const w of ws) await s.fund(w, 50n * TOKEN);
    const [a, b, c, d, e] = ws;
    await s.ticket(a);
    await s.ticket(b);
    await play(s, a, 9);
    await play(s, b, 4);
    await setTime(conn, s.seasonStart(2)); // season 1 empty
    await s.ticket(c);
    await play(s, c, 3);
    await setTime(conn, s.seasonStart(3)); // season 3: no ticket, a sponsor deposit
    await s.confirm((await s.sponsor(treasury, 3n * TOKEN)).id);
    await setTime(conn, s.seasonStart(4));
    await s.ticket(d);
    await s.ticket(e);
    await play(s, d, 7);
    await play(s, e, 7);
    const seeds = await Promise.all([0, 1, 2, 3, 4].map(async (k) => BigInt(await s.vault.projectedSeed(k))));
    assert.deepEqual(seeds, [SEED, 10n * TOKEN, 10n * TOKEN, 0n, 0n], "30 for 0, the last 10 for 2, nothing for 4");
    await setTime(conn, s.seasonEnd(4));

    const expected: Record<number, { seed: bigint; reserveAfter: bigint }> = {
      0: { seed: SEED, reserveAfter: 10n * TOKEN },
      2: { seed: 10n * TOKEN, reserveAfter: 0n },
      4: { seed: 0n, reserveAfter: 0n },
    };
    for (const k of [0, 2, 4]) {
      const seed = BigInt(await s.vault.projectedSeed(k));
      const carry = BigInt(await s.vault.projectedCarry(k));
      const info = await s.info(k);
      const tab = await table(s, k);
      assert.equal(seed, expected[k].seed, `season ${k}: projected seed`);
      if (k === 4) assert.ok(carry >= NEXT_SHARE + 3n * TOKEN, "season 4 carries season 3's 5% share, dust and sponsor");
      await s.countAll(k);
      const r = await s.tx(s.vault.finalize(k, await s.rankingV2(k)));
      const fin = parseEvents(s.vault, r, "Finalized")[0].args;
      const after = await s.info(k);
      assert.deepEqual([after.finalized, after.seed, after.pool, BigInt(fin.pool)], [true, seed, info.pool, info.pool], `season ${k}: finalized = projection`);
      assert.deepEqual(await table(s, k), tab, `season ${k}: prize table = projection`);
      assert.equal(await reserveOf(s), expected[k].reserveAfter);
      await s.tx(s.vault.pay(k, 10));
    }
    await closeSkipped(s, 1);
    await closeSkipped(s, 3);
    assert.deepEqual(seeds.filter((x, k) => k % 2 === 0), [SEED, 10n * TOKEN, 0n], "the first projections held");
  });

  it("nextToClose: before genesis, open, ended, counting, finalized, empty gaps, a pending ticket", async function () {
    const s = await deploy(0n, false);
    const [a, b] = signers;
    for (const w of [a, b]) await s.fund(w, 50n * TOKEN);
    assert.deepEqual(await toClose(s), [false, 0], "before genesis");
    await setTime(conn, s.genesis);
    await s.ticket(a);
    await play(s, a, 5);
    await s.ticket(b);
    await play(s, b, 3);
    assert.deepEqual(await toClose(s), [false, 0], "season 0 open");
    await setTime(conn, s.seasonEnd(0));
    assert.deepEqual(await toClose(s), [true, 0], "ended");
    await s.tx(s.vault.count(0, [a.address]));
    assert.deepEqual(await toClose(s), [true, 0], "counting");
    await s.closeAll(0);
    assert.deepEqual(await toClose(s), [false, 0], "finalized");
    await setTime(conn, s.seasonStart(3));
    assert.deepEqual(await toClose(s), [false, 0], "seasons 1 and 2 empty");
    await s.buy(a); // pending in season 3
    assert.deepEqual(await toClose(s), [false, 0], "season 3 still open");
    await setTime(conn, s.seasonEnd(3));
    assert.deepEqual(await toClose(s), [true, 3], "a pending ticket needs closing");
  });

  it("gas: finalize skipping 400 empty seasons, each with a stored pool", async function () {
    const s = await deploy(100n * TOKEN);
    const [a, b] = signers;
    for (const w of [a, b]) await s.fund(w, 50n * TOKEN);
    await s.ticket(a);
    await play(s, a, 5);
    await setTime(conn, s.seasonEnd(0));
    await s.closeAll(0);
    const pool1 = await stored(s, 1);
    // worst case: every skipped season has a pool to move (seasons 2..400 get 1 unit each, written to storage:
    // `_seasons` is the first storage variable, `pool` the low 64 bits of a Season's first slot)
    const address = await s.address;
    const coder = ethers.AbiCoder.defaultAbiCoder();
    for (let k = 2; k <= 400; k++) {
      const slot = ethers.keccak256(coder.encode(["uint256", "uint256"], [k, 0]));
      await ethers.provider.send("hardhat_setStorageAt", [address, slot, ethers.zeroPadValue(ethers.toBeHex(1), 32)]);
    }
    await setTime(conn, s.seasonStart(401));
    await s.ticket(b);
    await play(s, b, 5);
    const carry = pool1 + 399n;
    assert.equal(BigInt(await s.vault.projectedCarry(401)), carry, "the storage writes landed in the pools");
    const viewGas = await ethers.provider.estimateGas({ to: address, data: s.vault.interface.encodeFunctionData("seasonInfo", [401]) });
    const closeGas = await ethers.provider.estimateGas({ to: address, data: s.vault.interface.encodeFunctionData("nextToClose", []) });
    await setTime(conn, s.seasonEnd(401));
    assert.deepEqual(await toClose(s), [true, 401]);
    await s.countAll(401);
    const r = await s.tx(s.vault.finalize(401, [b.address]));
    const fin = parseEvents(s.vault, r, "Finalized")[0].args;
    assert.equal(BigInt(fin.pool), POOL_SHARE + carry + SEED);
    const mirror = await mirrorGas(ethers, r.hash);
    const exec = Number(r.gasUsed) - mirror.gas;
    console.log(`      finalize skipping 400 empty seasons: ${Number(r.gasUsed).toLocaleString("en-US")} gas on the mock, ${exec.toLocaleString("en-US")} execution gas (mock - mirror)`);
    console.log(`      views with a 400-season gap: seasonInfo ${Number(viewGas).toLocaleString("en-US")} gas, nextToClose ${Number(closeGas).toLocaleString("en-US")} gas`);
    assert.ok(exec < 5_000_000);
    for (const k of [2, 200, 400]) await closeSkipped(s, k);
  });
});
