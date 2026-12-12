// Closes an ended SeasonVaultV3 season: what ANYONE can run (the sender here is the deployer, only as a payer of gas).
// Idempotent: a re-run continues where it stopped.
//   1. confirm every pending deposit of the season (KMS public decryption of its `paid` handle)
//   2. settle every counted creature whose last battle is unsettled and not late (ImagoGame.settle is open to anyone)
//   3. count in pages of 20 from `uncounted`
//   4. finalize with the played tickets ordered by their stored key (`ticketOf(...).key`, descending)
//   5. pay in pages of 8
// Usage: node season3-close.mjs [--instance trial|public|rehearsal] [--season n]
//   the vault of the instance's run record (season3-lib.mjs; default trial), never read from deployments/sepolia.json
// After paying, the result is checked from chain reads against the contract's own `prizeList` and an independent
// port of V2's payout arithmetic (`payoutEInt`, contracts/test/helpers/season2.ts): pool = sponsor + 85% of the
// confirmed tickets + seed (+ carry), every PrizePaid amount, the dust carried, and the treasury's 10%.
// Without --season: the vault's `nextToClose()` (the earliest ended season with a ticket; `finalize` skips the empty
// seasons before it by itself), or the last finalized season if its prizes are not all paid; else "nothing to close".
// Prints tx hashes and gas; record: docs/measurements/season3-close-*.json
import { connectProvider, deployerWallet, makeSdk, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, measurementFile, parseLogs, send } from "./season-lib.mjs";
import { at, bump, ethers, GAME, GAME_ABI, INSTANCE, loadRecord, publicProof, saveRecord, V3_ART } from "./season3-lib.mjs";

/** Independent port of V2's payout rule (`payoutEInt`, contracts/test/helpers/season2.ts) for the deployed bands. */
function payoutEInt(N, pool, B, p) {
  const n = BigInt(N);
  const bands = [
    { abs: 1, w: p.podiumWeight[0] }, { abs: 2, w: p.podiumWeight[1] }, { abs: 3, w: p.podiumWeight[2] },
    ...p.bandBps.map((bps, i) => ({ bps, w: p.bandWeight[i] })),
  ];
  const k = Number((n * BigInt(p.paidBps) + 9999n) / 10000n);
  const prizes = new Array(N).fill(0n);
  if (N === 0) return { prizes, dust: pool };
  const kk = BigInt(k);
  const floor = kk * B <= pool ? B : pool / kk;
  const R = pool - kk * floor;
  const w = new Array(k).fill(0n);
  let prev = 0;
  for (const b of bands) {
    const lim = b.abs != null ? b.abs : Number((n * BigInt(b.bps) + 9999n) / 10000n);
    const up = Math.min(k, Math.max(prev, lim));
    for (let i = prev; i < up; i++) w[i] = BigInt(b.w);
    prev = up;
  }
  const sw = w.reduce((a, b) => a + b, 0n);
  let paid = 0n;
  for (let i = 0; i < k; i++) {
    prizes[i] = floor + (sw > 0n ? (R * w[i]) / sw : 0n);
    paid += prizes[i];
  }
  return { prizes, dust: pool - paid };
}

const args = parseArgs(process.argv.slice(2));
const COUNT_PAGE = Number(args["count-page"] ?? 20);
const PAY_PAGE = Number(args["pay-page"] ?? 8);
const record = loadRecord();
const address = record?.vault?.address;
if (!address) throw new Error(`no ${INSTANCE} V3 vault: run season3-deploy.mjs --instance ${INSTANCE} first`);
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const closer = deployerWallet(provider);
const vault = new ethers.Contract(address, V3_ART.abi, closer);
const game = new ethers.Contract(GAME, GAME_ABI, closer);
const toCloseBefore = await vault.nextToClose();
const firstOpen = Number(await vault.nextToFinalize());
let s;
if (args.season != null) s = Number(args.season);
else if (toCloseBefore.any) s = Number(toCloseBefore.season);
else if (firstOpen > 0 && (await vault.phase(firstOpen - 1)).done < (await vault.phase(firstOpen - 1)).total) s = firstOpen - 1; // finish paying
else {
  console.log("nothing to close");
  provider.destroy();
  process.exit(0);
}
const plain = (r) => Object.fromEntries(Object.entries(r.toObject()).map(([k, v]) => [k, v.toString()]));
const out = { kind: "season3-close", instance: INSTANCE, at: new Date().toISOString(), rpcUrl, vault: address, season: s, nextToFinalizeBefore: firstOpen, nextToCloseBefore: { any: toCloseBefore.any, season: Number(toCloseBefore.season) }, txs: [] };
const outFile = measurementFile(INSTANCE === "trial" ? `season3-close-s${s}` : `season3-close-${INSTANCE}-s${s}`);
const sent = async (c, label, method, params) => {
  const r = await send(out.txs, c, label, method, params);
  bump(r.receipt);
  return r;
};

