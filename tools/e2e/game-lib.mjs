// Shared helpers for the ImagoGame Sepolia scripts (seed-pool, career-run, verify-career, first-game-run, ...).
// Keys: wallets come from lib.mjs (deployerWallet / envWallet), which read the repo-root .env; nothing here logs them.
//
// Deployment selection: every script that imports this module takes `--deployment <name>` (default `m1`):
//   m1  the first ImagoGame (0xa77D…4637): tools/e2e/deployments/sepolia-game.json, ABI deployments/abi-m1/ImagoGame.json
//   m2  ImagoGame M2 (first game, backups, publish): tools/e2e/deployments/sepolia-game-m2.json,
//       ABI deployments/abi-m2/ImagoGame.json
//   rc  release candidate (packed handles, minted first-game rivals): tools/e2e/deployments/sepolia-game-rc.json,
//       ABI deployments/abi-rc/ImagoGame.json (moved there when the final deployment took deployments/abi/)
//   final  the final deployment (a first game never flees): tools/e2e/deployments/sepolia-game-final.json,
//       ABI deployments/abi/ImagoGame.json (the web app's files; the build artifact's ABI until deploy-game.mjs wrote it)
// The address and the ABI always come from the same pair, so an old deployment stays readable with its own ABI.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { HERE, parseArgs, REPO_ROOT, secondsSince, shortError, sleep } from "./lib.mjs";
import { isValidSetup, VALID_SETUPS } from "../../packages/rules/src/index.js";

export const TX_GAS_CAP = 16_777_216;
export const KMS_VERIFIER = "0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A";
const ARTIFACT_ABI = join(REPO_ROOT, "contracts", "artifacts", "contracts", "ImagoGame.sol", "ImagoGame.json");
export const DEPLOYMENTS = {
  m1: { file: join(HERE, "deployments", "sepolia-game.json"), abi: join(REPO_ROOT, "deployments", "abi-m1", "ImagoGame.json") },
  m2: { file: join(HERE, "deployments", "sepolia-game-m2.json"), abi: join(REPO_ROOT, "deployments", "abi-m2", "ImagoGame.json") },
  rc: { file: join(HERE, "deployments", "sepolia-game-rc.json"), abi: join(REPO_ROOT, "deployments", "abi-rc", "ImagoGame.json"), packed: true },
  final: { file: join(HERE, "deployments", "sepolia-game-final.json"), abi: join(REPO_ROOT, "deployments", "abi", "ImagoGame.json"), packed: true },
};
export const DEPLOYMENT_NAME = String(parseArgs(process.argv.slice(2)).deployment ?? "m1");
if (!DEPLOYMENTS[DEPLOYMENT_NAME]) throw new Error(`unknown --deployment ${DEPLOYMENT_NAME} (known: ${Object.keys(DEPLOYMENTS).join(", ")})`);
const SELECTED = DEPLOYMENTS[DEPLOYMENT_NAME];
/** The selected deployment uses the packed-handle ABI (rc and later). */
export const PACKED = !!SELECTED.packed;
/** Full deployment record, or null when this deployment does not exist yet (deploy-game.mjs writes it). */
export const GAME_DEPLOYMENT = existsSync(SELECTED.file) ? JSON.parse(readFileSync(SELECTED.file, "utf8")) : null;
export const GAME_ADDRESS = GAME_DEPLOYMENT?.ImagoGame.address ?? null;
export const GAME_DEPLOY_BLOCK = GAME_DEPLOYMENT?.ImagoGame.block ?? 0;
const readAbi = (p) => {
  const j = JSON.parse(readFileSync(p, "utf8"));
  return Array.isArray(j) ? j : j.abi;
};
export const GAME_ABI = readAbi(existsSync(SELECTED.abi) ? SELECTED.abi : ARTIFACT_ABI);
export function requireDeployment() {
  if (!GAME_ADDRESS) throw new Error(`deployment ${DEPLOYMENT_NAME} not found at ${SELECTED.file}; run deploy-game.mjs --deployment ${DEPLOYMENT_NAME} first`);
  return GAME_ADDRESS;
}

