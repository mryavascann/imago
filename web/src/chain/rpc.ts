// Read-only access to Sepolia over public RPCs (never the wallet), with a fallback list.
import { FetchRequest, JsonRpcProvider, type TransactionReceipt } from "ethers";
import { LOG_RPC_URLS, RPC_URLS, SEPOLIA_CHAIN_ID } from "../config";
import { sleep, withTimeout } from "../lib/time";
import { createLogReader } from "./logRead";
import { createCatchUp, createLimiter, isTransient, noteFunded, noteOwnBlock as noteCatchUpBlock, retryBehind, retryTransient } from "./catchUp";

export type ReadRpc = { provider: JsonRpcProvider; url: string };

let current: Promise<ReadRpc> | null = null;
/** The URL of `current` once it has resolved. */
let currentUrl: string | null = null;
const failed = new Set<string>();

function make(url: string) {
  // a 429 comes back at once (ethers would otherwise wait and retry the same RPC up to 12 times): withRead moves on
  // to the next RPC and backs off itself (catchUp.ts retryTransient)
  const request = new FetchRequest(url);
  request.setThrottleParams({ maxAttempts: 1 });
  return new JsonRpcProvider(request, SEPOLIA_CHAIN_ID, { staticNetwork: true, batchMaxCount: 1 });
}

async function pick(): Promise<ReadRpc> {
  const ordered = [...RPC_URLS.filter((u) => !failed.has(u)), ...RPC_URLS.filter((u) => failed.has(u))];
  const errors: string[] = [];
  for (const url of ordered) {
    const provider = make(url);
    try {
      const id = await withTimeout(provider.send("eth_chainId", []), 8_000);
      if (BigInt(id) !== BigInt(SEPOLIA_CHAIN_ID)) throw new Error(`wrong chain ${id}`);
      failed.delete(url);
      return { provider, url };
    } catch (err) {
      failed.add(url);
      errors.push(`${url}: ${(err as Error).message}`);
      provider.destroy();
    }
  }
  throw new Error(`No Sepolia RPC reachable (${errors.join("; ")})`);
}

/** The current read provider (first reachable RPC). */
export function readRpc(): Promise<ReadRpc> {
  if (!current) {
    const p = pick();
    current = p;
    p.then(
      (r) => {
        if (current === p) currentUrl = r.url;
      },
      () => {
        if (current === p) current = null;
      },
    );
  }
  return current;
}

/**
 * One request failed on `url` (rate limited, unreachable): that RPC goes to the back of the list, and the app moves
 * on only if it is still the current one (several requests run at once: a late failure from an RPC already left
 * must not push the app off the one that works).
 */
function leaveRpc(url: string): void {
  failed.add(url);
  if (currentUrl === url) {
    current = null;
    currentUrl = null;
  }
}

/** Drops the current RPC and moves on to the next one in the list. */
export function rotateRpc(reason?: unknown): void {
  // the provider is not destroyed: requests already on their way through it (several run at once) still finish
  void current?.then((r) => {
    failed.add(r.url);
  });
  current = null;
  currentUrl = null;
  if (reason) console.warn("[rpc] switching RPC:", (reason as Error)?.message ?? reason);
}

// ---- a node behind right after the player's own transaction or funding (see catchUp.ts) ----------------------------
const catchUp = createCatchUp();

/** Call with the block of every own confirmed transaction: "behind" answers right after it are retried. */
export function noteOwnBlock(block: number): void {
  noteCatchUpBlock(catchUp, block, Date.now());
}

/** Call when the connected account's balance goes from 0 to positive (a guest's drip). */
export function noteAccountFunded(): void {
  noteFunded(catchUp, Date.now());
}

/** At most this many requests to the public RPC are in flight at once (a card's verification fires dozens). */
export const MAX_IN_FLIGHT = 4;
const limit = createLimiter(MAX_IN_FLIGHT);

/**
 * Runs a read (or a raw send) against the public RPC (catchUp.ts):
 * - a rate-limited, overloaded or unreachable RPC moves the request to the next one at once; when all of them are
 *   limited it backs off (0.8 s, 1.6 s, …) for up to 20 s before the error is shown;
 * - right after an own transaction or a funding, an answer from a node that is behind is retried quietly on the next
 *   node, the same request unchanged;
 * - at most MAX_IN_FLIGHT requests run at once.
 */
export function withRead<T>(fn: (provider: JsonRpcProvider) => Promise<T>): Promise<T> {
  // the failing RPC is left inside attempt() (it knows which one it was), so the rotation here does nothing more
  const once = () => retryTransient(() => attempt(fn), { rotate: () => undefined, sleep, now: () => Date.now(), rpcCount: RPC_URLS.length });
  return retryBehind(once, { state: catchUp, rotate: () => rotateRpc(), sleep, now: () => Date.now() });
}

async function attempt<T>(fn: (provider: JsonRpcProvider) => Promise<T>): Promise<T> {
  // the RPC is chosen when the request's turn comes (it may have moved on while the request waited)
  return limit(async () => {
    const { provider, url } = await readRpc();
    try {
      return await withTimeout(fn(provider), 20_000);
    } catch (err) {
      if (isTransient(err)) leaveRpc(url);
      throw err;
    }
  });
}

// ---- event logs: the RPCs that keep the history (see logRead.ts) -----------------------------------------------------
const logProviders = new Map<string, JsonRpcProvider>();
const logReader = createLogReader({ urls: LOG_RPC_URLS, now: () => Date.now() });

/**
 * Runs an event-log read (`getLogs`, and the block number its scan ends at) against the history RPCs, in order, each
 * falling through to the next (a node that prunes old logs or caps the range must not end the scan). Shares the
 * in-flight limit of `withRead`.
 */
export function withLogRead<T>(fn: (provider: JsonRpcProvider) => Promise<T>): Promise<T> {
  return limit(() =>
    logReader.read((url) => {
      let p = logProviders.get(url);
      if (!p) logProviders.set(url, (p = make(url)));
      return withTimeout(fn(p), 20_000);
    }),
  );
}

/** Polls the public RPC for a receipt until it appears (or `timeoutMs` passes). */
export async function waitForReceipt(
  hash: string,
  { timeoutMs = 10 * 60_000, intervalMs = 2_000, signal }: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal } = {},
): Promise<TransactionReceipt> {
  const t0 = Date.now();
  for (;;) {
    signal?.throwIfAborted();
    try {
      const r = await withRead((p) => p.getTransactionReceipt(hash));
      if (r) return r;
    } catch (err) {
      console.warn("[rpc] receipt poll failed:", (err as Error).message);
    }
    if (Date.now() - t0 > timeoutMs) throw new Error(`No receipt for ${hash} after ${Math.round(timeoutMs / 1000)} s`);
    await sleep(intervalMs);
  }
}
