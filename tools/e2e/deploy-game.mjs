// Deploys BattleLib (linked library) and ImagoGame to Sepolia once.
// Writes tools/e2e/deployments/sepolia-game.json (full record) and, for the frontend, deployments/sepolia.json plus
// deployments/abi/{ImagoGame,BattleLib}.json at the repo root.
// Usage: node deploy-game.mjs [--battlelib <address> --battlelib-tx <hash> [--battlelib-estimate <gas>]] [--dry-run] [--force]
//   Without --battlelib, the BattleLib recorded in deployments/sepolia-battle.json is reused only if its runtime code
//   equals the current artifact (own-address prefix masked); otherwise a fresh BattleLib is deployed.
//   --dry-run: estimate both creations and stop (sends nothing).
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, EXPLORER, HERE, linkBytecode, parseArgs, REPO_ROOT, secondsSince, writeJson } from "./lib.mjs";

export const GAME_DEPLOYMENT_FILE = join(HERE, "deployments", "sepolia-game.json");
const ROOT_DEPLOYMENTS = join(REPO_ROOT, "deployments");
const ARTIFACTS = join(REPO_ROOT, "contracts", "artifacts");
const LIB_ARTIFACT = join(ARTIFACTS, "contracts", "BattleLib.sol", "BattleLib.json");
const GAME_ARTIFACT = join(ARTIFACTS, "contracts", "ImagoGame.sol", "ImagoGame.json");
const LIB_KEY_FILE = "project/contracts/BattleLib.sol";
const TX_GAS_CAP = 16_777_216n;

const args = parseArgs(process.argv.slice(2));
if (existsSync(GAME_DEPLOYMENT_FILE) && !args.force && !args["dry-run"]) {
  console.error(`Deployment already recorded at ${GAME_DEPLOYMENT_FILE}. Use --force to deploy again.`);
  process.exit(1);
}