/** Errors that the FHEVM library / host contracts can raise inside an ImagoGame call (decoded by selector). */
const EXTRA_ERRORS = [
  "error InvalidKMSSignatures()",
  "error KMSInvalidSigner(address invalidSigner)",
  "error KMSSignatureThresholdNotReached(uint256 numSignatures)",
  "error KMSZeroSignature()",
  "error DeserializingDecryptionProofFail()",
  "error EmptyDecryptionProof()",
  "error SenderNotAllowed(address sender)",
  "error HCUTransactionLimitExceeded()",
  "error HCUTransactionDepthLimitExceeded()",
];
export const GAME_IFACE = new ethers.Interface([...GAME_ABI, ...EXTRA_ERRORS.filter((e) => !GAME_ABI.some((x) => x.type === "error" && e.startsWith(`error ${x.name}(`)))]);
export const STATUS = ["None", "Active", "Retired"];
export const END_REASON = ["None", "Finished", "Fled", "Timeout", "SeedDone", "Popped", "WithPlayer"];
export const SEED_KIND_NAME = ["pool", "stock", "tutorial1", "tutorial2", "minted"];
export const EVO_CLASS = ["none", "radiant", "plain", "scarred"];
export const NO_EVOLVE = { evolve: false, guessElement: 0, guessAffinity: 0 };
export const pct = (g) => Number(((Number(g) / TX_GAS_CAP) * 100).toFixed(1));

/**
 * Validates a setup before anything is encrypted: integers, [Power, Armor, Speed, Vitality] with sum 16 and each
 * 0..8, focus 0..3, and present in the rule's enumeration of valid setups. Throws on anything else.
 */
export function assertValidSetup(setup, focus, label = "setup") {
  const ints = Array.isArray(setup) && setup.length === 4 && setup.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) && Number.isInteger(focus);
  if (!ints) throw new Error(`${label}: not 4 integer stats + integer focus: ${JSON.stringify({ setup, focus })}`);
  if (!isValidSetup(setup, focus)) throw new Error(`${label}: invalid setup ${setup.join("-")} focus ${focus} (sum must be 16, each <= 8, focus 0..3)`);
  if (!VALID_SETUPS.some((s) => s.every((x, i) => x === setup[i]))) throw new Error(`${label}: ${setup.join("-")} not in VALID_SETUPS`);
  return true;
}

export function decodeRevert(err) {
  const candidates = [err?.data, err?.info?.error?.data, err?.error?.data, err?.revert?.data].filter((d) => typeof d === "string" && d.startsWith("0x"));
  for (const data of candidates) {
    try {
      const parsed = GAME_IFACE.parseError(data);
      if (parsed) return `${parsed.name}(${parsed.args.map(String).join(",")})`;
    } catch {}
    if (data.length >= 10) return `unknown custom error ${data.slice(0, 10)} (data ${data.slice(0, 74)})`;
  }
  if (err?.revert?.name) return `${err.revert.name}(${(err.revert.args ?? []).map(String).join(",")})`;
  return shortError(err);
}

/**
 * Session over one provider: tracks the highest block we have seen (reads are pinned to it and re-read while a
 * lagging node does not have it yet), per-address nonces, and an ordered list of every transaction sent.
 */
export class Session {
  constructor(provider) {
    this.provider = provider;
    this.head = 0;
    this.nonces = new Map();
    this.txs = [];
    this.game = new ethers.Contract(requireDeployment(), GAME_IFACE, provider);
  }

  as(wallet) {
    return this.game.connect(wallet);
  }