try {
  const { end } = await at(vault, "seasonWindow", s);
  const now = (await provider.getBlock("latest")).timestamp;
  if (now < Number(end)) throw new Error(`season ${s} ends at ${end} (in ${Number(end) - now}s)`);
  const { sdk } = await makeSdk("alpha", { signer: closer, rpcUrl });
  let info = await at(vault, "seasonInfo", s);
  if (!info.finalized) {
    // 1. pending deposits
    for (const id of [...(await at(vault, "pendingDeposits", s))].map(Number)) {
      const d = await at(vault, "getDeposit", id);
      const p = await publicProof(sdk, [d.paid]);
      await sent(vault, `confirm(${id}) [${Boolean(p.values[0]) ? "paid" : "not paid"}]`, "confirm", [id, p.cleartexts, p.proof]);
    }
    // 2 + 3. settle what blocks counting, then count in pages
    const left = [...(await at(vault, "uncounted", s))];
    for (const w of left) {
      const st = await at(vault, "standing", s, w);
      const cid = Number(st.unsettled);
      if (cid === 0) continue;
      const bid = Number(await at(game, "pendingBattle", cid));
      const handles = [...(await at(game, "settlementHandles", bid))];
      const p = await publicProof(sdk, handles);
      await sent(game, `ImagoGame.settle(${bid}) for creature ${cid}`, "settle", [bid, p.cleartexts, p.proof]);
    }
    for (let i = 0; i < left.length; i += COUNT_PAGE) {
      const page = left.slice(i, i + COUNT_PAGE);
      await sent(vault, `count(${s}, ${page.length} tickets)`, "count", [s, page]);
    }
    // 4. finalize (skips the empty seasons in [nextToFinalize, s) by itself); the projections it must match
    out.projected = {
      seasonInfo: plain(await at(vault, "seasonInfo", s)),
      projectedSeed: (await at(vault, "projectedSeed", s)).toString(),
      projectedCarry: (await at(vault, "projectedCarry", s)).toString(),
      prizeTable: [...(await at(vault, "prizeTable", s)).prizes].map(String),
      reserve: (await at(vault, "reserve")).toString(),
    };
    const rows = [];
    for (const w of [...(await at(vault, "ticketList", s))]) {
      const t = await at(vault, "ticketOf", s, w);
      if (t.counted && t.played) rows.push({ w, key: BigInt(t.key) });
    }
    rows.sort((a, b) => (b.key > a.key ? 1 : b.key < a.key ? -1 : 0));
    const { receipt } = await sent(vault, `finalize(${s}, ${rows.length} ranked)`, "finalize", [s, rows.map((r) => r.w)]);
    out.finalize = parseLogs(vault, receipt).map((e) => ({ event: e.name, args: Object.fromEntries(Object.entries(e.args.toObject()).map(([k, v]) => [k, v.toString()])) }));
    info = await at(vault, "seasonInfo", s);
  }
  // 5. pay
  for (;;) {
    const p = await at(vault, "phase", s);
    if (Number(p.done) >= Number(p.total)) break;
    const { receipt } = await sent(vault, `pay(${s}, ${PAY_PAGE})`, "pay", [s, PAY_PAGE]);
    (out.paid ??= []).push(...parseLogs(vault, receipt).filter((e) => e.name === "PrizePaid").map((e) => ({ rank: Number(e.args.rank), wallet: e.args.wallet, amount: e.args.amount.toString() })));
  }
  out.ranked = [...(await at(vault, "rankedList", s))];
  out.prizes = await Promise.all(out.ranked.map(async (w) => (await at(vault, "prizeOf", s, w)).toString()));
  const fin = await at(vault, "seasonInfo", s);
  out.seasonInfo = plain(fin);
  out.prizeTable = [...(await at(vault, "prizeTable", s)).prizes].map(String);
  out.next = plain(await at(vault, "seasonInfo", s + 1));
  out.reserve = (await at(vault, "reserve")).toString();
  out.skipped = [];
  for (let k = firstOpen; k < s; k++) out.skipped.push({ season: k, seasonInfo: plain(await at(vault, "seasonInfo", k)), phase: plain(await at(vault, "phase", k)) });
  const toCloseAfter = await at(vault, "nextToClose");
  out.nextToCloseAfter = { any: toCloseAfter.any, season: Number(toCloseAfter.season) };
  out.nextToFinalizeAfter = Number(await at(vault, "nextToFinalize"));
  console.log(JSON.stringify({ season: s, skipped: out.skipped.map((x) => x.season), ranked: out.ranked, prizes: out.prizes, pool: out.seasonInfo.pool, seed: out.seasonInfo.seed, nextPool: out.next.pool, nextSeed: out.next.seed, reserve: out.reserve, nextToCloseAfter: out.nextToCloseAfter }, null, 2));

  // ---- independent check from chain reads (events since the deployment) ----
  const price = BigInt(record.params.price);
  const from = record.vault.block;
  const ev = async (name) => (await vault.queryFilter(vault.filters[name](), from)).map((e) => ({ ...e.args.toObject(), tx: e.transactionHash }));
  const deposited = await ev("Deposited");
  const resolved = await ev("Resolved");
  const kindOf = new Map(deposited.map((d) => [d.depositId.toString(), Number(d.kind)]));
  const paidIn = (season, kind) => resolved.filter((r) => Number(r.season) === season && r.paid && kindOf.get(r.depositId.toString()) === kind);
  const tickets = paidIn(s, 1).length;
  const sponsored = paidIn(s, 0).reduce((a, r) => a + BigInt(deposited.find((d) => d.depositId === r.depositId).amount), 0n);
  const fz = (await ev("Finalized")).find((f) => Number(f.season) === s);
  const seeded = (await ev("Seeded")).find((f) => Number(f.season) === s)?.amount ?? 0n;
  const poolShare = (price * 8500n) / 10000n;
  const treasuryShare = (price * 1000n) / 10000n;
  const carryIn = BigInt(fz.pool) - BigInt(tickets) * poolShare - sponsored - BigInt(seeded);
  const N = Number(fz.ranked);
  const onChainList = await at(vault, "prizeList", N, fz.pool);
  const ref = payoutEInt(N, BigInt(fz.pool), price, record.params);
  const paidEvents = (await ev("PrizePaid")).filter((p) => Number(p.season) === s).sort((a, b) => Number(a.rank) - Number(b.rank));
  const tp = (await ev("TreasuryPaid")).find((t) => Number(t.season) === s);
  const allTicketsBefore = resolved.filter((r) => r.paid && kindOf.get(r.depositId.toString()) === 1 && Number(r.season) <= s).length;
  out.verify = {
    confirmedTickets: tickets,
    sponsored: sponsored.toString(),
    seeded: seeded.toString(),
    carryIn: carryIn.toString(),
    pool: fz.pool.toString(),
    expectedPoolWithoutCarry: (BigInt(tickets) * poolShare + sponsored + BigInt(seeded)).toString(),
    ranked: N,
    paidRanks: Number(fz.paidRanks),
    prizeListOnChain: [...onChainList.prizes].map(String),
    prizesV2Arithmetic: ref.prizes.slice(0, Number(fz.paidRanks)).map(String),
    prizesPaid: paidEvents.map((p) => ({ rank: Number(p.rank), wallet: p.wallet, amount: p.amount.toString(), tx: p.tx })),
    dustOnChain: onChainList.dust.toString(),
    dustV2Arithmetic: ref.dust.toString(),
    dustFinalized: fz.dust.toString(),
    treasuryPaid: tp ? { amount: tp.amount.toString(), tx: tp.tx } : null,
    treasuryExpected: (BigInt(allTicketsBefore) * treasuryShare).toString(),
  };
  const v = out.verify;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  v.checks = {
    prizeListEqualsV2Arithmetic: same(v.prizeListOnChain, v.prizesV2Arithmetic),
    paidEqualsPrizeList: same(v.prizesPaid.map((p) => p.amount), v.prizeListOnChain),
    paidInRankedOrder: same(v.prizesPaid.map((p) => p.wallet), out.ranked.slice(0, v.paidRanks)),
    dustAgrees: v.dustOnChain === v.dustV2Arithmetic && v.dustOnChain === v.dustFinalized,
    poolAddsUp: s === 0 ? v.carryIn === "0" : true,
    treasuryIsTenPercent: s === 0 ? v.treasuryPaid?.amount === v.treasuryExpected : true,
  };
  console.log(JSON.stringify({ verify: v.checks, pool: v.pool, prizes: v.prizeListOnChain, treasury: v.treasuryPaid?.amount, dust: v.dustOnChain }, null, 2));
  if (!Object.values(v.checks).every(Boolean)) throw new Error(`verification failed: ${JSON.stringify(v.checks)}`);
  record.close ??= {};
  record.close[s] = { at: out.at, txs: out.txs.map((t) => ({ label: t.label, tx: t.tx, gasUsed: t.gasUsed })), verify: v };
  saveRecord(record);
} catch (err) {
  out.fatal = shortError(err);
  console.error(`FATAL: ${out.fatal}`);
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
