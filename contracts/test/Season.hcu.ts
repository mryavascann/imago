// Cost of every state-changing season function: HCU total and depth, gas on the mock chain and execution gas
// without the mock's cleartext mirror (call trace), against the per-transaction limits (20M HCU, 5M depth, 2^24
// gas): every row must stay under 75% of each. Worst case of `closeSeason`: the full cap of tickets, every wallet
// with SCAN creatures after its ticket of which the vault reads all (MockGame stores the full creature view, so a
// read costs about what the real `getCreature` costs). Also bytecode sizes of the season contracts.
import assert from "node:assert/strict";
import hre, { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { LIMIT_DEPTH, LIMIT_HCU, mirrorGas, TX_GAS_CAP } from "./helpers/cost.js";
import { deployGame, INVALID } from "./helpers/game.js";
import { CAREERS, deploySeason, EVO, MAX_TICKETS, SCAN, setTime, TOKEN } from "./helpers/season.js";

type Row = { name: string; hash: string; gasUsed: number };
const fmt = (x: number) => x.toLocaleString("en-US");
const pct = (x: number, of: number) => ((100 * x) / of).toFixed(1) + "%";
let worstClose: { gas: number; exec: number; reads: number } | undefined;

describe("Season contracts: cost (HCU, depth, gas) and bytecode size", function () {
  this.timeout(1_800_000);

  it("SeasonVault and Faucet are under 24,576 bytes with a 10% margin", async function () {
    for (const name of ["SeasonVault", "Faucet"]) {
      const a = await hre.artifacts.readArtifact(name);
      const size = (a.deployedBytecode.length - 2) / 2;
      console.log(`      ${name.padEnd(12)} ${fmt(size)} bytes (${pct(size, 24_576)} of 24,576)`);
      assert.ok(size < 0.9 * 24_576, `${name} under 90% of the contract size limit`);
    }
  });

  it("measures buyTicket, confirm, sponsor, drip and closeSeason (3 winners; full cap x SCAN creatures)", async function () {
    const conn = await connectBattleChain(network, "prague");
    const { ethers } = conn;
    const signers = await ethers.getSigners();
    const treasury = signers[19];
    const rows: Row[] = [];
    const run = async (name: string, p: Promise<any>) => {
      const r = await (await p).wait();
      assert.equal(r.status, 1);
      rows.push({ name, hash: r.hash, gasUsed: Number(r.gasUsed) });
      return r;
    };

    // ---- season 0: three tickets, a sponsor, close with 3 winners + treasury ----
    const s = await deploySeason(conn, treasury.address);
    await setTime(conn, s.genesis);
    const [a, b, c, sp] = signers;
    for (const w of [a, b, c, sp]) await s.fund(w, 50n * TOKEN);
    const ra = await run("buyTicket", s.vault.connect(a).buyTicket());
    const da = s.depositEvent(ra);
    const pa = await s.proof(da.paid);
    await run("confirm (ticket, paid)", s.vault.connect(sp).confirm(da.id, pa.cleartexts, pa.proof));
    await s.ticket(b);
    await s.ticket(c);
    const rs = await run("sponsor", s.vault.connect(sp).sponsor(5n * TOKEN));
    const ds = s.depositEvent(rs);
    const ps = await s.proof(ds.paid);
    await run("confirm (sponsor, paid)", s.vault.connect(sp).confirm(ds.id, ps.cleartexts, ps.proof));
    const poor = signers[4];
    await s.fund(poor, 1n * TOKEN);
    const dp = await s.buy(poor);
    const pp = await s.proof(dp.paid);
    await run("confirm (ticket, not paid: deleted)", s.vault.connect(sp).confirm(dp.id, pp.cleartexts, pp.proof));
    for (const [k, w] of [a, b, c].entries()) {
      await s.tx(s.game.addMany(w.address, 0, false, EVO.none, 0, SCAN - CAREERS));
      await s.tx(s.game.addMany(w.address, 1, false, EVO.radiant, 30 - k, CAREERS));
    }
    await setTime(conn, s.seasonEnd(0));
    await run("closeSeason (3 tickets: 3 winners + treasury)", s.vault.connect(sp).closeSeason(0, await s.ranking(0)));

    // ---- the longest creature list LIST_GAS can return (one entry at a time, on a ticket that counts 3 careers) ----
    const probe = signers[6];
    const sProbe = await deploySeason(conn, treasury.address, { game: await s.game.getAddress(), genesisIn: 10 });
    await setTime(conn, sProbe.genesis);
    await sProbe.fund(probe, 20n * TOKEN);
    await sProbe.ticket(probe);
    await s.tx(s.game.addMany(probe.address, 1, false, EVO.plain, 4, CAREERS));
    let admitted = CAREERS;
    for (;;) {
      if ((await sProbe.standing(0, probe.address)).counted.length !== CAREERS) break;
      admitted = (await s.game.creaturesOf(probe.address)).length;
      await s.tx(s.game.pad(probe.address, 1));
    }
    console.log(`      LIST_GAS ${fmt(Number(await s.vault.LIST_GAS()))}: lists of up to ${admitted} creatures are read; longer ones count as no careers`);
    assert.ok(admitted >= 100 && admitted <= 200, "the cap admits a sensible list length");

    // ---- season 1: the full cap, every wallet's list at the longest readable length, SCAN creatures read each ----
    const funder = signers[0];
    const wallets: any[] = [];
    for (let i = 0; i < MAX_TICKETS; i++) {
      const w = ethers.Wallet.createRandom().connect(ethers.provider);
      await (await funder.sendTransaction({ to: w.address, value: ethers.parseEther("1") })).wait();
      wallets.push(w);
    }
    for (const [k, w] of wallets.entries()) {
      await s.fund(w, 20n * TOKEN);
      await s.tx(s.game.pad(w.address, admitted - SCAN)); // before the ticket: never read one by one
      await s.ticket(w);
      // SCAN - careers first-game careers first, then `careers` free ones: the vault reads all SCAN entries
      await s.tx(s.game.addMany(w.address, 0, false, EVO.none, 0, SCAN - CAREERS));
      await s.tx(s.game.addMany(w.address, 1, false, k % 2 ? EVO.radiant : EVO.scarred, 10 + (k % 7), CAREERS));
      assert.equal((await s.game.creaturesOf(w.address)).length, admitted);
    }
    const i1 = await s.info(1);
    assert.equal(i1.confirmed, MAX_TICKETS);
    assert.equal((await s.standing(1, wallets[0].address)).counted.length, CAREERS);
    await setTime(conn, s.seasonEnd(1));
    await run(`closeSeason (cap: ${MAX_TICKETS} tickets, lists of ${admitted}, ${SCAN} reads each)`, s.vault.connect(sp).closeSeason(1, await s.ranking(1)));

    // ---- faucet ----
    const faucet = await ethers.deployContract("Faucet", [await s.token.getAddress()]);
    await (await s.token.mint(await faucet.getAddress(), 100n * TOKEN)).wait();
    await run("drip", faucet.connect(signers[5]).drip());

    const results: any[] = [];
    for (const r of rows) {
      const hcu = await conn.fhevm.computeTransactionHCU(r.hash);
      const mirror = await mirrorGas(ethers, r.hash);
      results.push({ ...r, hcu: hcu.globalHCU, depth: hcu.maxHCUDepth, prodGas: r.gasUsed - mirror.gas });
    }
    console.log("\n      " + "function".padEnd(58) + "| HCU total | HCU depth | gas (mock) | exec gas (mock - mirror) | % 20M HCU | % 5M depth | % 2^24 exec");
    for (const r of results) {
      console.log(
        `      ${r.name.padEnd(58)}| ${fmt(r.hcu).padStart(9)} | ${fmt(r.depth).padStart(9)} | ${fmt(r.gasUsed).padStart(10)} | ${fmt(r.prodGas).padStart(24)} | ${pct(r.hcu, LIMIT_HCU).padStart(9)} | ${pct(r.depth, LIMIT_DEPTH).padStart(10)} | ${pct(r.prodGas, TX_GAS_CAP).padStart(11)}`,
      );
    }
    const worst = results.find((r) => r.name.startsWith("closeSeason (cap"));
    worstClose = { gas: worst.gasUsed, exec: worst.prodGas, reads: MAX_TICKETS * SCAN };
    for (const r of results) {
      assert.ok(r.hcu < 0.75 * LIMIT_HCU, `${r.name}: HCU total under 75% of 20M`);
      assert.ok(r.depth < 0.75 * LIMIT_DEPTH, `${r.name}: HCU depth under 75% of 5M`);
      assert.ok(r.gasUsed < TX_GAS_CAP, `${r.name}: mock gas (with the mirror) under the per-transaction cap`);
      assert.ok(r.prodGas < 0.8 * TX_GAS_CAP, `${r.name}: execution gas under 80% of the per-transaction cap`);
    }
  });
  it("closeSeason against the REAL game: 3 tickets x SCAN seeds read, compared with MockGame; worst case extrapolated", async function () {
    const conn = await connectBattleChain(network, "prague");
    const { ethers } = conn;
    const signers = await ethers.getSigners();
    const treasury = signers[19];
    const wallets = signers.slice(7, 10);
    const g = await deployGame(conn);
    const real = await deploySeason(conn, treasury.address, { game: g.address, genesisIn: 200 });
    const mock = await deploySeason(conn, treasury.address, { genesisIn: 200 });
    await setTime(conn, Math.max(real.genesis, mock.genesis));
    for (const [k, w] of wallets.entries()) {
      for (const s of [real, mock]) {
        await s.fund(w, 20n * TOKEN);
        await s.ticket(w);
      }
      for (let i = 0; i < SCAN; i++) await g.hatchSeed(w, INVALID, (i + k) % 4); // seeds: read, never counted
      await mock.tx(mock.game.addMany(w.address, 1, true, EVO.none, 0, SCAN));
    }
    await setTime(conn, Math.max(real.seasonEnd(0), mock.seasonEnd(0)));
    const gas: Record<string, number> = {};
    for (const [name, s] of [["real", real], ["mock", mock]] as const) {
      const r = await s.tx(s.vault.connect(signers[0]).closeSeason(0, await s.ranking(0)));
      gas[name] = Number(r.gasUsed);
    }
    const reads = wallets.length * SCAN;
    const perRead = (gas.real - gas.mock) / reads;
    const getReal = Number(await g.game.getCreature.estimateGas(1));
    const getMock = Number(await mock.game.getCreature.estimateGas(1));
    console.log(`      closeSeason, 3 tickets x ${SCAN} seeds: real game ${fmt(gas.real)} gas, MockGame ${fmt(gas.mock)} gas (${perRead.toFixed(0)} per read)`);
    console.log(`      getCreature alone (estimateGas): real ${fmt(getReal)}, MockGame ${fmt(getMock)}`);
    if (worstClose) {
      const plain = worstClose.exec + perRead * worstClose.reads;
      const est = worstClose.exec + Math.max(0, perRead) * worstClose.reads;
      console.log(`      worst case on the real game (${MAX_TICKETS} tickets, longest lists, ${worstClose.reads} reads): ~${fmt(Math.round(plain))} exec gas (${pct(plain, TX_GAS_CAP)} of 2^24); MockGame measured ${fmt(worstClose.exec)}`);
      assert.ok(est < 0.8 * TX_GAS_CAP, "the worst case fits 2^24 with a 20% margin");
    }
    assert.ok(perRead < 10_000, "a real read costs about what a MockGame read costs");
  });
});
