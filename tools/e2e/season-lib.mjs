// Shared helpers for the Sepolia season trial (season-deploy.mjs, season-run.mjs): addresses, ABIs, the record file,
// and a small transaction sender that records hash, gas and wall time. Keys come only from lib.mjs (deployerWallet /
// envWallet), which read the repo-root .env internally; nothing here prints or writes a key.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { HERE, MEASUREMENTS_DIR, REPO_ROOT, secondsSince, shortError, sleep, writeJson, SEPOLIA_CHAIN_ID, EXPLORER } from "./lib.mjs";

export { EXPLORER };
export const GAME = "0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db";
export const CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";
export const USDT = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0";
// `--instance public` selects the public season (24 h first season, 7-day seasons; record sepolia-season.json);
// the default is the trial (25-minute seasons; record sepolia-season-trial.json).
const instanceAt = process.argv.indexOf("--instance");
export const INSTANCE = instanceAt >= 0 ? String(process.argv[instanceAt + 1]) : "trial";
// "rehearsal" is a season3-*.mjs instance (season3-lib.mjs); this module only tolerates it so season3 scripts can import it.
if (!["trial", "public", "rehearsal"].includes(INSTANCE)) throw new Error(`unknown --instance ${INSTANCE} (trial | public)`);
export const TRIAL_RECORD_FILE = join(HERE, "deployments", "sepolia-season-trial.json");
export const RECORD_FILE = INSTANCE === "public" ? join(HERE, "deployments", "sepolia-season.json") : INSTANCE === "trial" ? TRIAL_RECORD_FILE : null;
export const MAX_TX_GAS = 14_000_000n;

export const PARAMS = { price: 10_000_000n, careers: 3, firstLength: INSTANCE === "public" ? 86_400 : 1500, length: INSTANCE === "public" ? 604_800 : 1500, maxTickets: 32 };

const ART = (file, name) => JSON.parse(readFileSync(join(REPO_ROOT, "contracts", "artifacts", "contracts", "season", file, `${name}.json`), "utf8"));
export const VAULT_ART = ART("SeasonVault.sol", "SeasonVault");
export const FAUCET_ART = ART("Faucet.sol", "Faucet");
const gameAbiFile = join(REPO_ROOT, "deployments", "abi", "ImagoGame.json");
const gj = JSON.parse(readFileSync(gameAbiFile, "utf8"));
export const GAME_ABI = Array.isArray(gj) ? gj : gj.abi;

export const CUSDT_ABI = [
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function wrap(address to, uint256 amount)",
  "function decimals() view returns (uint8)",
  "function underlying() view returns (address)",
  "function rate() view returns (uint256)",
];
export const USDT_ABI = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
];

export async function assertSepolia(provider) {
  const { chainId } = await provider.getNetwork();
  if (BigInt(chainId) !== SEPOLIA_CHAIN_ID) throw new Error(`Refusing: chain ${chainId} is not Sepolia`);
}

export function loadRecord() {
  return existsSync(RECORD_FILE) ? JSON.parse(readFileSync(RECORD_FILE, "utf8")) : null;
}

export function saveRecord(rec) {
  writeJson(RECORD_FILE, rec);
}

export function measurementFile(kind) {
  return join(MEASUREMENTS_DIR, `${kind}-sepolia-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
}

/**
 * Sends `contract.method(...params)` from the contract's runner: estimate (refuses above MAX_TX_GAS), gasLimit =
 * 1.2 x estimate, waits for one confirmation, pushes { label, tx, gasUsed, seconds, ... } to `txs`.
 */
export async function send(txs, contract, label, method, params = [], { value } = {}) {
  let est;
  let lastErr;
  for (let k = 0; k < 3; k++) {
    try {
      est = await contract[method].estimateGas(...params, ...(value ? [{ value }] : []));
      break;
    } catch (err) {
      lastErr = err;
      await sleep(2000);
    }
  }
  if (est === undefined) throw new Error(`${label}: estimate failed: ${decode(contract, lastErr)}`);
  if (est > MAX_TX_GAS) throw new Error(`${label}: estimate ${est} above ${MAX_TX_GAS}; refusing`);
  const t0 = performance.now();
  const tx = await contract[method](...params, { gasLimit: (est * 12n) / 10n, ...(value ? { value } : {}) });
  const receipt = await tx.wait(1);
  const rec = {
    label,
    function: method,
    from: receipt.from,
    tx: tx.hash,
    block: receipt.blockNumber,
    status: receipt.status,
    gasEstimate: Number(est),
    gasUsed: Number(receipt.gasUsed),
    effectiveGasPrice: (receipt.gasPrice ?? 0n).toString(),
    costWei: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(),
    seconds: secondsSince(t0),
    at: new Date().toISOString(),
  };
  txs.push(rec);
  console.log(`  [tx] ${label}: ${tx.hash}  used ${rec.gasUsed}  ${rec.seconds}s`);
  if (receipt.status !== 1) throw new Error(`${label} reverted`);
  return { rec, receipt };
}

export function decode(contract, err) {
  const datas = [err?.data, err?.info?.error?.data, err?.error?.data, err?.revert?.data].filter((d) => typeof d === "string" && d.startsWith("0x"));
  for (const d of datas) {
    try {
      const p = contract.interface.parseError(d);
      if (p) return `${p.name}(${p.args.map(String).join(",")})`;
    } catch {}
    return `custom error ${d.slice(0, 10)}`;
  }
  return shortError(err);
}

export function parseLogs(contract, receipt) {
  const addr = String(contract.target).toLowerCase();
  return receipt.logs
    .filter((l) => l.address.toLowerCase() === addr)
    .map((l) => {
      try {
        return contract.interface.parseLog(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export const link = (kind, x) => `${EXPLORER}/${kind}/${x}`;
export { ethers };
