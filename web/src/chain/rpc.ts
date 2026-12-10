// Read-only access to Sepolia over public RPCs (never the wallet), with a fallback list.
import { JsonRpcProvider, type TransactionReceipt } from "ethers";
import { RPC_URLS, SEPOLIA_CHAIN_ID } from "../config";
import { sleep, withTimeout } from "../lib/time";
import { createCatchUp, noteFunded, noteOwnBlock as noteCatchUpBlock, retryBehind } from "./catchUp";

export type ReadRpc = { provider: JsonRpcProvider; url: string };

let current: Promise<ReadRpc> | null = null;
const failed = new Set<string>();

function make(url: string) {
  return new JsonRpcProvider(url, SEPOLIA_CHAIN_ID, { staticNetwork: true, batchMaxCount: 1 });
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
    current = pick();
    current.catch(() => (current = null));
  }
  return current;
}

/** Drops the current RPC and moves on to the next one in the list. */
export function rotateRpc(reason?: unknown): void {
  void current?.then((r) => {
    failed.add(r.url);
    r.provider.destroy();
  });
  current = null;
  if (reason) console.warn("[rpc] switching RPC:", (reason as Error)?.message ?? reason);
}

const isNetworkError = (err: unknown) =>
  /timeout|failed to fetch|network|ECONN|502|503|504|429|rate limit|missing response|server response/i.test(
    String((err as Error)?.message ?? err),
  );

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

/**
 * Runs a read (or a raw send) against the public RPC; on network-type errors switches RPC and retries (max
 * `attempts`). Right after an own transaction or a funding, an answer from a node that is behind is retried quietly
 * on the next node, the same request unchanged (catchUp.ts).
 */
export function withRead<T>(fn: (provider: JsonRpcProvider) => Promise<T>, attempts = 3): Promise<T> {
  return retryBehind(() => withReadOnce(fn, attempts), { state: catchUp, rotate: () => rotateRpc(), sleep, now: () => Date.now() });
}

async function withReadOnce<T>(fn: (provider: JsonRpcProvider) => Promise<T>, attempts: number): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    const { provider } = await readRpc();
    try {
      return await withTimeout(fn(provider), 20_000);
    } catch (err) {
      last = err;
      if (!isNetworkError(err)) throw err;
      rotateRpc(err);
    }
  }
  throw last;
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