const load = (p) => JSON.parse(readFileSync(p, "utf8"));
const lib = load(LIB_ARTIFACT);
const game = load(GAME_ARTIFACT);
const runtimeBytes = (a) => (a.deployedBytecode.length - 2) / 2;
const buildInfo = load(join(ARTIFACTS, "build-info", `${game.buildInfoId}.json`));
const compiler = {
  solc: buildInfo.solcLongVersion ?? buildInfo.solcVersion,
  settings: { evmVersion: buildInfo.input.settings.evmVersion, optimizer: buildInfo.input.settings.optimizer, viaIR: buildInfo.input.settings.viaIR ?? false },
  buildInfoId: game.buildInfoId,
};
const git = (cmd) => execSync(`git ${cmd}`, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
const commit = git("rev-parse HEAD");
const contractsDirty = git("status --porcelain -- contracts/contracts packages/rules/src") !== "";

const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const balanceBefore = await provider.getBalance(wallet.address);
console.log(`rpc ${rpcUrl}\ndeployer ${wallet.address}\nbalance before ${ethers.formatEther(balanceBefore)} ETH`);
console.log(`commit ${commit}${contractsDirty ? " (contracts dirty!)" : ""}  solc ${compiler.solc}  ${JSON.stringify(compiler.settings)}`);

const mask = (c) => c.toLowerCase().slice(0, 4) + "00".repeat(20) + c.toLowerCase().slice(44);
async function libMatches(address) {
  const onChain = await provider.getCode(address);
  return onChain !== "0x" && mask(onChain) === mask(lib.deployedBytecode);
}

/** Block by number, re-read while a lagging RPC node does not have it yet. */
async function blockAt(n) {
  for (let k = 0; k < 30; k++) {
    const b = await provider.getBlock(n);
    if (b) return b;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`block ${n} not visible`);
}

async function estimateCreation(name, data, runtime) {
  const gasEstimate = await provider.estimateGas({ from: wallet.address, data });
  console.log(`${name}: runtime ${runtime} bytes, initcode ${(data.length - 2) / 2} bytes, eth_estimateGas ${gasEstimate} (${((Number(gasEstimate) / Number(TX_GAS_CAP)) * 100).toFixed(1)}% of 2^24)`);
  return gasEstimate;
}

async function deploy(name, data, runtime) {
  const gasEstimate = await estimateCreation(name, data, runtime);
  const t0 = performance.now();
  const tx = await wallet.sendTransaction({ data, gasLimit: (gasEstimate * 11n) / 10n });
  console.log(`  tx ${EXPLORER}/tx/${tx.hash}`);
  const receipt = await tx.wait(1);
  if (receipt.status !== 1) throw new Error(`${name} deploy failed`);
  const block = await blockAt(receipt.blockNumber);
  const rec = {
    address: receipt.contractAddress,
    txHash: tx.hash,
    block: receipt.blockNumber,
    blockTimestamp: new Date(block.timestamp * 1000).toISOString(),
    runtimeBytes: runtime,
    gasEstimate: gasEstimate.toString(),
    gasUsed: receipt.gasUsed.toString(),
    effectiveGasPrice: (receipt.gasPrice ?? 0n).toString(),
    costWei: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(),
    confirmSeconds: secondsSince(t0),
  };
  console.log(`  ${name} at ${rec.address}  gasUsed ${rec.gasUsed}  block ${rec.block}  ${rec.confirmSeconds}s`);
  return rec;
}

// ---- BattleLib: reuse only if identical ----
let libRec;
const candidate = args.battlelib ?? (existsSync(join(HERE, "deployments", "sepolia-battle.json")) ? load(join(HERE, "deployments", "sepolia-battle.json")).BattleLib.address : null);
if (candidate && (await libMatches(ethers.getAddress(candidate)))) {
  const address = ethers.getAddress(candidate);
  const txHash = args["battlelib-tx"] ?? null;
  const receipt = txHash ? await provider.getTransactionReceipt(txHash) : null;
  const block = receipt ? await blockAt(receipt.blockNumber) : null;
  libRec = {
    address,
    txHash,
    block: receipt?.blockNumber ?? null,
    blockTimestamp: block ? new Date(block.timestamp * 1000).toISOString() : null,
    runtimeBytes: runtimeBytes(lib),
    gasEstimate: args["battlelib-estimate"] ?? null,
    gasUsed: receipt?.gasUsed.toString() ?? null,
    effectiveGasPrice: receipt ? (receipt.gasPrice ?? 0n).toString() : null,
    costWei: receipt ? (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString() : null,
    reused: true,
  };
  console.log(`BattleLib reused at ${address} (runtime code equals the artifact)`);
} else {
  if (candidate) console.log(`BattleLib at ${candidate} differs from the current artifact: deploying a fresh one`);
  if (args["dry-run"]) {
    await estimateCreation("BattleLib", lib.bytecode, runtimeBytes(lib));
    // Link against a placeholder address only to estimate the game's creation (library calls are not executed).
    await estimateCreation("ImagoGame", linkBytecode(game, { [LIB_KEY_FILE]: { BattleLib: wallet.address } }), runtimeBytes(game));
    provider.destroy();
    process.exit(0);
  }
  libRec = await deploy("BattleLib", lib.bytecode, runtimeBytes(lib));
  if (!(await libMatches(libRec.address))) throw new Error("deployed BattleLib code does not match the artifact");
}

const gameData = linkBytecode(game, { [LIB_KEY_FILE]: { BattleLib: libRec.address } });
if (args["dry-run"]) {
  await estimateCreation("ImagoGame", gameData, runtimeBytes(game));
  provider.destroy();
  process.exit(0);
}
const gameRec = await deploy("ImagoGame", gameData, runtimeBytes(game));

// Sanity: constants readable, counters zero.
const g = new ethers.Contract(gameRec.address, game.abi, provider);
const sanity = { LIFESPAN: Number(await g.LIFESPAN({ blockTag: gameRec.block })), creatureCount: Number(await g.creatureCount({ blockTag: gameRec.block })) };
console.log(`sanity ${JSON.stringify(sanity)}`);

const balanceAfter = await provider.getBalance(wallet.address);
const record = {
  network: "sepolia",
  chainId: 11155111,
  deployer: wallet.address,
  timestamp: new Date().toISOString(),
  rpcUrl,
  commit,
  contractsDirty,
  compiler,
  BattleLib: libRec,
  ImagoGame: gameRec,
  sanity,
  balanceBeforeWei: balanceBefore.toString(),
  balanceAfterWei: balanceAfter.toString(),
  spentWei: (balanceBefore - balanceAfter).toString(),
};
writeJson(GAME_DEPLOYMENT_FILE, record);

// Frontend-facing deployment info (repo root), independent of web/.
writeJson(join(ROOT_DEPLOYMENTS, "sepolia.json"), {
  chainId: 11155111,
  game: gameRec.address,
  battleLib: libRec.address,
  deployBlock: gameRec.block,
  deployedAt: gameRec.blockTimestamp,
  commit,
});
writeJson(join(ROOT_DEPLOYMENTS, "abi", "ImagoGame.json"), game.abi);
writeJson(join(ROOT_DEPLOYMENTS, "abi", "BattleLib.json"), lib.abi);

console.log(`balance after ${ethers.formatEther(balanceAfter)} ETH (spent ${ethers.formatEther(balanceBefore - balanceAfter)} ETH)`);
console.log(`written ${GAME_DEPLOYMENT_FILE}\nwritten ${join(ROOT_DEPLOYMENTS, "sepolia.json")} and deployments/abi/*.json`);
provider.destroy();
