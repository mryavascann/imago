// Deploys SeasonVaultV2 to Sepolia.
//   node season2-deploy.mjs --instance trial [--first-length <s>] [--length <s>]
//       genesis = now + ~3 min, firstLength = length = 40 min unless given; record: tools/e2e/deployments/sepolia-season2-trial.json
//       (never deployments/sepolia.json). Re-running does not deploy again.
//   node season2-deploy.mjs --instance public --first-length <s> --length <s> [--genesis <unix>]
//       the public instance: lengths have NO default (the owner decides); record:
//       tools/e2e/deployments/sepolia-season2.json. The site does not see it yet.
//   node season2-deploy.mjs --instance public --publish
//       writes seasonVault, seasonFaucet, seasonToken, seasonDeployBlock into deployments/sepolia.json (what the
//       site reads): run it once the vault is funded and checked.
// Parameters (both): game = deployments/sepolia.json, token cUSDTMock, treasury = deployer, price 3 cUSDT, careers 5,
// maxTickets 100, paidBps 5000, weights 60/35/25 + 12/7/4/2/0 at bands 100/500/1000/3000/5000, seed 20 cUSDT/season.
import { readFileSync, writeFileSync } from "node:fs";
import { connectProvider, deployerWallet, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, CUSDT, link, measurementFile } from "./season-lib.mjs";
import { ethers, FAUCET, GAME, loadRecord, ROOT_DEPLOYMENT, saveRecord, V2_ART, V2_PARAMS } from "./season2-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const instance = String(args.instance ?? "");
if (!["trial", "public"].includes(instance)) throw new Error("give --instance trial|public");
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const deployer = deployerWallet(provider);
const out = { kind: `season2-deploy-${instance}`, at: new Date().toISOString(), rpcUrl, txs: [] };
const outFile = measurementFile(`season2-deploy-${instance}`);

try {
  let firstLength;
  let length;
  let genesis;
  const now = (await provider.getBlock("latest")).timestamp;
  if (instance === "public" && args.publish) {
    const rec = loadRecord();
    if (!rec?.vault) throw new Error("no public vault to publish: deploy it first");
    const root = JSON.parse(readFileSync(ROOT_DEPLOYMENT, "utf8"));
    Object.assign(root, { seasonVault: rec.vault.address, seasonFaucet: FAUCET, seasonToken: CUSDT, seasonDeployBlock: rec.vault.block });
    writeFileSync(ROOT_DEPLOYMENT, JSON.stringify(root, null, 2) + "\n", "utf8");
    out.vault = rec.vault;
    console.log(`  published ${rec.vault.address} (block ${rec.vault.block}) into deployments/sepolia.json`);
    throw Object.assign(new Error("published"), { done: true });
  }
  if (instance === "trial") {
    const rec = loadRecord();
    if (rec?.vault) {
      console.log(`  trial vault already at ${rec.vault.address} (block ${rec.vault.block})`);
      out.vault = rec.vault;
      throw Object.assign(new Error("already deployed"), { done: true });
    }
    firstLength = Number(args["first-length"] ?? 2400);
    length = Number(args.length ?? 2400);
    genesis = now + 180;
  } else {
    if (!args["first-length"] || !args.length) throw new Error("public: give --first-length <seconds> and --length <seconds> (no defaults)");
    firstLength = Number(args["first-length"]);
    length = Number(args.length);
    genesis = Number(args.genesis ?? now + 300);
    const root = JSON.parse(readFileSync(ROOT_DEPLOYMENT, "utf8"));
    if (root.seasonVault && !args.force) throw new Error(`deployments/sepolia.json already has seasonVault ${root.seasonVault} (use --force)`);
    if (loadRecord()?.vault && !args.force) throw new Error(`the public vault is already at ${loadRecord().vault.address} (publish it with --publish, or use --force)`);
  }
  const config = { ...V2_PARAMS, genesis, firstLength, length };
  const ctor = [GAME, CUSDT, deployer.address, config];
  const f = new ethers.ContractFactory(V2_ART.abi, V2_ART.bytecode, deployer);
  const t0 = performance.now();
  const c = await f.deploy(...ctor); // contract creation: exempt from the 14 M rule (code-deposit state gas)
  const receipt = await c.deploymentTransaction().wait(1);
  const address = await c.getAddress();
  const vault = { address, tx: receipt.hash, block: receipt.blockNumber, gasUsed: Number(receipt.gasUsed), seconds: Number(((performance.now() - t0) / 1000).toFixed(1)), genesis, firstLength, length };
  out.txs.push({ label: "SeasonVaultV2 deploy", ...vault });
  out.vault = vault;
  console.log(`  [deploy] SeasonVaultV2 (${instance}) at ${address}  block ${receipt.blockNumber}  tx ${receipt.hash}  gas ${receipt.gasUsed}`);
  const params = { ...V2_PARAMS, price: V2_PARAMS.price.toString(), seedPerSeason: V2_PARAMS.seedPerSeason.toString(), genesis, firstLength, length };
  if (instance === "trial") {
    saveRecord({ kind: "season2-trial", chainId: 11155111, game: GAME, token: CUSDT, faucet: FAUCET, treasury: deployer.address, params, vault, links: { vault: link("address", address) } });
  } else {
    // The run record first; deployments/sepolia.json (what the site reads) only with --publish, so the vault can be
    // funded and checked before the Ranked screen turns on.
    saveRecord({ kind: "season2-public", chainId: 11155111, game: GAME, token: CUSDT, faucet: FAUCET, treasury: deployer.address, params, vault, links: { vault: link("address", address) } });
    out.params = params;
  }
} catch (err) {
  if (!err.done) {
    out.fatal = shortError(err);
    console.error(`FATAL: ${out.fatal}`);
  }
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