  /** Read call pinned to the newest block we know of; retried while the node lags. */
  async read(method, ...args) {
    let lastErr;
    for (let k = 0; k < 40; k++) {
      try {
        return await this.game[method](...args, { blockTag: this.head || "latest" });
      } catch (err) {
        lastErr = err;
        const text = shortError(err);
        // a real revert of a view (e.g. UnknownCreature) is final
        if (/CALL_EXCEPTION/.test(text) && !/header not found|unknown block|block not found/i.test(text)) {
          const d = decodeRevert(err);
          if (!/unknown custom error|missing revert data/.test(d)) throw err;
        }
        await sleep(1000);
      }
    }
    throw lastErr;
  }

  async creature(id) {
    const v = await this.read("getCreature", id);
    return {
      id: Number(id),
      owner: v.owner,
      mode: Number(v.mode),
      status: STATUS[Number(v.status)],
      endReason: END_REASON[Number(v.endReason)],
      seed: v.seed,
      battlesPlayed: Number(v.battlesPlayed),
      wins: Number(v.wins),
      hearts: Number(v.hearts),
      defenses: Number(v.defenses),
      opponent: Number(v.opponent),
      arena: Number(v.arena),
      inPool: v.inPool,
      evolvedAt: Number(v.evolvedAt),
      evoClass: EVO_CLASS[Number(v.evoClass)],
      guessElement: Number(v.guessElement),
      guessAffinity: Number(v.guessAffinity),
      element: Number(v.element),
      form: Number(v.form),
      cardX2: Number(v.cardX2),
      scoreX2: Number(v.scoreX2),
      lastBattle: Number(v.lastBattle),
      lastBattleSettled: v.lastBattleSettled,
      setupBattle: Number(v.setupBattle),
      popped: v.popped,
      battles: [...v.battles].map(Number),
      // M2 / rc fields (undefined on the m1 ABI)
      ...(v.candidates !== undefined
        ? { candidates: [...v.candidates].map(Number), seedKind: Number(v.seedKind), reservedFor: Number(v.reservedFor), lastActive: Number(v.lastActive) }
        : {}),
    };
  }

  /** Game logs from the deployment block to our newest block (in 20k-block ranges), parsed with the game ABI. */
  async logs({ fromBlock = GAME_DEPLOY_BLOCK, step = 20_000 } = {}) {
    const to = this.head || (await this.provider.getBlockNumber());
    const out = [];
    for (let a = fromBlock; a <= to; a += step) {
      const b = Math.min(to, a + step - 1);
      let raw;
      for (let k = 0; ; k++) {
        try {
          raw = await this.provider.getLogs({ address: GAME_ADDRESS, fromBlock: a, toBlock: b });
          break;
        } catch (err) {
          if (k >= 10) throw err;
          await sleep(1500);
        }
      }
      for (const log of raw) {
        try {
          const p = GAME_IFACE.parseLog(log);
          if (p) out.push(Object.assign(p, { blockNumber: log.blockNumber, transactionHash: log.transactionHash, logIndex: log.index }));
        } catch {}
      }
    }
    return out;
  }

  async nextNonce(wallet) {
    const chain = await this.provider.getTransactionCount(wallet.address, "pending");
    const local = this.nonces.get(wallet.address) ?? 0;
    return Math.max(chain, local);
  }

  /** eth_estimateGas, retried a few times (a lagging node may not have our previous tx yet). */
  async estimate(wallet, method, params, { tries = 6 } = {}) {
    const errors = [];
    for (let k = 0; k < tries; k++) {
      try {
        return { gas: await this.as(wallet)[method].estimateGas(...params), errors };
      } catch (err) {
        errors.push(decodeRevert(err));
        if (k === tries - 1) {
          const e = new Error(`estimate ${method} failed: ${errors.at(-1)}`);
          e.reason = errors.at(-1);
          e.errors = errors;
          throw e;
        }
        await sleep(2000);
      }
    }
  }

