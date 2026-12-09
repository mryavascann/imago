// Deploys the ImagoGame units to Sepolia once, in link order, links them, and verifies each on Sourcify.
//   m2 (current contracts): BattleLib -> ExitLib -> CareerLib (linked to BattleLib, ExitLib) -> ImagoGame (linked to
//   CareerLib, ExitLib). Link order comes from the artifacts' linkReferences; a unit is deployed only after every
//   library it links to.
// Usage: node deploy-game.mjs --deployment m2|rc|final [--dry-run] [--force] [--skip-verify]
//   --dry-run      estimate every creation (unlinked libraries are linked to a placeholder address) and stop.
//   Resume         each deployed unit is recorded at once in tools/e2e/deployments/sepolia-game-<name>.partial.json;
//                  a rerun reuses a recorded unit only if its on-chain runtime code equals the linked artifact.
// Writes (never the m1 / m2 files):
//   tools/e2e/deployments/sepolia-game-<name>.json      full record (txs, gas, compiler, Sourcify status)
//   deployments/sepolia-<name>.json                     { chainId, game, battleLib, exitLib, careerLib, deployBlock, deployedAt, commit }
//   deployments/abi-<name>/{ImagoGame,BattleLib,ExitLib,CareerLib}.json
//   final (the deployment the web app reads): deployments/sepolia.json and deployments/abi/ instead, written as
//   soon as the game is deployed and its sanity read (before the Sourcify verification); the release candidate's
//   pair that was there is kept as deployments/sepolia-rc.json and deployments/abi-rc/.
// The m1 deployment (0xa77D…4637, BattleLib + ImagoGame) was made by the previous version of this script (git history).
import { execSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, EXPLORER, HERE, parseArgs, REPO_ROOT, secondsSince, shortError, sleep, writeJson } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const NAME = String(args.deployment ?? "");
if (!NAME || NAME === "m1") {
  console.error("Give --deployment <name> (e.g. m2). m1 is the existing deployment and is never redeployed or overwritten.");
  process.exit(1);
}
const OUT = join(HERE, "deployments", `sepolia-game-${NAME}.json`);
const PARTIAL = join(HERE, "deployments", `sepolia-game-${NAME}.partial.json`);
const WEB = NAME === "final"; // the deployment the web app reads (the release candidate `rc` read it before)
const ROOT_OUT = join(REPO_ROOT, "deployments", WEB ? "sepolia.json" : `sepolia-${NAME}.json`);
const ABI_DIR = join(REPO_ROOT, "deployments", WEB ? "abi" : `abi-${NAME}`);
if (existsSync(OUT) && !args.force && !args["dry-run"]) {
  console.error(`Deployment already recorded at ${OUT}. Use --force to deploy again.`);
  process.exit(1);
}

const ARTIFACTS = join(REPO_ROOT, "contracts", "artifacts");
const UNITS = ["BattleLib", "ExitLib", "CareerLib", "ImagoGame"];
const load = (p) => JSON.parse(readFileSync(p, "utf8"));
const art = Object.fromEntries(UNITS.map((u) => [u, load(join(ARTIFACTS, "contracts", `${u}.sol`, `${u}.json`))]));
const fileOf = (u) => `project/contracts/${u}.sol`;
const runtimeBytes = (u) => (art[u].deployedBytecode.length - 2) / 2;
const linksOf = (u) => Object.values(art[u].linkReferences ?? {}).flatMap((libs) => Object.keys(libs));
// link order check: every unit's libraries come before it
UNITS.forEach((u, i) => {
  for (const l of linksOf(u)) if (UNITS.indexOf(l) < 0 || UNITS.indexOf(l) > i) throw new Error(`${u} links ${l}, which is not deployed before it`);
});

function link(code, refs, addresses) {
  let c = code.slice(2);
  for (const [file, libs] of Object.entries(refs ?? {})) {
    for (const [name, list] of Object.entries(libs)) {
      const addr = addresses[name];
      if (!addr) throw new Error(`no address for ${file}:${name}`);
      const bare = ethers.getAddress(addr).slice(2).toLowerCase();
      for (const { start, length } of list) {
        if (length !== 20) throw new Error("unexpected link length");
        c = c.slice(0, start * 2) + bare + c.slice((start + length) * 2);
      }
    }
  }
  if (c.includes("__$")) throw new Error("unlinked placeholder left");
  return "0x" + c;
}
const initCode = (u, addrs) => link(art[u].bytecode, art[u].linkReferences, addrs);
const runtimeCode = (u, addrs) => link(art[u].deployedBytecode, art[u].deployedLinkReferences, addrs);

