// SeasonVaultV3 deposits on the FHEVM mock network (MockGame + MockCUSDT): v1's ticket behaviours that still apply
// (paid ticket accounting, no free ticket, forged proofs, one per wallet, cap, season clock, counted careers,
// checks-effects-interactions) and the treasury-only sponsor.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { parseEvents, rejectsWith } from "./helpers/game.js";
import { EVO, FIRST_LENGTH, LENGTH, PRICE, SCAN, setTime, TICKET, TOKEN } from "./helpers/season.js";
import { config, deploySeasonV3, type SeasonV3Driver } from "./helpers/season3.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const coder = ethers.AbiCoder.defaultAbiCoder();
const FIRST = 0;
const FREE = 1;

describe("SeasonVaultV3: tickets, proofs, sponsor, careers", function () {
  this.timeout(600_000);
  let signers: any[];
  let treasury: any;
  let stranger: any;

  before(async function () {
    signers = await ethers.getSigners();
    treasury = signers[19];
    stranger = signers[18];
  });

  async function open(opts: { maxTickets?: number } = {}): Promise<SeasonV3Driver> {
    const s = await deploySeasonV3(conn, treasury.address, opts);
    await setTime(conn, s.genesis);
    return s;
  }

  async function add(s: SeasonV3Driver, owner: any, mode: number, seed: boolean, evo: number, scoreX2: number, battles = 1) {
    await s.tx(s.game.addPlayed(owner.address, mode, seed, evo, scoreX2, battles));
    return Number(await s.game.creatureCount());
  }

  it("a paid ticket: pending, then confirmed by anyone; 8.5 / 1 / 0.5 tokens; the vault holds the price", async function () {
    const s = await open();
    const [alice] = signers;
    await s.fund(alice, 25n * TOKEN);
    await add(s, alice, FIRST, false, EVO.none, 4);
    const d = await s.buy(alice);
    let t = await s.vault.ticketOf(0, alice.address);
    assert.deepEqual([Number(t.state), Number(t.startIndex), Number(t.depositId)], [TICKET.pending, 1, d.id]);
    assert.equal(await s.balance(await s.address), PRICE);
    await s.confirm(d.id, stranger);
    t = await s.vault.ticketOf(0, alice.address);
    assert.deepEqual([Number(t.state), Number(t.order), t.counted, Number(t.rank)], [TICKET.confirmed, 1, false, 0]);
    const i = await s.info(0);
    assert.deepEqual([i.confirmed, i.pending, i.pool], [1, 0, 8_500_000n]);
    assert.equal(BigInt(await s.vault.treasuryDue()), 1_000_000n);
    assert.equal((await s.info(1)).pool, 500_000n);
    assert.deepEqual([...(await s.vault.uncounted(0))], [alice.address]);
  });

  it("no free ticket: short and never-funded wallets get a false proof and confirm deletes the ticket", async function () {
    const s = await open();
    const [rich, short, never] = signers;
    await s.fund(rich, PRICE);
    await s.fund(short, PRICE - 1n);
    await s.fund(never, 0n);
    const dRich = await s.buy(rich);
    const dShort = await s.buy(short);
    const dNever = await s.buy(never); // the token moves zero, no revert
    const pShort = await s.proof(dShort.paid);
    assert.equal(pShort.value, false);
    assert.equal((await s.proof(dNever.paid)).value, false);
    await assert.rejects(s.vault.confirm(dShort.id, coder.encode(["bool"], [true]), pShort.proof)); // forged cleartext
    const tampered = pShort.proof.slice(0, -2) + (pShort.proof.endsWith("00") ? "01" : "00");
    await assert.rejects(s.vault.confirm(dShort.id, pShort.cleartexts, tampered));
    const pRich = await s.proof(dRich.paid);
    await assert.rejects(s.vault.confirm(dShort.id, pRich.cleartexts, pRich.proof)); // another deposit's proof
    await s.confirm(dShort.id);
    await s.confirm(dNever.id);
    await s.confirm(dRich.id);
    await rejectsWith(s.vault.confirm(dRich.id, pRich.cleartexts, pRich.proof), s.vault, "UnknownDeposit");
    for (const w of [short, never]) assert.equal(Number((await s.vault.ticketOf(0, w.address)).state), TICKET.none);
    assert.deepEqual([...(await s.vault.ticketList(0))], [rich.address]);
    assert.equal((await s.info(0)).pool, 8_500_000n, "only the paid ticket");
    assert.equal(await s.balance(await s.address), PRICE);
    // without operator rights
    const noOp = signers[5];
    await s.fund(noOp, 20n * TOKEN, false);
    await rejectsWith(s.vault.connect(noOp).buyTicket(), s.vault, "NotOperator");
  });

  it("one ticket per wallet and season; a rejected one can be bought again; the cap counts pending tickets", async function () {
    const s = await open({ maxTickets: 3 });
    const [a, b, c, short] = signers;
    for (const w of [a, b, c]) await s.fund(w, 30n * TOKEN);
    await s.fund(short, 1n * TOKEN);
    const pa = await s.buy(a);
    await rejectsWith(s.vault.connect(a).buyTicket(), s.vault, "AlreadyHasTicket");
    await s.confirm(pa.id);
    await rejectsWith(s.vault.connect(a).buyTicket(), s.vault, "AlreadyHasTicket");
    const ps = await s.buy(short);
    await s.buy(b);
    await rejectsWith(s.vault.connect(c).buyTicket(), s.vault, "SeasonFull");
    await s.confirm(ps.id); // rejected: frees a slot
    await s.fund(short, 20n * TOKEN, false);
    const again = await s.buy(short);
    assert.equal((await s.proof(again.paid)).value, true);
    await rejectsWith(s.vault.connect(c).buyTicket(), s.vault, "SeasonFull");
  });

  it("the season clock: nothing before genesis; short first season, long ones after; phases", async function () {
    const s = await deploySeasonV3(conn, treasury.address, { genesisIn: 1_000 });
    const [a] = signers;
    await s.fund(a, 100n * TOKEN);
    await rejectsWith(s.vault.connect(a).buyTicket(), s.vault, "NoOpenSeason");
    assert.equal(Number((await s.vault.phase(0)).p), 0, "upcoming");
    const g = s.genesis;
    const at = async (t: number) => {
      const r = await s.vault.seasonAt(t);
      return r.open ? Number(r.season) : -1;
    };
    assert.deepEqual(
      [await at(g - 1), await at(g), await at(g + FIRST_LENGTH - 1), await at(g + FIRST_LENGTH), await at(g + FIRST_LENGTH + LENGTH)],
      [-1, 0, 0, 1, 2],
    );
    await setTime(conn, g);
    assert.equal(Number((await s.vault.phase(0)).p), 1, "open");
    await s.ticket(a);
    await setTime(conn, g + FIRST_LENGTH);
    const p = await s.vault.phase(0);
    assert.deepEqual([Number(p.p), Number(p.done), Number(p.total)], [2, 0, 1], "ended, one confirmed ticket to count");
    assert.equal((await s.buy(a)).season, 1);
  });

  it("checks-effects-interactions: the ticket is written before the token is called", async function () {
    const token = await ethers.deployContract("ProbeCUSDT");
    const s = await deploySeasonV3(conn, treasury.address, { token, genesisIn: 50 });
    const [a] = signers;
    await s.tx(s.game.add(a.address, FREE, false, EVO.none, 0));
    await setTime(conn, s.genesis);
    await s.fund(a, 20n * TOKEN);
    await s.tx(s.vault.connect(a).buyTicket());
    assert.deepEqual([Number(await token.seenState()), Number(await token.seenOrder()), Number(await token.seenStartIndex())], [TICKET.pending, 1, 1]);
  });

  it("sponsor: only the treasury; a paid amount lands in the pool in full, an unpaid one is deleted", async function () {
    const s = await open();
    const [a] = signers;
    await s.fund(a, 50n * TOKEN);
    await rejectsWith(s.vault.connect(a).sponsor(5n * TOKEN), s.vault, "NotTreasury");
    await s.fund(treasury, 7n * TOKEN);
    await rejectsWith(s.vault.connect(treasury).sponsor(0), s.vault, "ZeroAmount");
    const ok = await s.sponsor(treasury, 7n * TOKEN);
    const no = await s.sponsor(treasury, 1n * TOKEN); // nothing left: not paid
    assert.equal((await s.info(0)).pending, 0, "sponsor deposits are not tickets");
    await s.confirm(no.id);
    await s.confirm(ok.id);
    assert.equal((await s.info(0)).pool, 7n * TOKEN);
    // season 0 has no ticket: season 1 projects it as carry (skipped into season 1 at its finalize), nothing stored
    assert.equal(BigInt(await s.vault.projectedCarry(1)), 7n * TOKEN);
    assert.equal((await s.info(1)).pool, 7n * TOKEN);
    assert.equal(BigInt(await s.vault.treasuryDue()), 0n);
    const r = parseEvents(s.vault, (await s.tx(s.vault.connect(treasury).sponsor(1n))), "Deposited");
    assert.equal(r.length, 1);
  });

  it("counted careers and the played flag: free, non-seed, after the ticket, at most `careers`, within SCAN", async function () {
    const s = await open();
    const [a, b, c] = signers;
    for (const w of [a, b, c]) await s.fund(w, 20n * TOKEN);
    await add(s, a, FREE, false, EVO.radiant, 50); // before the ticket
    await s.ticket(a);
    await add(s, a, FIRST, false, EVO.radiant, 40); // first game: skipped
    await add(s, a, FREE, true, EVO.none, 30); // seed: skipped
    const x = await add(s, a, FREE, false, EVO.radiant, 9, 0); // not fought yet
    let st = await s.standing(0, a.address);
    assert.deepEqual([st.scoreX2, st.counted, st.played, st.unsettled], [9, [x], false, 0], "no battle yet: not played");
    const y = await add(s, a, FREE, false, EVO.scarred, -2, 2);
    const z = await add(s, a, FREE, false, EVO.none, 6, 1);
    await add(s, a, FREE, false, EVO.radiant, 100); // fourth: over `careers`
    st = await s.standing(0, a.address);
    assert.deepEqual([st.scoreX2, st.radiant, st.scarred, st.counted, st.played], [13, 1, 1, [x, y, z], true]);
    await s.tx(s.game.setPlay(z, 2, false)); // a battle in flight
    assert.equal((await s.standing(0, a.address)).unsettled, z);

    await s.ticket(b);
    await s.tx(s.game.addManyPlayed(b.address, FIRST, false, EVO.none, 10, 1, SCAN - 1));
    const last = await add(s, b, FREE, false, EVO.plain, 8);
    await add(s, b, FREE, false, EVO.plain, 8); // index SCAN: outside
    assert.deepEqual((await s.standing(0, b.address)).counted, [last]);
    await rejectsWith(s.vault.standing(0, c.address), s.vault, "NoTicket");
  });

  it("careers = 5: five careers counted per ticket, SCAN = 10", async function () {
    const s = await deploySeasonV3(conn, treasury.address, { careers: 5 });
    await setTime(conn, s.genesis);
    const [a] = signers;
    await s.fund(a, 20n * TOKEN);
    await s.ticket(a);
    assert.equal(Number(await s.vault.SCAN()), 10);
    await s.tx(s.game.addManyPlayed(a.address, FIRST, false, EVO.none, 9, 1, 4)); // 4 first-game: skipped
    const ids: number[] = [];
    for (let k = 0; k < 6; k++) ids.push(await add(s, a, FREE, false, EVO.plain, 2 + k)); // 6 free: 5 within SCAN
    const st = await s.standing(0, a.address);
    assert.deepEqual([st.counted, st.scoreX2], [ids.slice(0, 5), 2 + 3 + 4 + 5 + 6]);
    await setTime(conn, s.seasonEnd(0));
    await s.tx(s.vault.count(0, [a.address]));
    assert.equal((await s.vault.ticketOf(0, a.address)).played, true);
  });

  it("parameters are readable", async function () {
    const s = await deploySeasonV3(conn, treasury.address);
    const c = config(s.genesis);
    assert.deepEqual(
      [BigInt(await s.vault.price()), Number(await s.vault.careers()), Number(await s.vault.maxTickets()), Number(await s.vault.paidBps()), Number(await s.vault.SCAN())],
      [c.price, c.careers, c.maxTickets, c.paidBps, c.careers + 5],
    );
    assert.equal(await s.vault.treasury(), treasury.address);
  });
});
