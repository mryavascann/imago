// Deploys BattleLib (linked library) and BattleHarness to Sepolia once; writes deployments/sepolia-battle.json.
// Usage: node deploy-battle.mjs [--battlelib <address> --battlelib-tx <hash>] [--force]
//   --battlelib reuses an already deployed BattleLib after checking that its runtime code matches the artifact
//   (gas-cap-check.mjs --battlelib deploys one as a side effect of the cap test).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, EXPLORER, HERE, parseArgs, REPO_ROOT, secondsSince, writeJson } from "./lib.mjs";

export const BATTLE_DEPLOYMENT_FILE = join(HERE, "deployments", "sepolia-battle.json");
const ARTIFACTS = join(REPO_ROOT, "contracts", "artifacts", "contracts");
const LIB_ARTIFACT = join(ARTIFACTS, "BattleLib.sol", "BattleLib.json");
const HARNESS_ARTIFACT = join(ARTIFACTS, "test", "BattleHarness.sol", "BattleHarness.json");
const TX_GAS_CAP = 16_777_216n;

const args = parseArgs(process.argv.slice(2));
if (existsSync(BATTLE_DEPLOYMENT_FILE) && !args.force) {
  console.error(`Deployment already recorded at ${BATTLE_DEPLOYMENT_FILE}. Use --force to deploy again.`);
  process.exit(1);
}

const load = (p) => JSON.parse(readFileSync(p, "utf8"));
const lib = load(LIB_ARTIFACT);
const harness = load(HARNESS_ARTIFACT);
const runtimeBytes = (a) => (a.deployedBytecode.length - 2) / 2;

/** Replaces every library placeholder of `artifact.bytecode` with the given addresses ({ "file": { "Lib": addr } }). */
function link(artifact, addresses) {
  let code = artifact.bytecode.slice(2);
  for (const [file, libs] of Object.entries(artifact.linkReferences ?? {})) {
    for (const [name, refs] of Object.entries(libs)) {
      const addr = addresses[file]?.[name];
      if (!addr) throw new Error(`no address for ${file}:${name}`);
      const bare = ethers.getAddress(addr).slice(2).toLowerCase();
      for (const { start, length } of refs) {
        if (length !== 20) throw new Error("unexpected link length");
        code = code.slice(0, start * 2) + bare + code.slice((start + length) * 2);
      }
    }
  }
  if (code.includes("__$")) throw new Error("unlinked placeholder left");
  return "0x" + code;
}

const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const balanceBefore = await provider.getBalance(wallet.address);
console.log(`rpc ${rpcUrl}\ndeployer ${wallet.address}\nbalance before ${ethers.formatEther(balanceBefore)} ETH`);

async function deploy(name, data, runtime) {
  const gasEstimate = await provider.estimateGas({ from: wallet.address, data });
  console.log(`${name}: runtime ${runtime} bytes, eth_estimateGas ${gasEstimate} (${((Number(gasEstimate) / Number(TX_GAS_CAP)) * 100).toFixed(1)}% of 2^24)`);
  const t0 = performance.now();
  const tx = await wallet.sendTransaction({ data, gasLimit: (gasEstimate * 11n) / 10n });
  console.log(`  tx ${EXPLORER}/tx/${tx.hash}`);
  const receipt = await tx.wait(1);
  if (receipt.status !== 1) throw new Error(`${name} deploy failed`);
  const rec = {
    address: receipt.contractAddress,
    txHash: tx.hash,
    block: receipt.blockNumber,
    runtimeBytes: runtime,
    gasEstimate: gasEstimate.toString(),
    gasUsed: receipt.gasUsed.toString(),
    costWei: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(),
    confirmSeconds: secondsSince(t0),
  };
  console.log(`  ${name} at ${rec.address}  gasUsed ${rec.gasUsed}  ${rec.confirmSeconds}s`);
  return rec;
}

let libRec;
if (args.battlelib) {
  const address = ethers.getAddress(args.battlelib);
  const onChain = (await provider.getCode(address)).toLowerCase();
  // A library's runtime code starts with PUSH20 <own address> (call protection): mask those 20 bytes.
  const expected = lib.deployedBytecode.toLowerCase();
  const mask = (c) => c.slice(0, 4) + "00".repeat(20) + c.slice(44);
  if (mask(onChain) !== mask(expected)) throw new Error(`code at ${address} does not match the BattleLib artifact`);
  const txHash = args["battlelib-tx"];
  const receipt = txHash ? await provider.getTransactionReceipt(txHash) : null;
  libRec = {
    address,
    txHash: txHash ?? null,
    block: receipt?.blockNumber ?? null,
    runtimeBytes: runtimeBytes(lib),
    gasEstimate: null,
    gasUsed: receipt?.gasUsed.toString() ?? null,
    costWei: receipt ? (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString() : null,
    reused: true,
  };
  console.log(`BattleLib reused at ${address} (code matches artifact; gasUsed ${libRec.gasUsed})`);
} else {
  libRec = await deploy("BattleLib", lib.bytecode, runtimeBytes(lib));
}

const harnessData = link(harness, { "project/contracts/BattleLib.sol": { BattleLib: libRec.address } });
const harnessRec = await deploy("BattleHarness", harnessData, runtimeBytes(harness));

const balanceAfter = await provider.getBalance(wallet.address);
const record = {
  network: "sepolia",
  chainId: 11155111,
  deployer: wallet.address,
  timestamp: new Date().toISOString(),
  rpcUrl,
  BattleLib: libRec,
  BattleHarness: harnessRec,
  balanceBeforeWei: balanceBefore.toString(),
  balanceAfterWei: balanceAfter.toString(),
};
writeJson(BATTLE_DEPLOYMENT_FILE, record);
console.log(`balance after ${ethers.formatEther(balanceAfter)} ETH (spent ${ethers.formatEther(balanceBefore - balanceAfter)} ETH)\nwritten ${BATTLE_DEPLOYMENT_FILE}`);
provider.destroy();
