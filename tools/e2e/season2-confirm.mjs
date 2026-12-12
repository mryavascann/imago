// Resolves the pending deposits of a SeasonVaultV2 season while it is still open: what ANYONE can run (the sender
// here is the deployer, only as a payer of gas). A ticket stays "waiting for proof" when its buyer left the page
// between `buyTicket` and `confirm`; `confirm` only records what the KMS public decryption of the deposit's `paid`
// handle says (paid: the ticket counts and its price joins the pool; not paid: the ticket is deleted).
//   node season2-confirm.mjs --instance public [--season n]     (default: the open season)
// Prints tx hashes and gas; record: docs/measurements/season2-confirm-*.json
import { readFileSync } from "node:fs";
import { connectProvider, deployerWallet, makeSdk, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, measurementFile, send } from "./season-lib.mjs";
import { at, bump, ethers, loadRecord, publicProof, ROOT_DEPLOYMENT, V2_ART } from "./season2-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const instance = String(args.instance ?? "");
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
const sender = deployerWallet(provider);
const vault = new ethers.Contract(address, V2_ART.abi, sender);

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
const out = { kind: "season2-confirm", at: new Date().toISOString(), rpcUrl, vault: address, season: s, pending, txs: [] };
const outFile = measurementFile(`season2-confirm-s${s}`);
try {
  const { sdk } = await makeSdk("alpha", { signer: sender, rpcUrl });
  for (const id of pending) {
    const d = await at(vault, "getDeposit", id);
    const p = await publicProof(sdk, [d.paid]);
    const paid = Boolean(p.values[0]);
    const r = await send(out.txs, vault, `confirm(${id}) from ${d.from} [${paid ? "paid" : "not paid"}]`, "confirm", [id, p.cleartexts, p.proof]);
    bump(r.receipt);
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
