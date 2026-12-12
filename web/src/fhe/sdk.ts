// Lazy loader for the Zama SDK (@zama-fhe/sdk 4.0.0-alpha.15) in the browser.
//
// - `preloadFhe()` is called right after first paint: it downloads the SDK chunk and fetches the network's FHE
//   encryption key, so the intro screens hide that time.
// - One SDK instance per wallet (EIP-1193 provider object), plus one read-only instance for use before a wallet
//   is connected (encryption and public decryption need no signer).
// - Relayer transport: `web()` from "@zama-fhe/sdk/web" (encryption in a Web Worker). Storage: the SDK's
//   `indexedDBStorage` (transport key pair + decryption permit survive reloads and wallet locks: see WALLET_CREDENTIALS).
import type { ZamaSDK } from "@zama-fhe/sdk";
import type { Eip1193Provider } from "ethers";
import { RELAYER_URL } from "../config";
import { readRpc } from "../chain/rpc";
import { describeError, now } from "../lib/time";
import { createStore } from "../lib/store";
import { fheParams, loadFheParams } from "./params";
import { watchWallet } from "./walletWatch";

type Modules = {
  core: typeof import("@zama-fhe/sdk");
  adapter: typeof import("@zama-fhe/sdk/ethers");
  web: typeof import("@zama-fhe/sdk/web");
  chains: typeof import("@zama-fhe/sdk/chains");
};

export type ThreadMode = "multi-threaded" | "single-threaded";

export type FheDiagnostics = {
  status: "idle" | "loading" | "ready" | "failed";
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  hardwareConcurrency: number;
  /** What the SDK can do in this page: threads need cross-origin isolation (SharedArrayBuffer). */
  threadMode: ThreadMode;
  /** Worker threads the TFHE pool actually started with (from the SDK log "initThreadPool(N)"); 0 = single thread. */
  tfheThreads?: number;
  /** ms to download + evaluate the SDK modules. */
  loadMs?: number;
  /** ms from the warm-up start until an encryption can start (parameters downloaded and checked on chain). */
  keyFetchMs?: number;
  /** Where the encryption parameters came from: same-origin copy, the relayer's bucket, or the SDK's own download. */
  paramsSource?: "bundled" | "relayer" | "sdk";
  rpcUrl?: string;
  error?: string;
  /** Last SDK log lines (logger passed to createConfig). */
  logs: string[];
};

const isolated = typeof globalThis.crossOriginIsolated === "boolean" ? globalThis.crossOriginIsolated : false;
const sab = typeof SharedArrayBuffer !== "undefined";

export const fheDiagnostics = createStore<FheDiagnostics>({
  status: "idle",
  crossOriginIsolated: isolated,
  sharedArrayBuffer: sab,
  hardwareConcurrency: typeof navigator !== "undefined" ? navigator.hardwareConcurrency ?? 1 : 1,
  threadMode: isolated && sab ? "multi-threaded" : "single-threaded",
  logs: [],
});

function log(level: string, message: string, data?: Record<string, unknown>) {
  const line = `${new Date().toISOString().slice(11, 23)} ${level} ${message}${data ? " " + safeJson(data) : ""}`;
  const pool = /initThreadPool\((\d+)\)/.exec(message);
  fheDiagnostics.set((d) => ({ ...d, logs: [...d.logs.slice(-199), line], ...(pool ? { tfheThreads: Number(pool[1]) } : {}) }));
  if (level === "warn") console.warn("[zama-sdk]", message, data ?? "");
  if (level === "error") console.error("[zama-sdk]", message, data ?? "");
}

function safeJson(data: unknown) {
  try {
    return JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 300);
  } catch {
    return "[unserializable]";
  }
}

const logger = {
  debug: (m: string, d?: Record<string, unknown>) => log("debug", m, d),
  info: (m: string, d?: Record<string, unknown>) => log("info", m, d),
  warn: (m: string, d?: Record<string, unknown>) => log("warn", m, d),
  error: (m: string, d?: Record<string, unknown>) => log("error", m, d),
};

let modulesPromise: Promise<Modules> | null = null;

/** Downloads the SDK modules once. */
export function loadFheModules(): Promise<Modules> {
  if (!modulesPromise) {
    const t0 = now();
    fheDiagnostics.set((d) => ({ ...d, status: "loading" }));
    modulesPromise = Promise.all([
      import("@zama-fhe/sdk"),
      import("@zama-fhe/sdk/ethers"),
      import("@zama-fhe/sdk/web"),
      import("@zama-fhe/sdk/chains"),
    ]).then(
      ([core, adapter, web, chains]) => {
        fheDiagnostics.set((d) => ({ ...d, loadMs: Math.round(now() - t0) }));
        return { core, adapter, web, chains };
      },
      (err) => {
        modulesPromise = null;
        fheDiagnostics.set((d) => ({ ...d, status: "failed", error: describeError(err) }));
        throw err;
      },
    );
  }
  return modulesPromise;
}

async function chainConfig(m: Modules) {
  const { url } = await readRpc();
  fheDiagnostics.set((d) => ({ ...d, rpcUrl: url }));
  return { ...m.chains.sepolia, network: url, relayerUrl: RELAYER_URL };
}

/**
 * How the wallet SDK keeps the decryption permit. The SDK default wipes an account's permit and transport key pair
 * whenever the wallet reports no account (a locked MetaMask, an account switch, a provider "disconnect"): the next
 * battle then asks for the signature again. Permits are stored per account and per contract, so keeping them never
 * shows one account's values to another; they last 30 days and are wiped when the player presses Disconnect
 * (clearPermits in api.ts).
 */
