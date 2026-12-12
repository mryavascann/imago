// Shared helpers for the SeasonVaultV2 Sepolia scripts (season2-deploy.mjs, season2-run.mjs, season2-close.mjs).
// Reuses season-lib.mjs (token addresses and ABIs, the recording sender, log parsing). Keys come only from lib.mjs
// (deployerWallet / envWallet); nothing here prints or writes a key.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { HERE, REPO_ROOT, secondsSince, shortError, sleep, writeJson } from "./lib.mjs";

export const ROOT_DEPLOYMENT = join(REPO_ROOT, "deployments", "sepolia.json");
export const GAME = JSON.parse(readFileSync(ROOT_DEPLOYMENT, "utf8")).game;
const instanceAt = process.argv.indexOf("--instance");
/** `--instance trial` (default) or `--instance public`: which vault the scripts act on. */
export const INSTANCE = instanceAt >= 0 ? String(process.argv[instanceAt + 1]) : "trial";
// "rehearsal" is a season3-*.mjs instance (season3-lib.mjs); this module only tolerates it so season3 scripts can import it.
if (!["trial", "public", "rehearsal"].includes(INSTANCE)) throw new Error(`unknown --instance ${INSTANCE} (trial | public)`);
export const TRIAL_FILE = join(HERE, "deployments", "sepolia-season2-trial.json");
/** The run record (addresses, funding, wallets): the trial's, or the public instance's own file. */
export const RECORD_FILE = INSTANCE === "public" ? join(HERE, "deployments", "sepolia-season2.json") : INSTANCE === "trial" ? TRIAL_FILE : null;
export const FAUCET = "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7"; // the v1 trial faucet: 50 cUSDT once per wallet

export const V2_ART = JSON.parse(readFileSync(join(REPO_ROOT, "contracts", "artifacts", "contracts", "season", "SeasonVaultV2.sol", "SeasonVaultV2.json"), "utf8"));
const gj = JSON.parse(readFileSync(join(REPO_ROOT, "deployments", "abi", "ImagoGame.json"), "utf8"));
export const GAME_ABI = Array.isArray(gj) ? gj : gj.abi;

/** The deployed shape (owner's decision); only the season lengths differ between trial and public. */
export const V2_PARAMS = {
  price: 3_000_000n,
  careers: 5,
  maxTickets: 100,
  paidBps: 5000,
  podiumWeight: [60, 35, 25],
  bandBps: [100, 500, 1000, 3000, 5000],
  bandWeight: [12, 7, 4, 2, 0],
  seedPerSeason: 20_000_000n,
};

export function loadRecord() {
  return existsSync(RECORD_FILE) ? JSON.parse(readFileSync(RECORD_FILE, "utf8")) : null;
}

export function saveRecord(rec) {
  writeJson(RECORD_FILE, rec);
}

let head = 0;
/** Remembers the newest block we sent a transaction in; reads below are pinned to it (public RPC nodes lag). */
export function bump(receipt) {
  if (receipt?.blockNumber > head) head = receipt.blockNumber;
}

/** A view call pinned to the newest block we know of, retried while the node lags or rate-limits. */
export async function at(contract, method, ...args) {
  let last;
  for (let k = 0; k < 30; k++) {
    try {
      return await contract[method](...args, { blockTag: head || "latest" });
    } catch (err) {
      last = err;
      const text = shortError(err);
      if (/CALL_EXCEPTION/.test(text) && !/header not found|unknown block|block not found|missing revert data/i.test(text)) throw err;
      await sleep(1500);
    }
  }
  throw last;
}

/** Public decryption of handles with the KMS proof (retried until the relayer has them). */
export async function publicProof(sdk, handles, { maxSeconds = 300 } = {}) {
  const t0 = performance.now();
  let attempts = 0;
  for (;;) {
    attempts++;
    try {
      const r = await sdk.decryption.decryptPublicValues(handles);
      return { values: handles.map((h) => r.clearValues[Object.keys(r.clearValues).find((k) => k.toLowerCase() === h.toLowerCase())]), cleartexts: r.abiEncodedClearValues, proof: r.decryptionProof, seconds: secondsSince(t0), attempts };
    } catch (err) {
      if (secondsSince(t0) > maxSeconds) throw new Error(`public decryption: ${shortError(err)}`);
      if (attempts % 5 === 1) console.log(`    public decryption attempt ${attempts}: ${shortError(err).slice(0, 120)}`);
      await sleep(2000);
    }
  }
}

/** The wallet's own cUSDT balance, user-decrypted with its own permit (0n for an empty handle). */
export async function ownBalance(sdk, token, address, contractAddress) {
  const h = await at(token, "confidentialBalanceOf", address);
  if (BigInt(h) === 0n) return 0n;
  for (let k = 0; ; k++) {
    try {
      const r = await sdk.decryption.decryptValues([{ encryptedValue: h, contractAddress }]);
      const key = Object.keys(r).find((x) => x.toLowerCase() === h.toLowerCase());
      return BigInt(r[key]);
    } catch (err) {
      if (k >= 30) throw err;
      await sleep(2000);
    }
  }
}

export { ethers };
