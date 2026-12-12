// Closes an ended SeasonVaultV2 season: what ANYONE can run (the sender here is the deployer, only as a payer of gas).
// Idempotent: a re-run continues where it stopped.
//   1. confirm every pending deposit of the season (KMS public decryption of its `paid` handle)
//   2. settle every counted creature whose last battle is unsettled and not late (ImagoGame.settle is open to anyone)
//   3. count in pages of 20 from `uncounted`
//   4. finalize with the played tickets ordered by their stored key (`ticketOf(...).key`, descending)
//   5. pay in pages of 8
// Usage: node season2-close.mjs --instance trial [--season n]      (public: --instance public reads deployments/sepolia.json)
// Without --season: the vault's `nextToClose()` (the earliest ended season with a ticket; `finalize` skips the empty
// seasons before it by itself), or the last finalized season if its prizes are not all paid; else "nothing to close".
// Prints tx hashes and gas; record: docs/measurements/season2-close-*.json
import { readFileSync } from "node:fs";
import { connectProvider, deployerWallet, makeSdk, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, measurementFile, parseLogs, send } from "./season-lib.mjs";
import { at, bump, ethers, GAME, GAME_ABI, loadRecord, publicProof, ROOT_DEPLOYMENT, V2_ART } from "./season2-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const instance = String(args.instance ?? "");
const COUNT_PAGE = Number(args["count-page"] ?? 20);
const PAY_PAGE = Number(args["pay-page"] ?? 8);
const address = instance === "trial" ? loadRecord()?.vault?.address : instance === "public" ? v2PublicAddress() : null;
// After the switch to SeasonVaultV3 (seasonVaultKind "call") deployments/sepolia.json names the V3 vault: the V2
// public vault is then its run record (sepolia-season2.json).
function v2PublicAddress() {
  const root = JSON.parse(readFileSync(ROOT_DEPLOYMENT, "utf8"));
  return root.seasonVaultKind === "call" ? loadRecord()?.vault?.address : (root.seasonVault ?? loadRecord()?.vault?.address);
}
if (!address) throw new Error("give --instance trial|public (with a deployed vault)");
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const closer = deployerWallet(provider);
const vault = new ethers.Contract(address, V2_ART.abi, closer);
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
const out = { kind: "season2-close", at: new Date().toISOString(), rpcUrl, vault: address, season: s, nextToFinalizeBefore: firstOpen, nextToCloseBefore: { any: toCloseBefore.any, season: Number(toCloseBefore.season) }, txs: [] };
const outFile = measurementFile(`season2-close-s${s}`);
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
} catch (err) {
  out.fatal = shortError(err);
  console.error(`FATAL: ${out.fatal}`);
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
