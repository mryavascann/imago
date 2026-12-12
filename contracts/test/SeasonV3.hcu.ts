// Cost of SeasonVaultV3 on the mock: HCU total and depth, gas on the mock and without the cleartext mirror, for
// buyTicket, the one-transaction ticket (token transfer-and-call + vault hook), confirm, count (1 / 10 / 25 tickets, typical and worst case), finalize (25 / 100 / 200 ranked tickets)
// and pay (1 / 5 / 10 winners); bytecode size. Every row must stay under 75% of 20M HCU and 5M depth, and its
// execution gas under 75% of 2^24. Page sizes are derived from the per-ticket / per-winner marginal cost.
// Deployment shape: careers 5 (SCAN 10). Worst case of count: every list at the longest length LIST_GAS reads
// (120), SCAN creatures read per ticket. Finalize includes the reserve seed.
import assert from "node:assert/strict";
import hre, { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { LIMIT_DEPTH, LIMIT_HCU, mirrorGas, TX_GAS_CAP } from "./helpers/cost.js";
import { EVO, setTime, TOKEN } from "./helpers/season.js";
import { DEPLOY_BAND_WEIGHT, deploySeasonV3 } from "./helpers/season3.js";

/** Deployment shape: 5 careers per ticket (SCAN = 10), lowest band weight 0, a reserve seed. */
const CAREERS = 5;
const SCAN = CAREERS + 5;

type Row = { name: string; hash: string; gasUsed: number };
const fmt = (x: number) => x.toLocaleString("en-US");
const pct = (x: number, of: number) => ((100 * x) / of).toFixed(1) + "%";
const LONGEST_LIST = 120; // measured for v1 with the same LIST_GAS (Season.hcu.ts)

describe("SeasonVaultV3: cost (HCU, depth, gas), page sizes and bytecode size", function () {
  this.timeout(3_600_000);

  it("SeasonVaultV3 is under 24,576 bytes", async function () {
    const a = await hre.artifacts.readArtifact("SeasonVaultV3");
    const size = (a.deployedBytecode.length - 2) / 2;
    console.log(`      SeasonVaultV3 ${fmt(size)} bytes (${pct(size, 24_576)} of 24,576)`);
    assert.ok(size < 24_576);
  });

  it("measures every closing phase at scale", async function () {
    const conn = await connectBattleChain(network, "prague");
    const { ethers } = conn;
    const signers = await ethers.getSigners();
    const treasury = signers[19];
    const closer = signers[18];
    const rows: Row[] = [];
    const run = async (name: string, p: Promise<any>) => {
      const r = await (await p).wait();
      assert.equal(r.status, 1);
      rows.push({ name, hash: r.hash, gasUsed: Number(r.gasUsed) });
      return r;
    };
    const s = await deploySeasonV3(conn, treasury.address, { genesisIn: 20_000, careers: CAREERS, bandWeight: DEPLOY_BAND_WEIGHT, seedPerSeason: 50n * TOKEN }); // funding 200 wallets mines ~1,000 blocks
    const fresh = async (n: number) => {
      const out: any[] = [];
      for (let i = 0; i < n; i++) {
        const w = ethers.Wallet.createRandom().connect(ethers.provider);
        await (await signers[0].sendTransaction({ to: w.address, value: ethers.parseEther("1") })).wait();
        await s.fund(w, 100n * TOKEN);
        out.push(w);
      }
      return out;
    };
    const W = await fresh(200);
    const worst = W.slice(0, 25);
    await s.fund(treasury, 200n * TOKEN);
    await s.confirm(s.depositEvent(await s.tx(s.vault.connect(treasury).fundReserve(150n * TOKEN))).id); // finalize takes its seed
    await setTime(conn, s.genesis);

    // ---- season 0: 200 tickets; the first 25 wallets are the worst case for count ----
    for (const w of worst) {
      await s.tx(s.game.add(w.address, 1, false, EVO.none, 0));
      await s.tx(s.game.pad(w.address, LONGEST_LIST - SCAN - 1));
    }
    for (const [k, w] of W.entries()) {
      if (k === 0) {
        const r = await run("buyTicket", s.vault.connect(w).buyTicket());
        const d = s.depositEvent(r);
        const p = await s.proof(d.paid);
        await run("confirm (ticket, paid)", s.vault.connect(closer).confirm(d.id, p.cleartexts, p.proof));
      } else if (k === 1) {
        const r = await run("ticket by confidentialTransferAndCall (token + vault hook)", s.callTx(w, s.priceValue));
        const d = s.depositEvent(r);
        const p = await s.proof(d.paid);
        assert.equal(p.value, true);
        await run("confirm (callback ticket, paid)", s.vault.connect(closer).confirm(d.id, p.cleartexts, p.proof));
      } else await s.ticket(w);
      if (k < 25) await s.tx(s.game.addManyPlayed(w.address, 0, false, EVO.none, 0, 1, SCAN - CAREERS));
      await s.tx(s.game.addManyPlayed(w.address, 1, false, k % 3 ? EVO.plain : EVO.radiant, 2 + ((k * 37) % 50), 2, CAREERS));
    }
    assert.equal((await s.game.creaturesOf(worst[0].address)).length, LONGEST_LIST);
    assert.equal((await s.standing(0, worst[0].address)).counted.length, CAREERS);
    await setTime(conn, s.seasonEnd(0));
    const typical = W.slice(25);
    await run(`count (1 ticket, ${CAREERS} creatures read)`, s.vault.connect(closer).count(0, typical.slice(0, 1).map((w) => w.address)));
    await run(`count (10 tickets, ${CAREERS} creatures read each)`, s.vault.connect(closer).count(0, typical.slice(1, 11).map((w) => w.address)));
    await run(`count (25 tickets, ${CAREERS} creatures read each)`, s.vault.connect(closer).count(0, typical.slice(11, 36).map((w) => w.address)));
    await run(`count (25 tickets, worst: lists of ${LONGEST_LIST}, ${SCAN} reads each)`, s.vault.connect(closer).count(0, worst.map((w) => w.address)));
    await s.countAll(0, 50);
    await run("finalize (200 ranked) + treasury transfer", s.vault.connect(closer).finalize(0, await s.rankingV2(0)));
    await run("pay (1 winner)", s.vault.connect(closer).pay(0, 1));
    await run("pay (5 winners)", s.vault.connect(closer).pay(0, 5));
    await run("pay (10 winners)", s.vault.connect(closer).pay(0, 10));

    // ---- season 1: 100 tickets; season 2: 25 tickets ----
    for (const [season, n] of [[1, 100], [2, 25]] as const) {
      const ws = typical.slice(0, n);
      for (const w of ws) {
        await s.ticket(w);
        await s.tx(s.game.addPlayed(w.address, 1, false, EVO.plain, 7, 1));
      }
      await setTime(conn, s.seasonEnd(season));
      await s.countAll(season, 50);
      await run(`finalize (${n} ranked) + treasury transfer`, s.vault.connect(closer).finalize(season, await s.rankingV2(season)));
    }

    const results: any[] = [];
    for (const r of rows) {
      const hcu = await conn.fhevm.computeTransactionHCU(r.hash);
      const mirror = await mirrorGas(ethers, r.hash);
      results.push({ ...r, hcu: hcu.globalHCU, depth: hcu.maxHCUDepth, exec: r.gasUsed - mirror.gas });
    }
    console.log("\n      " + "function".padEnd(56) + "| HCU total | HCU depth | gas (mock) | exec gas (mock - mirror) | % 20M HCU | % 5M depth | % 2^24 exec");
    for (const r of results) {
      console.log(
        `      ${r.name.padEnd(56)}| ${fmt(r.hcu).padStart(9)} | ${fmt(r.depth).padStart(9)} | ${fmt(r.gasUsed).padStart(10)} | ${fmt(r.exec).padStart(24)} | ${pct(r.hcu, LIMIT_HCU).padStart(9)} | ${pct(r.depth, LIMIT_DEPTH).padStart(10)} | ${pct(r.exec, TX_GAS_CAP).padStart(11)}`,
      );
    }
    for (const r of results) {
      assert.ok(r.hcu < 0.75 * LIMIT_HCU, `${r.name}: HCU`);
      assert.ok(r.depth < 0.75 * LIMIT_DEPTH, `${r.name}: depth`);
      assert.ok(r.exec < 0.75 * TX_GAS_CAP, `${r.name}: execution gas`);
    }

    // page sizes from the marginal cost per ticket / winner
    const get = (prefix: string) => results.find((r) => r.name.startsWith(prefix))!;
    const c10 = get("count (10"), c25 = get(`count (25 tickets, ${CAREERS}`), cw = get("count (25 tickets, worst");
    const perTypical = (c25.exec - c10.exec) / 15;
    const perWorst = (cw.exec - (c10.exec - 10 * perTypical)) / 25;
    const p1 = get("pay (1"), p10 = get("pay (10");
    const perWinnerGas = (p10.exec - p1.exec) / 9;
    const perWinnerDepth = (p10.depth - p1.depth) / 9;
    const perWinnerHcu = (p10.hcu - p1.hcu) / 9;
    const budget = 0.75 * TX_GAS_CAP;
    const countPage = Math.floor((budget - (c10.exec - 10 * perTypical)) / perWorst);
    const payPageMock = Math.min(
      Math.floor((budget - (p1.exec - perWinnerGas)) / perWinnerGas),
      Math.floor((0.75 * LIMIT_DEPTH - (p1.depth - perWinnerDepth)) / perWinnerDepth),
      Math.floor((0.75 * LIMIT_HCU - (p1.hcu - perWinnerHcu)) / perWinnerHcu),
    );
    console.log(`\n      count: ~${fmt(Math.round(perTypical))} exec gas per typical ticket, ~${fmt(Math.round(perWorst))} per worst-case ticket -> safe page (75% of 2^24, all worst case): ${countPage} tickets`);
    console.log(`      pay: ~${fmt(Math.round(perWinnerGas))} exec gas, ${fmt(Math.round(perWinnerHcu))} HCU, ${fmt(Math.round(perWinnerDepth))} HCU depth per winner -> safe page (75% of every limit, mock): ${payPageMock} winners`);
    assert.ok(countPage >= 25 && payPageMock >= 10);
  });
});
