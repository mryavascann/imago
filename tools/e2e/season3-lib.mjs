// Shared helpers for the SeasonVaultV3 Sepolia scripts (season3-deploy.mjs, season3-run.mjs, season3-confirm.mjs,
// season3-close.mjs). Reuses season2-lib.mjs (pinned reads, public proofs, own-balance decryption, the deployed
// parameters) and season-lib.mjs (token addresses, the recording sender). Keys come only from lib.mjs
// (deployerWallet / envWallet); nothing here prints or writes a key.
//
// `--instance` picks the vault and its run record:
//   trial (default)  tools/e2e/deployments/sepolia-season3-trial.json       the first V3 trial (short seasons)
//   public           tools/e2e/deployments/sepolia-season3.json             the vault the live site switches to
//   rehearsal        tools/e2e/deployments/sepolia-season3-rehearsal.json   the public code path on its own vault; its
//                                                                           `--publish-to <path>` writes a COPY of
//                                                                           deployments/sepolia.json, never the file
// Only `season3-deploy.mjs --instance public --publish` writes deployments/sepolia.json (what the site reads).
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { HERE, REPO_ROOT, writeJson } from "./lib.mjs";
import { at, ethers, V2_ART } from "./season2-lib.mjs";

export { at, bump, ethers, FAUCET, GAME, GAME_ABI, ownBalance, publicProof, V2_ART, V2_PARAMS } from "./season2-lib.mjs";

const instanceAt = process.argv.indexOf("--instance");
/** `--instance trial` (default) | `public` | `rehearsal`. */
export const INSTANCE = instanceAt >= 0 ? String(process.argv[instanceAt + 1]) : "trial";
if (!["trial", "public", "rehearsal"].includes(INSTANCE)) throw new Error(`unknown --instance ${INSTANCE} (trial | public | rehearsal)`);
/** public and rehearsal share every code path; only the record file and the publish target differ. */
export const PUBLIC_PATH = INSTANCE === "public" || INSTANCE === "rehearsal";

export const TRIAL_FILE = join(HERE, "deployments", "sepolia-season3-trial.json");
export const RECORD_FILE = {
  trial: TRIAL_FILE,
  public: join(HERE, "deployments", "sepolia-season3.json"),
  rehearsal: join(HERE, "deployments", "sepolia-season3-rehearsal.json"),
}[INSTANCE];
export const ROOT_DEPLOYMENT = join(REPO_ROOT, "deployments", "sepolia.json");
export const V3_ART = JSON.parse(readFileSync(join(REPO_ROOT, "contracts", "artifacts", "contracts", "season", "SeasonVaultV3.sol", "SeasonVaultV3.json"), "utf8"));

/** The public V2 vault (Ranked Season 0, live since 11 Dec 2026) and its run record. */
export const V2_PUBLIC = "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027";
export const V2_PUBLIC_RECORD = join(HERE, "deployments", "sepolia-season2.json");

/** The deployed token's transfer-and-call (cUSDTMock implementation 0xae37b998…, Zama's port of OZ 0.5.3). */
export const TRANSFER_AND_CALL = "confidentialTransferAndCall(address,bytes32,bytes,bytes)";
export const CUSDT_CALL_ABI = [
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)",
];

export function loadRecord() {
  return existsSync(RECORD_FILE) ? JSON.parse(readFileSync(RECORD_FILE, "utf8")) : null;
}

export function saveRecord(rec) {
  writeJson(RECORD_FILE, rec);
}

/** True when `p` names the real deployments/sepolia.json (case-insensitive on Windows). */
export function isRootDeployment(p) {
  return resolve(p).toLowerCase() === resolve(ROOT_DEPLOYMENT).toLowerCase();
}

/**
 * Every constructor parameter of the public V2 vault, read from chain (immutables and `bands()`), checked against
 * its run record (sepolia-season2.json). Returns { game, token, treasury, deployBlock, params } with params in the
 * V3 Config shape minus the clock (genesis, firstLength, length).
 */
export async function v2PublicConstructor(provider) {
  const rec = JSON.parse(readFileSync(V2_PUBLIC_RECORD, "utf8"));
  if (rec.vault.address.toLowerCase() !== V2_PUBLIC.toLowerCase()) throw new Error(`sepolia-season2.json names ${rec.vault.address}, not ${V2_PUBLIC}`);
  const v2 = new ethers.Contract(V2_PUBLIC, V2_ART.abi, provider);
  const [game, token, treasury, price, careers, maxTickets, paidBps, seedPerSeason, bands] = await Promise.all(
    ["game", "token", "treasury", "price", "careers", "maxTickets", "paidBps", "seedPerSeason", "bands"].map((m) => at(v2, m)),
  );
  const weights = [...bands.weights].map(Number);
  const params = {
    price: BigInt(price),
    careers: Number(careers),
    maxTickets: Number(maxTickets),
    paidBps: Number(paidBps),
    podiumWeight: weights.slice(0, 3),
    bandBps: [...bands.limitsBps].map(Number),
    bandWeight: weights.slice(3),
    seedPerSeason: BigInt(seedPerSeason),
  };
  const p = rec.params;
  const same =
    params.price === BigInt(p.price) &&
    params.careers === p.careers &&
    params.maxTickets === p.maxTickets &&
    params.paidBps === p.paidBps &&
    params.seedPerSeason === BigInt(p.seedPerSeason) &&
    JSON.stringify(params.podiumWeight) === JSON.stringify(p.podiumWeight) &&
    JSON.stringify(params.bandBps) === JSON.stringify(p.bandBps) &&
    JSON.stringify(params.bandWeight) === JSON.stringify(p.bandWeight) &&
    game.toLowerCase() === rec.game.toLowerCase() &&
    token.toLowerCase() === rec.token.toLowerCase() &&
    treasury.toLowerCase() === rec.treasury.toLowerCase();
  if (!same) throw new Error(`the public V2 vault on chain does not match sepolia-season2.json: ${JSON.stringify({ chain: { ...params, game, token, treasury }, record: p })}`);
  return { game, token, treasury, deployBlock: rec.vault.block, params };
}

/**
 * Season 0 of a season vault (V2 or V3: same `seasonInfo` / `phase` views): closed, and every paid rank paid.
 * `ok` only when finalized (not skipped as empty: ranked > 0), phase FINALIZED, and paidRanks = k.
 */
export async function season0Paid(provider, address) {
  const v = new ethers.Contract(address, V2_ART.abi, provider);
  const info = await at(v, "seasonInfo", 0);
  const ph = await at(v, "phase", 0);
  const out = {
    vault: address,
    finalized: info.finalized,
    ranked: Number(info.ranked),
    paidRanks: Number(info.paidRanks),
    pool: info.pool.toString(),
    phase: Number(ph.p),
    paidDone: Number(ph.done),
    paidTotal: Number(ph.total),
    end: Number(info.end),
  };
  out.ok = out.finalized && out.phase === 4 && out.paidDone === out.paidTotal && out.paidRanks === out.paidTotal && out.ranked > 0;
  return out;
}

/** "1797162000" or "2026-12-13T14:00:00Z" -> unix seconds. */
export function parseTime(x) {
  const s = String(x);
  if (/^\d+$/.test(s)) return Number(s);
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) throw new Error(`cannot read the time ${s} (unix seconds or ISO, e.g. 2026-12-14T14:00:00Z)`);
  if (!/(Z|[+-]\d\d:?\d\d)$/i.test(s)) throw new Error(`give the time zone in ${s} (e.g. a trailing Z for UTC)`);
  return Math.floor(ms / 1000);
}