export const WALLET_CREDENTIALS = { clearCredentialsOnWalletChange: false, permitTTL: 30, transportKeyPairTTL: 30 * 24 * 3600 } as const;

let readOnly: Promise<ZamaSDK> | null = null;
const byWallet = new WeakMap<Eip1193Provider, Promise<ZamaSDK>>();

/** SDK without a signer: encryption (any user address) and public decryption. */
export function getReadOnlySdk(): Promise<ZamaSDK> {
  if (!readOnly) {
    readOnly = (async () => {
      const m = await loadFheModules();
      const chain = await chainConfig(m);
      const { provider } = await readRpc();
      const config = m.core.createConfig({
        chains: [chain],
        provider: new m.adapter.EthersProvider({ provider }),
        storage: m.core.indexedDBStorage,
        relayers: { [chain.id]: m.web.web() },
        logger,
      });
      return new m.core.ZamaSDK(config);
    })();
    readOnly.catch(() => (readOnly = null));
  }
  return readOnly;
}

/** SDK bound to an injected wallet (EIP-1193): signs the decryption permit; reads still use the public RPC. */
export function getWalletSdk(ethereum: Eip1193Provider): Promise<ZamaSDK> {
  let p = byWallet.get(ethereum);
  if (!p) {
    p = (async () => {
      const m = await loadFheModules();
      const chain = await chainConfig(m);
      const { provider } = await readRpc();
      const config = m.adapter.createConfig({
        chains: [chain],
        ethereum: watchWallet(ethereum) as never,
        provider,
        storage: m.core.indexedDBStorage,
        relayers: { [chain.id]: m.web.web() },
        logger,
        ...WALLET_CREDENTIALS,
      });
      return new m.core.ZamaSDK(config);
    })();
    p.catch(() => byWallet.delete(ethereum));
    byWallet.set(ethereum, p);
  }
  return p;
}

// ---- encryption: its own read-only instance, built with the pre-fetched public parameters (see params.ts) ----

type EncryptHolder = { sdk: Promise<ZamaSDK>; withKey: boolean };
let encryptHolder: EncryptHolder | null = null;

function buildEncryptSdk(withKey: boolean): EncryptHolder {
  const sdk = (async () => {
    const key = withKey ? await loadFheParams() : undefined;
    const m = await loadFheModules();
    const chain = await chainConfig(m);
    const { provider } = await readRpc();
    const config = m.core.createConfig({
      chains: [chain],
      provider: new m.adapter.EthersProvider({ provider }),
      storage: m.core.indexedDBStorage,
      // `fheEncryptionKey` is a documented relayer option; the SDK checks it against KMSGeneration before use
      relayers: { [chain.id]: m.web.web(key ? { fheEncryptionKey: key as never } : undefined) },
      logger,
    });
    fheDiagnostics.set((d) => ({ ...d, paramsSource: key ? fheParams.get().source : "sdk" }));
    return new m.core.ZamaSDK(config);
  })();
  const holder: EncryptHolder = { sdk, withKey };
  sdk.catch(() => {
    if (encryptHolder === holder) encryptHolder = null;
  });
  return holder;
}

/**
 * Runs an operation on the SDK instance used for every encryption (no signer needed: the user address is only bound
 * into the proof). Decryption keeps using the other instances, so it never waits for the parameter download. If the
 * supplied parameters are refused (e.g. the on-chain check fails after a key rotation), the instance is rebuilt once
 * without them: the SDK then downloads what the relayer announces.
 */
export async function withEncryptSdk<T>(op: (sdk: ZamaSDK) => Promise<T>): Promise<T> {
  const holder = encryptHolder ?? (encryptHolder = buildEncryptSdk(true));
  try {
    return await op(await holder.sdk);
  } catch (err) {
    if (!holder.withKey || !isKeyProblem(err)) throw err;
    console.warn("[fhe] supplied parameters refused, falling back to the SDK download:", describeError(err));
    if (encryptHolder === holder || !encryptHolder) encryptHolder = buildEncryptSdk(false);
    return op(await encryptHolder.sdk);
  }
}

function isKeyProblem(err: unknown): boolean {
  let e = err as { name?: string; message?: string; cause?: unknown } | undefined;
  for (let i = 0; e && i < 6; i++) {
    if (/FheEncryptionKey|digest mismatch|id mismatch|KMSGeneration|same relayer/i.test(`${e.name ?? ""} ${e.message ?? ""}`)) return true;
    e = e.cause as typeof e;
  }
  return false;
}

let preloadStarted = false;

/** After a failed warm-up: start it again (the parameters already downloaded are kept). */
export function retryFhe(): void {
  if (fheDiagnostics.get().status !== "failed") return;
  preloadStarted = false;
  fheDiagnostics.set((d) => ({ ...d, status: "loading", error: undefined }));
  preloadFhe();
}

/**
 * Starts, in the background: the public-parameter download (with progress, see params.ts), the SDK modules and the
 * SDK's on-chain check of the parameters. `fheDiagnostics.status` turns "ready" once an encryption can start at once.
 * Safe to call many times.
 */
export function preloadFhe(): void {
  if (preloadStarted) return;
  preloadStarted = true;
  const t0 = now();
  void loadFheParams();
  void (async () => {
    try {
      await withEncryptSdk((sdk) => sdk.relayer.fetchFheEncryptionKeyBytes());
      fheDiagnostics.set((d) => ({ ...d, status: "ready", keyFetchMs: Math.round(now() - t0) }));
    } catch (err) {
      fheDiagnostics.set((d) => ({ ...d, status: "failed", error: describeError(err) }));
    }
  })();
}