  /** Sends a contract call with gasLimit = 1.2 x estimate, waits for 1 confirmation and records it. */
  async send(wallet, label, method, params, { estimate, extra = {} } = {}) {
    const tEst = performance.now();
    const est = estimate ?? (await this.estimate(wallet, method, params)).gas;
    const estimateSeconds = estimate ? null : secondsSince(tEst);
    const nonce = await this.nextNonce(wallet);
    const t0 = performance.now();
    const tx = await this.as(wallet)[method](...params, { gasLimit: (BigInt(est) * 12n) / 10n, nonce });
    this.nonces.set(wallet.address, nonce + 1);
    const receipt = await tx.wait(1);
    const tReceipt = performance.now();
    if (receipt.blockNumber > this.head) this.head = receipt.blockNumber;
    const rec = {
      n: this.txs.length + 1,
      label,
      function: method,
      from: wallet.address,
      tx: tx.hash,
      block: receipt.blockNumber,
      status: receipt.status,
      gasEstimate: Number(est),
      gasUsed: Number(receipt.gasUsed),
      pctOfCapUsed: pct(receipt.gasUsed),
      effectiveGasPrice: (receipt.gasPrice ?? 0n).toString(),
      costWei: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(),
      confirmSeconds: secondsSince(t0),
      estimateSeconds,
      ...extra,
    };
    this.txs.push(rec);
    console.log(`  [tx ${rec.n}] ${label}: ${tx.hash}  est ${rec.gasEstimate}  used ${rec.gasUsed} (${rec.pctOfCapUsed}%)  block ${rec.block}  ${rec.confirmSeconds}s`);
    if (receipt.status !== 1) throw new Error(`${label} reverted`);
    return { rec, receipt, tReceipt, events: parseEvents(receipt) };
  }
}

export function parseEvents(receipt) {
  const out = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== GAME_ADDRESS.toLowerCase()) continue;
    try {
      const p = GAME_IFACE.parseLog(log);
      if (p) out.push(p);
    } catch {}
  }
  return out;
}

export const eventsNamed = (events, name) => events.filter((e) => e.name === name);

/**
 * Calls fn until it succeeds or maxSeconds pass, polling every `interval` seconds (default 1.2 s). Errors the SDK
 * marks non-retryable (NOT_ENTITLED, "not allowed for public decryption", "Dapp contract ... not authorized") are
 * retried too: right after a receipt they are caused by a relayer/RPC node that has not seen the block yet.
 */
export async function retrying(core, label, fn, { maxSeconds = 90, interval = 1.2, quiet = false } = {}) {
  const t0 = performance.now();
  const rec = { attempts: 0, firstError: null, errors: [] };
  for (;;) {
    rec.attempts++;
    try {
      const value = await fn();
      rec.doneAt = performance.now();
      rec.seconds = secondsSince(t0);
      return { ...rec, ok: true, value };
    } catch (err) {
      const text = shortError(err);
      const retryable = core?.isRetryable?.(err) ?? false;
      rec.firstError ??= text;
      if (rec.errors.length < 4) rec.errors.push({ t: secondsSince(t0), retryable, text: text.slice(0, 300) });
      rec.lastError = text;
      if (secondsSince(t0) > maxSeconds) return { ...rec, ok: false, error: text, seconds: secondsSince(t0) };
      if (!quiet && rec.attempts % 5 === 1) console.log(`    [${label}] attempt ${rec.attempts} failed (${retryable ? "retryable" : "not retryable"}): ${text.slice(0, 140)}`);
      await sleep(interval * 1000);
    }
  }
}

export const pickHandle = (obj, h) => {
  const key = Object.keys(obj).find((k) => k.toLowerCase() === h.toLowerCase());
  return key === undefined ? undefined : obj[key];
};

export async function encryptSetup(sdk, wallet, setup, focus) {
  assertValidSetup(setup, focus);
  const t = performance.now();
  const enc = await sdk.encrypt({
    values: [...setup, focus].map((v) => ({ type: "euint8", value: BigInt(v) })),
    contractAddress: GAME_ADDRESS,
    userAddress: wallet.address,
  });
  return { handles: enc.encryptedValues, proof: enc.inputProof, seconds: secondsSince(t) };
}
