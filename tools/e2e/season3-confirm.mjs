// Resolves the pending deposits of a SeasonVaultV3 season while it is still open: what ANYONE can run (the sender
// here is the deployer, only as a payer of gas). A ticket stays "waiting for proof" when its buyer left the page
// between the purchase (one-tx `confidentialTransferAndCall`, or `buyTicket`) and `confirm`; `confirm` only records
// what the KMS public decryption of the deposit's `paid` handle says (paid: the ticket counts and its price joins the
// pool; not paid: the ticket is deleted, and on the one-tx route the token already sent the amount back).
//   node season3-confirm.mjs --instance public|rehearsal|trial [--season n]     (default: the open season)
// The vault is the instance's run record (season3-lib.mjs), never read from deployments/sepolia.json.
// Prints tx hashes and gas; record: docs/measurements/season3-confirm-*.json
import { connectProvider, deployerWallet, makeSdk, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, measurementFile, send } from "./season-lib.mjs";
import { at, bump, ethers, INSTANCE, loadRecord, publicProof, V3_ART } from "./season3-lib.mjs";

const args = parseArgs(process.argv.slice(2));
if (args.instance == null) throw new Error("give --instance public|rehearsal|trial");
const address = loadRecord()?.vault?.address;
if (!address) throw new Error(`no ${INSTANCE} V3 vault: run season3-deploy.mjs --instance ${INSTANCE} first`);
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const sender = deployerWallet(provider);
const vault = new ethers.Contract(address, V3_ART.abi, sender);

let s;
if (args.season != null) s = Number(args.season);
else {
  const cur = await vault.currentSeason();
  if (!cur.open) {
    console.log("no season is open: give --season n");
    provider.destroy();
    process.exit(0);
  }
  s = Number(cur.season);
}
const pending = [...(await at(vault, "pendingDeposits", s))].map(Number);
if (pending.length === 0) {
  console.log(`season ${s}: no pending deposit`);
  provider.destroy();
  process.exit(0);
}
const out = { kind: "season3-confirm", instance: INSTANCE, at: new Date().toISOString(), rpcUrl, vault: address, season: s, pending, results: [], txs: [] };
const outFile = measurementFile(`season3-confirm-${INSTANCE}-s${s}`);
try {
  const { sdk } = await makeSdk("alpha", { signer: sender, rpcUrl });
  for (const id of pending) {
    const d = await at(vault, "getDeposit", id);
    const p = await publicProof(sdk, [d.paid]);
    const paid = Boolean(p.values[0]);
    const r = await send(out.txs, vault, `confirm(${id}) from ${d.from} [${paid ? "paid" : "not paid"}]`, "confirm", [id, p.cleartexts, p.proof]);
    bump(r.receipt);
    out.results.push({ depositId: id, from: d.from, kind: Number(d.kind), paid, tx: r.rec.tx, gasUsed: r.rec.gasUsed });
  }
  const info = await at(vault, "seasonInfo", s);
  out.after = { confirmed: info.confirmed.toString(), pendingTickets: info.pendingTickets.toString(), pool: info.pool.toString() };
  console.log(`season ${s}: confirmed ${out.after.confirmed}, pending ${out.after.pendingTickets}, pool ${ethers.formatUnits(info.pool, 6)}`);
} catch (e) {
  out.error = shortError(e);
  console.error("failed:", out.error);
  process.exitCode = 1;
} finally {
  writeJson(outFile, out);
  console.log("record:", outFile);
  provider.destroy();
}
