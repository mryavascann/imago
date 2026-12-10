// SeasonVault on the FHEVM mock network with MockGame (settable creatures) and MockCUSDT (ERC-7984 semantics).
//
// Tickets and sponsor deposits are pulled through the operator route and stay pending until the public proof of
// `paid = (transferred == amount)` is checked: no ticket and no pool money without a proven payment. Seasons are
// closed in order with a ranking that the vault re-checks against the game, and prizes are paid in the same
// transaction straight to the winners' encrypted balances.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { parseEvents, rejectsWith } from "./helpers/game.js";
import {
  CAREERS,
  deploySeason,
  EVO,
  FIRST_LENGTH,
  LENGTH,
  MAX_TICKETS,
  PRICE,
  prizes,
  SCAN,
  setTime,
  TICKET,
  TOKEN,
  type SeasonDriver,
} from "./helpers/season.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const coder = ethers.AbiCoder.defaultAbiCoder();
const FIRST = 0;
const FREE = 1;
const POOL_SHARE = (PRICE * 8_500n) / 10_000n;
const TREASURY_SHARE = (PRICE * 1_000n) / 10_000n;
const NEXT_SHARE = PRICE - POOL_SHARE - TREASURY_SHARE;

describe("SeasonVault: tickets, proofs, careers, closing and prizes", function () {
  this.timeout(600_000);
  let signers: any[];
  let treasury: any;
  let stranger: any;

  before(async function () {
    signers = await ethers.getSigners();
    treasury = signers[19];
    stranger = signers[18];
  });

  /** Fresh vault whose season 0 is open now. */
  async function open(opts: { maxTickets?: number } = {}): Promise<SeasonDriver> {
    const s = await deploySeason(conn, treasury.address, opts);
    await setTime(conn, s.genesis);
    return s;
  }

  async function add(s: SeasonDriver, owner: any, mode: number, seed: boolean, evo: number, scoreX2: number) {
    await s.tx(s.game.add(owner.address, mode, seed, evo, scoreX2));
    return Number(await s.game.creatureCount());
  }

  async function close(s: SeasonDriver, season: number, ranked?: string[]) {
    return s.tx(s.vault.connect(stranger).closeSeason(season, ranked ?? (await s.ranking(season))));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // 1. Paid ticket
  // ---------------------------------------------------------------------------------------------------------------

  it("a funded wallet with operator rights gets a confirmed ticket; 8.5 / 1 / 0.5 tokens; the vault holds the price", async function () {
    const s = await open();
    const [alice] = signers;
    await s.fund(alice, 25n * TOKEN);
    await add(s, alice, FIRST, false, EVO.none, 4); // hatched before the ticket: never counted
    const d = await s.buy(alice);
    assert.equal(d.season, 0);
    let t = await s.vault.ticketOf(0, alice.address);
    assert.equal(Number(t.state), TICKET.pending);
    assert.equal(Number(t.startIndex), 1, "startIndex = creatures hatched before the ticket");
    assert.equal(Number(t.depositId), d.id);
    assert.equal(t.paid, d.paid);
    assert.deepEqual([...(await s.vault.pendingDeposits(0))].map(Number), [d.id]);
    assert.equal((await s.info(0)).pending, 1);
    assert.equal(await s.balance(await s.address), PRICE, "the price arrived");
    assert.equal(await s.balance(alice.address), 15n * TOKEN);

    const c = await s.confirm(d.id, stranger);
    assert.equal(c.paid, true);
    t = await s.vault.ticketOf(0, alice.address);
    assert.equal(Number(t.state), TICKET.confirmed);
    assert.equal(Number(t.order), 1);
    assert.deepEqual([...(await s.vault.ticketList(0))], [alice.address]);
    assert.deepEqual([...(await s.vault.pendingDeposits(0))], []);
    const i = await s.info(0);
    assert.deepEqual([i.confirmed, i.pending, i.pool], [1, 0, 8_500_000n]);
    assert.equal(BigInt(await s.vault.treasuryDue()), 1_000_000n);
    assert.equal((await s.info(1)).pool, 500_000n, "5% to the next season");
    assert.equal(POOL_SHARE + TREASURY_SHARE + NEXT_SHARE, PRICE);
    assert.equal(await s.balance(await s.address), PRICE);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 2. No free ticket
  // ---------------------------------------------------------------------------------------------------------------

  it("no free ticket: an empty or short balance gives a false proof; confirm deletes the ticket and adds nothing", async function () {
    const s = await open();
    const [rich, short, never, noOp] = signers;
    await s.fund(rich, PRICE); // exactly the price: its ticket leaves it at an initialized zero balance
    await s.fund(short, PRICE - 1n);
    const dRich = await s.buy(rich);
    assert.equal(await s.balance(rich.address), 0n);
    const dShort = await s.buy(short); // does not revert
    assert.equal(await s.balance(short.address), PRICE - 1n, "nothing moved");
    assert.equal(await s.balance(await s.address), PRICE, "only the full payment arrived");
    const pShort = await s.proof(dShort.paid);
    assert.equal(pShort.value, false, "the proof says not paid");

    // forged cleartext (true) with the genuine proof, a tampered proof, a proof of another deposit: all revert
    await assert.rejects(s.vault.confirm(dShort.id, coder.encode(["bool"], [true]), pShort.proof));
    const tampered = pShort.proof.slice(0, -2) + (pShort.proof.endsWith("00") ? "01" : "00");
    await assert.rejects(s.vault.confirm(dShort.id, pShort.cleartexts, tampered));
    const pRich = await s.proof(dRich.paid);
    assert.equal(pRich.value, true);
    await assert.rejects(s.vault.confirm(dShort.id, pRich.cleartexts, pRich.proof));

    const before = await s.info(0);
    const r = await s.tx(s.vault.connect(stranger).confirm(dShort.id, pShort.cleartexts, pShort.proof));
    assert.equal(parseEvents(s.vault, r, "Resolved")[0].args.paid, false);
    assert.equal(Number((await s.vault.ticketOf(0, short.address)).state), TICKET.none, "ticket deleted");
    const after = await s.info(0);
    assert.deepEqual([after.pool, after.pending, after.confirmed], [before.pool, before.pending - 1, before.confirmed]);
    assert.equal((await s.info(1)).pool, 0n, "nothing for the next season");
    assert.equal(BigInt(await s.vault.treasuryDue()), 0n, "nothing for the treasury");
    await rejectsWith(s.vault.confirm(dShort.id, pShort.cleartexts, pShort.proof), s.vault, "UnknownDeposit"); // once

    await s.confirm(dRich.id);
    await rejectsWith(s.vault.confirm(dRich.id, pRich.cleartexts, pRich.proof), s.vault, "UnknownDeposit"); // once
    assert.deepEqual([...(await s.vault.ticketList(0))], [rich.address], "the unpaid wallet is not listed");
    await setTime(conn, s.seasonEnd(0));
    await rejectsWith(s.vault.closeSeason(0, [rich.address, short.address]), s.vault, "WrongTicketCount");
    await rejectsWith(s.vault.closeSeason(0, [short.address]), s.vault, "NotATicket");
    await close(s, 0, [rich.address]);

    // season 1: the rich wallet now holds exactly zero
    const dZero = await s.buy(rich);
    assert.equal(dZero.season, 1);
    assert.equal((await s.proof(dZero.paid)).value, false, "a zero balance pays nothing");
    const poolBefore = (await s.info(1)).pool;
    await s.confirm(dZero.id);
    assert.equal((await s.info(1)).pool, poolBefore);
    assert.deepEqual([...(await s.vault.ticketList(1))], []);

    // a wallet that never held the token: the transfer moves zero (OZ 0.5.3: success = (amount == 0)); its
    // pending ticket's proof is false and confirm deletes it
    await s.fund(never, 0n);
    const dNever = await s.buy(never);
    assert.equal(Number((await s.vault.ticketOf(1, never.address)).state), TICKET.pending);
    assert.equal((await s.proof(dNever.paid)).value, false, "no balance: not paid");
    const pool1 = (await s.info(1)).pool;
    await s.confirm(dNever.id);
    assert.equal(Number((await s.vault.ticketOf(1, never.address)).state), TICKET.none, "deleted");
    assert.deepEqual([...(await s.vault.ticketList(1))], []);
    assert.equal((await s.info(1)).pool, pool1);
    // without operator rights the vault refuses
    await s.fund(noOp, 20n * TOKEN, false);
    await rejectsWith(s.vault.connect(noOp).buyTicket(), s.vault, "NotOperator");
  });

  it("checks-effects-interactions: the ticket is already written when the token is called", async function () {
    const token = await ethers.deployContract("ProbeCUSDT");
    const game = await ethers.deployContract("MockGame");
    const [a] = signers;
    await (await game.add(a.address, FREE, false, EVO.none, 0)).wait();
    const genesis = Number((await ethers.provider.getBlock("latest")).timestamp) + 50;
    const vault = await ethers.deployContract("SeasonVault", [
      await game.getAddress(), await token.getAddress(), treasury.address, PRICE, CAREERS, genesis, FIRST_LENGTH, LENGTH, MAX_TICKETS,
    ]);
    await setTime(conn, genesis);
    await (await token.mint(a.address, 20n * TOKEN)).wait();
    await (await token.connect(a).setOperator(await vault.getAddress(), 2n ** 47n)).wait();
    await (await vault.connect(a).buyTicket()).wait();
    assert.deepEqual(
      [Number(await token.seenState()), Number(await token.seenOrder()), Number(await token.seenStartIndex())],
      [TICKET.pending, 1, 1],
      "state, order and startIndex were written before the transfer",
    );
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 3. One ticket per wallet, cap, season windows
  // ---------------------------------------------------------------------------------------------------------------

  it("one ticket per wallet and season; a rejected ticket can be bought again; the cap counts pending tickets", async function () {
    const s = await open({ maxTickets: 3 });
    const [a, b, c, d] = signers;
    for (const w of [a, b, c, d]) await s.fund(w, 30n * TOKEN);
    const pa = await s.buy(a);
    await rejectsWith(s.vault.connect(a).buyTicket(), s.vault, "AlreadyHasTicket"); // pending
    await s.confirm(pa.id);
    await rejectsWith(s.vault.connect(a).buyTicket(), s.vault, "AlreadyHasTicket"); // confirmed

    // a short wallet's ticket is rejected, which frees its slot; refilled, it buys again
    const short = signers[5];
    await s.fund(short, 1n * TOKEN);
    const ps = await s.buy(short); // pending: 2 of 3 slots taken
    await s.buy(b); // 3 of 3
    await rejectsWith(s.vault.connect(c).buyTicket(), s.vault, "SeasonFull");
    await s.confirm(ps.id); // rejected: frees a slot
    assert.equal(Number((await s.vault.ticketOf(0, short.address)).state), TICKET.none);
    await s.fund(short, 20n * TOKEN, false);
    const again = await s.buy(short);
    const t = await s.vault.ticketOf(0, short.address);
    assert.equal(Number(t.state), TICKET.pending);
    assert.equal(Number(t.depositId), again.id);
    assert.equal((await s.proof(again.paid)).value, true, "paid this time");
    await rejectsWith(s.vault.connect(c).buyTicket(), s.vault, "SeasonFull");
    void d;
  });

  it("nothing opens before genesis; season 0 is short, the next ones are long; indices follow the clock", async function () {
    const s = await deploySeason(conn, treasury.address, { genesisIn: 1_000 });
    const [a] = signers;
    await s.fund(a, 100n * TOKEN);
    const cur = await s.vault.currentSeason();
    assert.equal(cur.open, false, "before genesis");
    await rejectsWith(s.vault.connect(a).buyTicket(), s.vault, "NoOpenSeason");
    await rejectsWith(s.vault.connect(a).sponsor(TOKEN), s.vault, "NoOpenSeason");

    const g = s.genesis;
    const at = async (t: number) => {
      const r = await s.vault.seasonAt(t);
      return r.open ? Number(r.season) : -1;
    };
    assert.equal(await at(g - 1), -1);
    assert.equal(await at(g), 0);
    assert.equal(await at(g + FIRST_LENGTH - 1), 0);
    assert.equal(await at(g + FIRST_LENGTH), 1);
    assert.equal(await at(g + FIRST_LENGTH + LENGTH - 1), 1);
    assert.equal(await at(g + FIRST_LENGTH + LENGTH), 2);
    assert.equal(await at(g + FIRST_LENGTH + 5 * LENGTH + 7), 6);
    for (const k of [0, 1, 2, 7]) {
      const w = await s.vault.seasonWindow(k);
      assert.deepEqual([Number(w.start), Number(w.end)], [s.seasonStart(k), s.seasonEnd(k)], `window ${k}`);
    }

    await setTime(conn, g + FIRST_LENGTH - 10);
    assert.equal((await s.buy(a)).season, 0);
    await setTime(conn, g + FIRST_LENGTH);
    const c1 = await s.vault.currentSeason();
    assert.deepEqual([c1.open, Number(c1.season), Number(c1.start), Number(c1.end)], [true, 1, g + FIRST_LENGTH, g + FIRST_LENGTH + LENGTH]);
    assert.equal((await s.buy(a)).season, 1, "a new season: a new ticket");
    await setTime(conn, g + FIRST_LENGTH + LENGTH + 5);
    assert.equal((await s.buy(a)).season, 2);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 4. Counted careers
  // ---------------------------------------------------------------------------------------------------------------

  it("counted careers: free-mode non-seed creatures hatched after the ticket, at most `careers`, within SCAN", async function () {
    const s = await open();
    const [a, b, c] = signers;
    for (const w of [a, b, c]) await s.fund(w, 20n * TOKEN);
    const before = await add(s, a, FREE, false, EVO.radiant, 50); // before the ticket
    await s.ticket(a);
    const first = await add(s, a, FIRST, false, EVO.radiant, 40); // first game: skipped
    const seed = await add(s, a, FREE, true, EVO.none, 30); // seed: skipped
    const x = await add(s, a, FREE, false, EVO.radiant, 9);
    const y = await add(s, a, FREE, false, EVO.scarred, -2);
    const z = await add(s, a, FREE, false, EVO.none, 6); // unfinished: counts as it stands
    const w4 = await add(s, a, FREE, false, EVO.radiant, 100); // fourth: over `careers`
    void [before, first, seed, w4];
    let st = await s.standing(0, a.address);
    assert.deepEqual(st, { scoreX2: 13, radiant: 1, scarred: 1, counted: [x, y, z] });
    await s.tx(s.game.setScore(z, EVO.radiant, 16)); // it played on
    st = await s.standing(0, a.address);
    assert.deepEqual(st, { scoreX2: 23, radiant: 2, scarred: 1, counted: [x, y, z] });

    // SCAN: b's first SCAN creatures after the ticket are first-game / seeds; the next free one is out of reach
    await s.ticket(b);
    await s.tx(s.game.addMany(b.address, FIRST, false, EVO.none, 10, SCAN - 1));
    const last = await add(s, b, FREE, false, EVO.plain, 8); // index SCAN-1: inside
    const out = await add(s, b, FREE, false, EVO.plain, 8); // index SCAN: outside
    void out;
    assert.deepEqual(await s.standing(0, b.address), { scoreX2: 8, radiant: 0, scarred: 0, counted: [last] });

    // no ticket: no standing; a ticket with nothing played yet: zero
    await rejectsWith(s.vault.standing(0, c.address), s.vault, "NoTicket");
    await s.ticket(c);
    assert.deepEqual(await s.standing(0, c.address), { scoreX2: 0, radiant: 0, scarred: 0, counted: [] });
    assert.equal(Number(await s.vault.SCAN()), CAREERS + 5);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 5. Closing
  // ---------------------------------------------------------------------------------------------------------------

  it("closeSeason rejects: before the end, with a pending ticket, missing / duplicate / foreign wallets, wrong order at each tie-break level", async function () {
    const s = await open();
    const [a, b, c, d, e, f] = signers;
    for (const w of [a, b, c, d, e, f]) await s.fund(w, 20n * TOKEN);
    // a: 20, b: 10 + 1 radiant, c: 10 + 0 radiant, d: 10 + 0 radiant + 1 scarred, e: same as c but later ticket
    for (const w of [a, b, c, d, e]) await s.ticket(w);
    await add(s, a, FREE, false, EVO.none, 20);
    await add(s, b, FREE, false, EVO.radiant, 10);
    await add(s, c, FREE, false, EVO.plain, 10);
    await add(s, d, FREE, false, EVO.scarred, 10);
    await add(s, e, FREE, false, EVO.plain, 10);
    const right = [a, b, c, e, d].map((w) => w.address);
    assert.deepEqual(await s.ranking(0), right);

    await rejectsWith(s.vault.closeSeason(0, right), s.vault, "SeasonNotEnded");
    const pf = await s.buy(f); // pending ticket
    await setTime(conn, s.seasonEnd(0));
    await rejectsWith(s.vault.closeSeason(1, []), s.vault, "SeasonNotEnded");
    await rejectsWith(s.vault.closeSeason(0, right), s.vault, "PendingTickets");
    await s.confirm(pf.id);
    await add(s, f, FREE, false, EVO.none, 1);
    const full = [...right, f.address];

    await rejectsWith(s.vault.closeSeason(0, right), s.vault, "WrongTicketCount"); // f missing
    await rejectsWith(s.vault.closeSeason(0, [...right, a.address]), s.vault, "WrongOrder"); // duplicate
    await rejectsWith(s.vault.closeSeason(0, [...right, stranger.address]), s.vault, "NotATicket"); // foreign
    await rejectsWith(s.vault.closeSeason(0, [b, a, c, e, d, f].map((w) => w.address)), s.vault, "WrongOrder"); // score
    await rejectsWith(s.vault.closeSeason(0, [a, c, b, e, d, f].map((w) => w.address)), s.vault, "WrongOrder"); // radiant
    await rejectsWith(s.vault.closeSeason(0, [a, b, c, d, e, f].map((w) => w.address)), s.vault, "WrongOrder"); // scarred
    await rejectsWith(s.vault.closeSeason(0, [a, b, e, c, d, f].map((w) => w.address)), s.vault, "WrongOrder"); // ticket order
    await rejectsWith(s.vault.closeSeason(1, []), s.vault, "SeasonNotEnded");
    await close(s, 0, full);
    await rejectsWith(s.vault.closeSeason(0, full), s.vault, "SeasonAlreadyClosed");
  });

  it("a wallet whose creature list is too long to read counts as no careers; the season still closes", async function () {
    const s = await open();
    const [a, big] = signers;
    await s.fund(a, 20n * TOKEN);
    await s.fund(big, 20n * TOKEN);
    await add(s, big, FREE, false, EVO.none, 0);
    await s.tx(s.game.pad(big.address, 400)); // far over what LIST_GAS can return
    await s.ticket(big);
    await s.ticket(a);
    await add(s, big, FREE, false, EVO.radiant, 90); // would win if it could be read
    await add(s, a, FREE, false, EVO.none, 4);
    assert.deepEqual(await s.standing(0, big.address), { scoreX2: 0, radiant: 0, scarred: 0, counted: [] });
    assert.equal((await s.standing(0, a.address)).scoreX2, 4);
    await setTime(conn, s.seasonEnd(0));
    await rejectsWith(s.vault.closeSeason(0, [big.address, a.address]), s.vault, "WrongOrder");
    await close(s, 0, [a.address, big.address]);
    assert.deepEqual([...(await s.vault.winners(0))].map((p: any) => p.wallet), [a.address, big.address]);
  });

  it("a close sent with too little gas for the list read reverts (LowGas) instead of mis-ranking", async function () {
    const s = await open();
    const [a, b] = signers;
    for (const w of [a, b]) await s.fund(w, 20n * TOKEN);
    await s.ticket(a);
    await s.ticket(b);
    await add(s, a, FREE, false, EVO.none, 8);
    await setTime(conn, s.seasonEnd(0));
    const ranked = [a.address, b.address];
    const needed = Number(await s.vault.LIST_GAS_NEEDED());
    await rejectsWith(s.vault.closeSeason(0, ranked, { gasLimit: 120_000 }), s.vault, "LowGas");
    // enough for the first list read but not for the second one
    const est = Number(await s.vault.closeSeason.estimateGas(0, ranked));
    assert.ok(est > needed);
    await assert.rejects(s.vault.closeSeason(0, ranked, { gasLimit: needed + 60_000 }));
    assert.equal((await s.info(0)).closed, false);
    await close(s, 0, ranked);
  });

  /** Plays one season with `n` paid tickets (distinct scores), closes it and checks every payment. */
  async function season(n: number, sponsorAmount = 0n) {
    const s = await open();
    const wallets = signers.slice(0, n);
    for (const w of wallets) await s.fund(w, 20n * TOKEN);
    if (sponsorAmount > 0n) {
      await s.fund(stranger, sponsorAmount);
      const sp = await s.sponsor(stranger, sponsorAmount);
      await s.confirm(sp.id);
    }
    for (const [k, w] of wallets.entries()) {
      await s.ticket(w);
      await add(s, w, FREE, false, EVO.plain, 10 + 7 * ((k * 3) % n)); // distinct scores, shuffled
    }
    const pool = (await s.info(0)).pool;
    assert.equal(pool, sponsorAmount + BigInt(n) * POOL_SHARE);
    const nextBefore = (await s.info(1)).pool;
    assert.equal(nextBefore, BigInt(n) * NEXT_SHARE);
    const due = BigInt(await s.vault.treasuryDue());
    assert.equal(due, BigInt(n) * TREASURY_SHARE);
    await setTime(conn, s.seasonEnd(0));
    const ranked = await s.ranking(0);
    const before = await Promise.all(ranked.map((w) => s.balance(w)));
    const tBefore = await s.balance(treasury.address);
    const vBefore = await s.balance(await s.address);
    const r = await close(s, 0, ranked);

    const expect = prizes(pool, n);
    const paid = expect.reduce((x, y) => x + y, 0n);
    assert.ok(paid <= pool, "the total paid never exceeds the pool");
    for (const [i, w] of ranked.entries()) {
      const gain = (await s.balance(w)) - before[i];
      assert.equal(gain, expect[i] ?? 0n, `rank ${i + 1} gets exactly its prize`);
    }
    assert.equal((await s.balance(treasury.address)) - tBefore, due, "the treasury receives its due");
    assert.equal(BigInt(await s.vault.treasuryDue()), 0n);
    const i0 = await s.info(0);
    assert.equal(i0.closed, true);
    assert.equal((await s.info(1)).pool, nextBefore + pool - paid, "remainder + 5% carried to the next season");
    const events = parseEvents(s.vault, r, "PrizePaid").map((e: any) => [Number(e.args.season), Number(e.args.rank), e.args.wallet, BigInt(e.args.amount)]);
    assert.deepEqual(events, expect.map((a, i) => [0, i + 1, ranked[i], a]));
    const win = await s.vault.winners(0);
    assert.deepEqual([...win].map((p: any) => [p.wallet, BigInt(p.amount)]), expect.map((a, i) => [ranked[i], a]));
    // the vault's balance equals what it still owes: the carried pool (no unconfirmed paid deposit here)
    const vAfter = await s.balance(await s.address);
    assert.equal(vBefore - vAfter, paid + due);
    assert.equal(vAfter, (await s.info(1)).pool);
    return { s, pool, expect };
  }

  it("prizes for 1 ticket (100%)", async function () {
    const { expect, pool } = await season(1);
    assert.deepEqual(expect, [pool]);
  });

  it("prizes for 2 tickets (65 / 35)", async function () {
    await season(2);
  });

  it("prizes for 3 tickets (50 / 30 / 20), with a sponsor that makes the split round down", async function () {
    const { pool, expect } = await season(3, 1_000_003n);
    assert.ok(pool - expect.reduce((x, y) => x + y, 0n) > 0n, "a rounding remainder exists");
  });

  it("prizes for 5 tickets: top three paid, the rest carried", async function () {
    await season(5);
  });

  it("an empty season rolls its whole pool over; seasons close in order; an unconfirmed paid deposit stays in the vault", async function () {
    const s = await open();
    const [a, b] = signers;
    await s.fund(a, 30n * TOKEN);
    await s.fund(b, 30n * TOKEN);
    await s.ticket(a); // season 0: one ticket
    await setTime(conn, s.seasonEnd(0) + 1);
    const late = await s.sponsor(b, 2n * TOKEN); // season 1 sponsor, left pending through season 1's close
    assert.equal(late.season, 1);
    await setTime(conn, s.seasonEnd(1));
    await rejectsWith(s.vault.closeSeason(1, []), s.vault, "PreviousSeasonOpen");
    await close(s, 0);
    const carried1 = (await s.info(1)).pool;
    assert.equal(carried1, NEXT_SHARE, "season 0's 5%");
    await close(s, 1, []); // no tickets: everything rolls over (the pending sponsor does not block)
    assert.equal((await s.info(1)).closed, true);
    assert.equal((await s.info(2)).pool, carried1);
    assert.deepEqual([...(await s.vault.winners(1))], []);
    // the vault holds the carried pool plus the paid-but-unconfirmed sponsor deposit
    assert.equal(await s.balance(await s.address), (await s.info(2)).pool + 2n * TOKEN);
    // confirming it now: its season is closed, so it lands in the currently open season (2)
    await s.confirm(late.id);
    assert.equal((await s.info(2)).pool, carried1 + 2n * TOKEN);
    assert.equal(await s.balance(await s.address), (await s.info(2)).pool);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 6. Sponsor
  // ---------------------------------------------------------------------------------------------------------------

  it("sponsor: a paid amount lands in the pool in full; an unpaid one is deleted", async function () {
    const s = await open();
    const [a, b] = signers;
    await s.fund(a, 7n * TOKEN);
    await s.fund(b, 1n * TOKEN);
    await rejectsWith(s.vault.connect(a).sponsor(0), s.vault, "ZeroAmount");
    const ok = await s.sponsor(a, 7n * TOKEN);
    const no = await s.sponsor(b, 2n * TOKEN);
    assert.deepEqual([...(await s.vault.pendingDeposits(0))].map(Number), [ok.id, no.id]);
    assert.equal((await s.info(0)).pending, 0, "sponsor deposits are not tickets");
    await s.confirm(no.id);
    await s.confirm(ok.id);
    assert.deepEqual([...(await s.vault.pendingDeposits(0))], []);
    assert.equal((await s.info(0)).pool, 7n * TOKEN, "100% to the pool");
    assert.equal((await s.info(1)).pool, 0n);
    assert.equal(BigInt(await s.vault.treasuryDue()), 0n);
    await rejectsWith(s.vault.getDeposit(no.id), s.vault, "UnknownDeposit");
    assert.equal(await s.balance(await s.address), 7n * TOKEN);
  });

  it("parameters are readable; MAX_TICKETS default", async function () {
    const s = await deploySeason(conn, treasury.address);
    assert.equal(BigInt(await s.vault.price()), PRICE);
    assert.equal(Number(await s.vault.careers()), CAREERS);
    assert.equal(Number(await s.vault.maxTickets()), MAX_TICKETS);
    assert.equal(Number(await s.vault.genesis()), s.genesis);
    assert.equal(Number(await s.vault.firstLength()), FIRST_LENGTH);
    assert.equal(Number(await s.vault.length()), LENGTH);
    assert.equal(await s.vault.treasury(), treasury.address);
    assert.deepEqual(
      [Number(await s.vault.POOL_BPS()), Number(await s.vault.TREASURY_BPS()), Number(await s.vault.NEXT_BPS())],
      [8_500, 1_000, 500],
    );
  });
});