const compilerOf = (u) => {
  const bi = load(join(ARTIFACTS, "build-info", `${art[u].buildInfoId}.json`));
  return { solc: bi.solcLongVersion ?? bi.solcVersion, settings: { evmVersion: bi.input.settings.evmVersion, optimizer: bi.input.settings.optimizer, viaIR: bi.input.settings.viaIR ?? false }, buildInfoId: art[u].buildInfoId };
};
const git = (cmd) => execSync(`git ${cmd}`, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
const commit = git("rev-parse HEAD");
const contractsDirty = git("status --porcelain -- contracts/contracts packages/rules/src") !== "";

const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const balanceBefore = await provider.getBalance(wallet.address);
console.log(`rpc ${rpcUrl}\ndeployer ${wallet.address}\nbalance before ${ethers.formatEther(balanceBefore)} ETH`);
console.log(`deployment ${NAME}; commit ${commit}${contractsDirty ? " (contracts dirty!)" : ""}; units ${UNITS.map((u) => `${u} ${runtimeBytes(u)} B`).join(", ")}`);

// library code starts with PUSH20 <own address> (call protection): mask it when comparing
const mask = (c) => c.toLowerCase().slice(0, 4) + "00".repeat(20) + c.toLowerCase().slice(44);
async function codeMatches(u, address, addrs) {
  const onChain = await provider.getCode(address);
  const want = runtimeCode(u, addrs);
  return onChain !== "0x" && (u === "ImagoGame" ? onChain.toLowerCase() === want.toLowerCase() : mask(onChain) === mask(want));
}

async function blockAt(n) {
  for (let k = 0; k < 60; k++) {
    const b = await provider.getBlock(n).catch(() => null);
    if (b) return b;
    await sleep(1000);
  }
  throw new Error(`block ${n} not visible`);
}

async function estimateCreation(u, data) {
  const gasEstimate = await provider.estimateGas({ from: wallet.address, data });
  console.log(`${u}: runtime ${runtimeBytes(u)} bytes, initcode ${(data.length - 2) / 2} bytes, eth_estimateGas ${gasEstimate} (${((Number(gasEstimate) / 16_777_216) * 100).toFixed(1)}% of 2^24)`);
  return gasEstimate;
}

async function deploy(u, data) {
  const gasEstimate = await estimateCreation(u, data);
  const t0 = performance.now();
  const tx = await wallet.sendTransaction({ data, gasLimit: (gasEstimate * 11n) / 10n });
  console.log(`  tx ${EXPLORER}/tx/${tx.hash}`);
  const receipt = await tx.wait(1);
  if (receipt.status !== 1) throw new Error(`${u} deploy failed`);
  const confirmSeconds = secondsSince(t0);
  const block = await blockAt(receipt.blockNumber);
  const rec = {
    address: receipt.contractAddress,
    txHash: tx.hash,
    block: receipt.blockNumber,
    blockTimestamp: new Date(block.timestamp * 1000).toISOString(),
    runtimeBytes: runtimeBytes(u),
    initcodeBytes: (data.length - 2) / 2,
    links: linksOf(u),
    gasEstimate: gasEstimate.toString(),
    gasUsed: receipt.gasUsed.toString(),
    pctOfCapUsed: Number(((Number(receipt.gasUsed) / 16_777_216) * 100).toFixed(1)),
    effectiveGasPrice: (receipt.gasPrice ?? 0n).toString(),
    costWei: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(),
    confirmSeconds,
    compiler: compilerOf(u),
  };
  console.log(`  ${u} at ${rec.address}  gasUsed ${rec.gasUsed}  block ${rec.block}  ${rec.confirmSeconds}s`);
  return rec;
}

// ---- dry run ----
if (args["dry-run"]) {
  const placeholder = Object.fromEntries(UNITS.map((u) => [u, wallet.address]));
  for (const u of UNITS) await estimateCreation(u, initCode(u, placeholder));
  provider.destroy();
  process.exit(0);
}

// ---- deploy in order (resume from the partial record) ----
const partial = existsSync(PARTIAL) ? load(PARTIAL) : { commit, units: {} };
if (partial.commit !== commit) throw new Error(`partial record ${PARTIAL} is from commit ${partial.commit}; delete it to start over`);
const addrs = {};
const recs = {};
for (const u of UNITS) {
  const prev = partial.units[u];
  if (prev && (await codeMatches(u, prev.address, addrs))) {
    console.log(`${u}: reusing ${prev.address} from the partial record (runtime code equals the linked artifact)`);
    recs[u] = { ...prev, reused: true };
  } else {
    recs[u] = await deploy(u, initCode(u, addrs));
    for (let k = 0; k < 20 && !(await codeMatches(u, recs[u].address, addrs)); k++) {
      if (k === 19) throw new Error(`deployed ${u} code does not match the linked artifact`);
      await sleep(1500); // lagging node
    }
    partial.units[u] = recs[u];
    writeJson(PARTIAL, partial);
  }
  addrs[u] = recs[u].address;
}

// ---- sanity (pinned to the game's block) ----
const g = new ethers.Contract(addrs.ImagoGame, art.ImagoGame.abi, provider);
const at = { blockTag: recs.ImagoGame.block };
const sanity = {
  LIFESPAN: Number(await g.LIFESPAN(at)),
  creatureCount: Number(await g.creatureCount(at)),
  firstGameMode: Number(await g.MODE_FIRST_GAME(at)),
  firstGameRules: (await g.modeRules(0, at)).map(Number),
  stock: (await g.getStock(at)).length,
  ...(art.ImagoGame.abi.some((x) => x.name === "stockCount") ? { stockCount: Number(await g.stockCount(at)), SEED_MINTED: Number(await g.SEED_MINTED(at)) } : {}),
};
console.log(`sanity ${JSON.stringify(sanity)}`);

// Frontend-facing deployment info, written at once (the Sourcify verification below takes minutes). The final
// deployment first keeps the release candidate's pair as deployments/sepolia-rc.json + deployments/abi-rc/ (copied,
// then overwritten in place: the web dev server may be watching deployments/abi/).
if (WEB) {
  const rcRoot = join(REPO_ROOT, "deployments", "sepolia-rc.json");
  const rcAbi = join(REPO_ROOT, "deployments", "abi-rc");
  if (!existsSync(rcRoot)) {
    const cur = load(ROOT_OUT);
    if (cur.game === addrs.ImagoGame) throw new Error("deployments/sepolia.json already describes this deployment");
    writeFileSync(rcRoot, readFileSync(ROOT_OUT));
    cpSync(ABI_DIR, rcAbi, { recursive: true });
    console.log(`kept the release candidate as ${rcRoot} and ${rcAbi} (game ${cur.game})`);
  }
}
writeJson(ROOT_OUT, {
  chainId: 11155111,
  game: addrs.ImagoGame,
  battleLib: addrs.BattleLib,
  exitLib: addrs.ExitLib,
  careerLib: addrs.CareerLib,
  deployBlock: recs.ImagoGame.block,
  deployedAt: recs.ImagoGame.blockTimestamp,
  commit,
});
for (const u of UNITS) writeJson(join(ABI_DIR, `${u}.json`), art[u].abi);
console.log(`written ${ROOT_OUT} and ${ABI_DIR}`);

// ---- Sourcify (hardhat verify sourcify, one unit at a time) ----
const verification = { tool: "npx hardhat verify sourcify (Hardhat 3.24.0)", sourcify: {} };
if (!args["skip-verify"]) {
  const CONTRACTS = join(REPO_ROOT, "contracts");
  for (const u of UNITS) {
    const libFile = join(HERE, "deployments", `.libraries-${NAME}-${u}.cjs`);
    const libs = Object.fromEntries(linksOf(u).map((l) => [`${fileOf(l)}:${l}`, addrs[l]]));
    const cli = ["hardhat", "verify", "sourcify", "--network", "sepolia", "--contract", `contracts/${u}.sol:${u}`, "--creation-tx-hash", recs[u].txHash];
    if (linksOf(u).length) {
      // hardhat loads the libraries mapping as a module
      writeFileSync(libFile, `module.exports = ${JSON.stringify(libs)};\n`, "utf8");
      cli.push("--libraries-path", relative(CONTRACTS, libFile).replace(/\\/g, "/"));
    }
    cli.push(addrs[u]);
    let output;
    for (let k = 0; k < 3; k++) {
      try {
        output = execSync(`npx ${cli.map((x) => JSON.stringify(x)).join(" ")}`, { cwd: CONTRACTS, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 240_000 });
        break;
      } catch (err) {
        output = `${err.stdout ?? ""}${err.stderr ?? ""}`.trim() || shortError(err);
        if (/already verified/i.test(output)) break;
        await sleep(10_000);
      }
    }
    rmSync(libFile, { force: true });
    const status = await fetch(`https://sourcify.dev/server/v2/contract/11155111/${addrs[u]}`).then((r) => r.json()).catch((e) => ({ error: String(e) }));
    verification.sourcify[u] = {
      match: status.match ?? null,
      creationMatch: status.creationMatch ?? null,
      runtimeMatch: status.runtimeMatch ?? null,
      url: `https://sourcify.dev/server/repo-ui/11155111/${addrs[u]}`,
      cliOutput: output.split("\n").filter((l) => l.trim()).slice(-4).join(" | ").slice(0, 600),
    };
    console.log(`Sourcify ${u}: ${verification.sourcify[u].match ?? "?"} (creation ${verification.sourcify[u].creationMatch}, runtime ${verification.sourcify[u].runtimeMatch})`);
  }
}
verification.etherscan = "not attempted: needs an Etherscan API key";

const balanceAfter = await provider.getBalance(wallet.address);
const record = {
  network: "sepolia",
  chainId: 11155111,
  deployment: NAME,
  deployer: wallet.address,
  timestamp: new Date().toISOString(),
  rpcUrl,
  commit,
  contractsDirty,
  linkOrder: UNITS,
  ...recs,
  sanity,
  balanceBeforeWei: balanceBefore.toString(),
  balanceAfterWei: balanceAfter.toString(),
  spentWei: (balanceBefore - balanceAfter).toString(),
  verification,
};
writeJson(OUT, record);
rmSync(PARTIAL, { force: true });

console.log(`balance after ${ethers.formatEther(balanceAfter)} ETH (spent ${ethers.formatEther(balanceBefore - balanceAfter)} ETH)`);
console.log(`written ${OUT}`);
provider.destroy();
