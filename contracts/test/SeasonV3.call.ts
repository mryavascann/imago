// SeasonVaultV3's one-transaction ticket: `token.confidentialTransferAndCall(vault, encrypted amount, proof, "")`
// with the vault's `onConfidentialTransferReceived` hook, on MockCUSDTCall (the deployed cUSDTMock's
// transfer-and-call, ported line by line). Happy path, short balances, wrong amounts (refunded by the token), callers
// other than the season token, one ticket per season, the cap, the clock, both routes in one season, and the
// closing equal to V2's for the same inputs.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { parseEvents, rejectsWith } from "./helpers/game.js";
import { EVO, FIRST_LENGTH, LENGTH, PRICE, setTime, TICKET, TOKEN } from "./helpers/season.js";
import { deploySeasonV2, deploySeasonV3, type SeasonV2Driver, type SeasonV3Driver } from "./helpers/season3.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const FREE = 1;
const HOUR = 3_600;

describe("SeasonVaultV3: the one-transaction ticket (transfer-and-call)", function () {
  this.timeout(900_000);
  let signers: any[];
  let treasury: any;
  let stranger: any;

  before(async function () {
    signers = await ethers.getSigners();
    treasury = signers[19];
    stranger = signers[18];
  });

  async function open(opts: { maxTickets?: number; seedPerSeason?: bigint } = {}): Promise<SeasonV3Driver> {
    const s = await deploySeasonV3(conn, treasury.address, opts);
    await setTime(conn, s.genesis);
    return s;
  }

  /** Mints without operator rights: the callback route needs none. */
  const mint = (s: SeasonV3Driver, w: any, amount: bigint) => s.tx(s.token.mint(w.address, amount));

  it("happy path: one player transaction files a pending ticket like buyTicket; confirm splits 8.5 / 1 / 0.5", async function () {
    const s = await open();
    const [a, b] = signers;
    await mint(s, a, 25n * TOKEN);
    await s.fund(b, 25n * TOKEN); // operator route, for comparison
    await s.tx(s.game.add(a.address, FREE, false, EVO.none, 0)); // one creature before the ticket: startIndex 1
    assert.equal(await s.token.isOperator(a.address, await s.address), false, "no operator rights needed");
    const r = await s.tx(s.callTx(a, PRICE));
    const e = parseEvents(s.vault, r, "Deposited");
    assert.equal(e.length, 1);
    const ev = e[0].args;
    assert.deepEqual(
      [Number(ev.depositId), Number(ev.season), ev.from, BigInt(ev.amount), Number(ev.kind), Number(ev.order), Number(ev.startIndex)],
      [1, 0, a.address, PRICE, 1, 1, 1],
    );
    const t = await s.vault.ticketOf(0, a.address);
    assert.deepEqual([Number(t.state), Number(t.order), Number(t.startIndex), Number(t.depositId)], [TICKET.pending, 1, 1, 1]);
    assert.equal(t.paid, ev.paid, "the ticket and the event carry the same handle");
    assert.equal((await s.vault.getDeposit(1)).paid, ev.paid);
    assert.equal(await s.balance(await s.address), PRICE, "the vault holds the price");
    assert.equal(await s.balance(a.address), 15n * TOKEN);
    assert.equal((await s.info(0)).pending, 1);
    const c = await s.confirm(1, stranger);
    assert.equal(c.paid, true);
    const t2 = await s.vault.ticketOf(0, a.address);
    assert.equal(Number(t2.state), TICKET.confirmed);
    assert.deepEqual([...(await s.vault.ticketList(0))], [a.address]);
    assert.equal((await s.info(0)).pool, 8_500_000n);
    assert.equal(BigInt(await s.vault.treasuryDue()), 1_000_000n);
    assert.equal((await s.info(1)).pool, 500_000n);
    // the operator route still works next to it
    const d = await s.buy(b);
    assert.equal(d.id, 2);
    await s.confirm(d.id);
    assert.equal((await s.info(0)).confirmed, 2);
    assert.equal(await s.balance(await s.address), 2n * PRICE);
  });

  it("too little balance: no ticket after confirm, nothing kept, the wallet may buy again", async function () {
    const s = await open();
    const [short, never] = signers;
    await mint(s, short, PRICE - 1n);
    const dShort = await s.buyCall(short, PRICE); // moves zero: the token's transfer is "up to"
    const dNever = await s.buyCall(never, PRICE); // a wallet that never held the token
    assert.equal(await s.balance(await s.address), 0n, "nothing arrived");
    assert.equal(await s.balance(short.address), PRICE - 1n, "nothing taken");
    assert.equal(await s.balance(never.address), 0n);
    for (const d of [dShort, dNever]) assert.equal((await s.proof(d.paid)).value, false);
    assert.equal((await s.info(0)).pending, 2, "pending until confirm, like buyTicket");
    await s.confirm(dShort.id);
    await s.confirm(dNever.id);
    for (const w of [short, never]) assert.equal(Number((await s.vault.ticketOf(0, w.address)).state), TICKET.none);
    assert.deepEqual([...(await s.vault.ticketList(0))], []);
    const i = await s.info(0);
    assert.deepEqual([i.pending, i.confirmed, i.pool], [0, 0, 0n]);
    assert.equal(BigInt(await s.vault.treasuryDue()), 0n);
    await mint(s, short, 1n);
    await s.ticketCall(short, PRICE);
    assert.equal(await s.balance(short.address), 0n);
    assert.equal(await s.balance(await s.address), PRICE);
  });

  it("wrong amount: less or more than the price is sent back whole by the token; no ticket after confirm", async function () {
    const s = await open();
    const [less, more, zero] = signers;
    for (const w of [less, more, zero]) await mint(s, w, 50n * TOKEN);
    const dLess = await s.buyCall(less, PRICE - 1n);
    const dMore = await s.buyCall(more, PRICE + 1n);
    const dZero = await s.buyCall(zero, 0n);
    assert.equal(await s.balance(await s.address), 0n, "every wrong amount was refunded");
    for (const w of [less, more, zero]) assert.equal(await s.balance(w.address), 50n * TOKEN);
    for (const d of [dLess, dMore, dZero]) {
      assert.equal((await s.proof(d.paid)).value, false);
      await s.confirm(d.id);
    }
    for (const w of [less, more, zero]) assert.equal(Number((await s.vault.ticketOf(0, w.address)).state), TICKET.none);
    assert.equal((await s.info(0)).pool, 0n);
    await s.ticketCall(more, PRICE); // the exact price now
    assert.equal(await s.balance(more.address), 40n * TOKEN);
  });

  it("only the season token may call the hook: a direct call and another token revert, nothing moves", async function () {
    const s = await open();
    const [a] = signers;
    await mint(s, a, 30n * TOKEN);
    await rejectsWith(
      s.vault.connect(a).onConfidentialTransferReceived(a.address, a.address, ethers.ZeroHash, "0x"),
      s.vault,
      "NotToken",
    );
    const other = await ethers.deployContract("MockCUSDTCall");
    await s.tx(other.mint(a.address, 30n * TOKEN));
    await rejectsWith(s.callTx(a, PRICE, undefined, other), s.vault, "NotToken"); // bubbled up by the other token
    assert.equal(BigInt(await other.confidentialBalanceOf(await s.address)), 0n, "the other token moved nothing to the vault");
    assert.equal(Number((await s.vault.ticketOf(0, a.address)).state), TICKET.none);
    assert.equal(Number(await s.vault.depositCount()), 0);
    // the season token can still sell the ticket
    await s.ticketCall(a);
  });

  it("an operator's transfer-from-and-call files the ticket for the holder whose tokens moved", async function () {
    const s = await open();
    const [holder, op] = signers;
    await mint(s, holder, 20n * TOKEN);
    await s.tx(s.token.connect(holder).setOperator(op.address, 2n ** 47n));
    // a handle `op` may use that holds exactly the price: its own balance
    await mint(s, op, PRICE);
    const h = await s.token.confidentialBalanceOf(op.address);
    const r = await s.tx(s.token.connect(op).confidentialTransferFromAndCall(holder.address, await s.address, h, "0x"));
    const d = s.depositEvent(r);
    assert.equal((await s.vault.getDeposit(d.id)).from, holder.address);
    assert.equal(Number((await s.vault.ticketOf(0, holder.address)).state), TICKET.pending);
    assert.equal(Number((await s.vault.ticketOf(0, op.address)).state), TICKET.none);
    assert.equal(await s.balance(holder.address), 10n * TOKEN);
    assert.equal(await s.balance(op.address), PRICE, "the operator paid nothing");
    await s.confirm(d.id);
    assert.deepEqual([...(await s.vault.ticketList(0))], [holder.address]);
  });

  it("one ticket per wallet and season, across both routes", async function () {
    const s = await open();
    const [a, b, c] = signers;
    for (const w of [a, b, c]) await s.fund(w, 50n * TOKEN);
    await s.buyCall(a);
    await rejectsWith(s.callTx(a, PRICE), s.vault, "AlreadyHasTicket"); // pending
    await rejectsWith(s.vault.connect(a).buyTicket(), s.vault, "AlreadyHasTicket");
    await s.confirm(1);
    await rejectsWith(s.callTx(a, PRICE), s.vault, "AlreadyHasTicket"); // confirmed
    await s.buy(b);
    await rejectsWith(s.callTx(b, PRICE), s.vault, "AlreadyHasTicket"); // operator ticket first
    assert.equal(await s.balance(a.address), 40n * TOKEN, "the refused calls reverted whole: nothing moved");
    assert.equal(await s.balance(b.address), 40n * TOKEN);
    // next season: a new ticket
    await setTime(conn, s.seasonEnd(0));
    const d = await s.buyCall(a);
    assert.equal(d.season, 1);
  });

  it("the cap counts pending tickets of both routes; a refused one reverts whole", async function () {
    const s = await open({ maxTickets: 2 });
    const [a, b, c] = signers;
    for (const w of [a, b, c]) await s.fund(w, 30n * TOKEN);
    await s.buyCall(a);
    await s.buy(b);
    await rejectsWith(s.callTx(c, PRICE), s.vault, "SeasonFull");
    await rejectsWith(s.vault.connect(c).buyTicket(), s.vault, "SeasonFull");
    assert.equal(await s.balance(c.address), 30n * TOKEN);
    assert.equal(await s.balance(await s.address), 2n * PRICE);
  });

  it("genesis on a round hour: nothing before it; seasons start and end on round hours", async function () {
    const t0 = Number((await ethers.provider.getBlock("latest")).timestamp);
    const genesis = (Math.floor(t0 / HOUR) + 2) * HOUR; // a round hour (e.g. 14:00 UTC)
    const s = await deploySeasonV3(conn, treasury.address, { genesis });
    assert.equal(Number(await s.vault.genesis()), genesis);
    const [a, b, c] = signers;
    for (const w of [a, b, c]) await mint(s, w, 50n * TOKEN);
    await rejectsWith(s.callTx(a, PRICE), s.vault, "NoOpenSeason");
    await rejectsWith(s.callTx(a, PRICE, undefined, undefined, genesis - 1), s.vault, "NoOpenSeason"); // its block at genesis - 1
    assert.equal(await s.balance(a.address), 50n * TOKEN);
    const dep = (r: any) => s.depositEvent(r);
    const w0 = await s.vault.seasonWindow(0);
    const w1 = await s.vault.seasonWindow(1);
    assert.deepEqual([Number(w0.start), Number(w0.end), Number(w1.start), Number(w1.end)], [genesis, genesis + FIRST_LENGTH, genesis + FIRST_LENGTH, genesis + FIRST_LENGTH + LENGTH]);
    for (const x of [w0.start, w0.end, w1.end]) assert.equal(Number(x) % HOUR, 0, "round hour");
    assert.equal(dep(await s.tx(s.callTx(a, PRICE, undefined, undefined, genesis))).season, 0, "genesis itself is open");
    assert.equal(dep(await s.tx(s.callTx(b, PRICE, undefined, undefined, genesis + FIRST_LENGTH - 1))).season, 0, "the last second of season 0");
    assert.equal(dep(await s.tx(s.callTx(c, PRICE, undefined, undefined, genesis + FIRST_LENGTH))).season, 1, "the round hour opens season 1");
  });

  it("both routes in one season close exactly like V2 with the same inputs: standings, ranking, prizes, treasury, carry", async function () {
    const seed = 20n * TOKEN;
    const v2 = await deploySeasonV2(conn, treasury.address, { seedPerSeason: seed, genesisIn: 500 });
    const v3 = await deploySeasonV3(conn, treasury.address, { seedPerSeason: seed, genesis: v2.genesis });
    const players = signers.slice(0, 9);
    const scores = [10, 6, 6, -2, 14, 0, 6, 3, 8];
    const evos = [EVO.plain, EVO.radiant, EVO.plain, EVO.scarred, EVO.plain, EVO.plain, EVO.scarred, EVO.plain, EVO.radiant];
    const battles = [2, 1, 1, 1, 3, 0, 1, 1, 2]; // player 5 never fights: unranked
    for (const s of [v2, v3] as (SeasonV2Driver | SeasonV3Driver)[]) {
      await s.fund(treasury, 200n * TOKEN);
      await s.confirm(s.depositEvent(await s.tx(s.vault.connect(treasury).fundReserve(50n * TOKEN))).id);
      for (const w of players) await s.fund(w, 30n * TOKEN);
    }
    await setTime(conn, v2.genesis);
    for (const s of [v2, v3] as (SeasonV2Driver | SeasonV3Driver)[]) {
      await s.confirm((await s.sponsor(treasury, 40n * TOKEN)).id);
      for (const [k, w] of players.entries()) {
        // V2: every ticket by operator; V3: odd players by operator, even players by transfer-and-call
        if (s === v3 && k % 2 === 0) await (s as SeasonV3Driver).ticketCall(w);
        else await s.ticket(w);
        await s.tx(s.game.addPlayed(w.address, FREE, false, evos[k], scores[k], battles[k]));
      }
    }
    for (const [k, w] of players.entries()) {
      const a = await v2.standing(0, w.address);
      const b = await v3.standing(0, w.address);
      assert.deepEqual([b.scoreX2, b.radiant, b.scarred, b.played], [a.scoreX2, a.radiant, a.scarred, a.played], `standing ${k}`);
    }
    await setTime(conn, v2.seasonEnd(0));
    const before = new Map<string, bigint>();
    for (const w of [...players, treasury]) before.set(w.address, await v3.balance(w.address));
    const before2 = new Map<string, bigint>();
    for (const w of [...players, treasury]) before2.set(w.address, await v2.balance(w.address));
    await v2.closeAll(0, 3);
    await v3.closeAll(0, 3);
    const r2 = [...(await v2.vault.rankedList(0))];
    const r3 = [...(await v3.vault.rankedList(0))];
    assert.deepEqual(r3, r2, "same ranking");
    assert.equal(r3.length, 8);
    const i2 = await v2.info(0);
    const i3 = await v3.info(0);
    assert.deepEqual(i3, i2, "same season 0");
    assert.deepEqual(await v3.info(1), await v2.info(1), "same carry into season 1");
    assert.deepEqual([...(await v3.vault.prizeTable(0)).prizes].map(BigInt), [...(await v2.vault.prizeTable(0)).prizes].map(BigInt));
    assert.equal(BigInt(await v3.vault.reserve()), BigInt(await v2.vault.reserve()));
    for (const w of [...players, treasury]) {
      const d3 = (await v3.balance(w.address)) - before.get(w.address)!;
      const d2 = (await v2.balance(w.address)) - before2.get(w.address)!;
      assert.equal(d3, d2, `payout to ${w.address}`);
      assert.equal(BigInt(await v3.vault.prizeOf(0, w.address)), BigInt(await v2.vault.prizeOf(0, w.address)));
    }
    assert.equal(await v3.balance(await v3.address), await v2.balance(await v2.address), "same vault balance left");
  });
});
