// Deploys a TRIAL SeasonVaultV3 to Sepolia (never the public vault; deployments/sepolia.json is not touched).
//   node season3-deploy.mjs [--first-length <s>] [--length <s>] [--genesis <unix> | --round <s>]
//       defaults: first season 1500 s, later seasons 480 s, genesis = the next multiple of --round (default 300 s)
//       at least 180 s away, so season boundaries fall on round marks (the public vault would use a round hour,
//       e.g. --genesis <14:00 UTC>). Record: tools/e2e/deployments/sepolia-season3-trial.json. Re-running does not
//       deploy again.
// Parameters: game = deployments/sepolia.json, token cUSDTMock, treasury = deployer, and V2's deployed shape (price
// 3 cUSDT, careers 5, maxTickets 100, paidBps 5000, weights 60/35/25 + 12/7/4/2/0 at bands 100/500/1000/3000/5000,
// seed 20 cUSDT/season).
import { connectProvider, deployerWallet, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, CUSDT, link, measurementFile } from "./season-lib.mjs";
import { ethers, FAUCET, GAME, loadRecord, saveRecord, V2_PARAMS, V3_ART } from "./season3-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const deployer = deployerWallet(provider);
const out = { kind: "season3-deploy-trial", at: new Date().toISOString(), rpcUrl, txs: [] };
const outFile = measurementFile("season3-deploy-trial");

try {
  const rec = loadRecord();
  if (rec?.vault) {
    console.log(`  trial vault already at ${rec.vault.address} (block ${rec.vault.block})`);
    out.vault = rec.vault;
    throw Object.assign(new Error("already deployed"), { done: true });
  }
  const now = (await provider.getBlock("latest")).timestamp;
  const firstLength = Number(args["first-length"] ?? 1500);
  const length = Number(args.length ?? 480);
  const round = Number(args.round ?? 300);
  const genesis = args.genesis != null ? Number(args.genesis) : Math.ceil((now + 180) / round) * round;
  const config = { ...V2_PARAMS, genesis, firstLength, length };
  const f = new ethers.ContractFactory(V3_ART.abi, V3_ART.bytecode, deployer);
  const t0 = performance.now();
  const c = await f.deploy(GAME, CUSDT, deployer.address, config); // contract creation: exempt from the 14 M rule (code deposit)
  const receipt = await c.deploymentTransaction().wait(1);
  const address = await c.getAddress();
  const size = (V3_ART.deployedBytecode.length - 2) / 2;
  const vault = { address, tx: receipt.hash, block: receipt.blockNumber, gasUsed: Number(receipt.gasUsed), seconds: Number(((performance.now() - t0) / 1000).toFixed(1)), genesis, genesisUtc: new Date(genesis * 1000).toISOString(), firstLength, length, runtimeBytes: size };
  out.txs.push({ label: "SeasonVaultV3 deploy", ...vault });
  out.vault = vault;
  console.log(`  [deploy] SeasonVaultV3 (trial) at ${address}  block ${receipt.blockNumber}  tx ${receipt.hash}  gas ${receipt.gasUsed}  genesis ${vault.genesisUtc}`);
  const params = { ...V2_PARAMS, price: V2_PARAMS.price.toString(), seedPerSeason: V2_PARAMS.seedPerSeason.toString(), genesis, firstLength, length };
  saveRecord({ kind: "season3-trial", chainId: 11155111, game: GAME, token: CUSDT, faucet: FAUCET, treasury: deployer.address, params, vault, links: { vault: link("address", address) } });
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
