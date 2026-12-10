// Public RPCs are load-balanced: right after the player's own transaction (or right after a guest's funding) a request
// can reach a node that has not seen that block yet. It then answers in a few typical "behind" ways: a call reverts
// without data (or returns nothing) because the new state is not there, an estimate or a raw transaction is refused
// for "insufficient funds" because the funding is not there, or the nonce is ahead of the node's view.
// For a bounded time after such an event those answers are retried quietly on the next node (chain/rpc.ts wires this
// into every read and send); real errors, and any error with no recent own transaction, surface at once as before.
// Pure apart from the clock and sleep passed in (tested in catchUp.test.ts).

/** How long after an own confirmed transaction stale-state and nonce answers count as "behind". */
export const OWN_TX_WINDOW_MS = 90_000;
/** How long after a balance went from 0 to positive (a guest's drip) "insufficient funds" counts as "behind". */
export const FUNDED_WINDOW_MS = 120_000;
/** How long one request keeps retrying before the error is shown. */
export const BUDGET_MS = 25_000;
export const INTERVAL_MS = 1_500;

export type BehindKind = "stale-state" | "funds" | "nonce";
export type CatchUp = { block: number; blockAt: number; fundedAt: number };

export const createCatchUp = (): CatchUp => ({ block: 0, blockAt: 0, fundedAt: 0 });

/** Records the block of one of the player's own confirmed transactions. */
export function noteOwnBlock(s: CatchUp, block: number, now: number): void {
  if (!Number.isFinite(block) || block <= 0) return;
  if (block >= s.block) s.block = block;
  s.blockAt = now;
}

/** Records that the connected account's balance just went from 0 to positive. */
export function noteFunded(s: CatchUp, now: number): void {
  s.fundedAt = now;
}

const text = (err: unknown) => {
  const e = err as { shortMessage?: string; message?: string; info?: { error?: { message?: string } }; error?: { message?: string } };
  return `${e?.shortMessage ?? ""} ${e?.message ?? ""} ${e?.info?.error?.message ?? ""} ${e?.error?.message ?? ""} ${typeof err === "string" ? err : ""}`;
};

/** Revert data carried by an error (a custom error has at least a 4-byte selector). */
function hasRevertData(err: unknown): boolean {
  let e = err as Record<string, unknown> | undefined;
  for (let i = 0; e && i < 6; i++) {
    for (const v of [e.data, (e.info as { error?: { data?: unknown } })?.error?.data, (e.error as { data?: unknown })?.data]) {
      if (typeof v === "string" && /^0x[0-9a-fA-F]{8}/.test(v)) return true;
      if (v && typeof v === "object" && typeof (v as { data?: unknown }).data === "string" && /^0x[0-9a-fA-F]{8}/.test((v as { data: string }).data)) return true;
    }
    e = (e.cause ?? e.error) as Record<string, unknown> | undefined;
  }
  return false;
}

// ---- rate limiting and network trouble: always transient ----------------------------------------------------------

/** How long one request keeps trying other RPCs and backing off before the error is shown. */
export const TRANSIENT_BUDGET_MS = 20_000;
const BACKOFF_START_MS = 800;

/** Everything an error carries as text: its message, the inner JSON-RPC error, the HTTP status and body. */
function allText(err: unknown): string {
  const e = err as { info?: { error?: { message?: string; code?: unknown }; responseStatus?: string; responseBody?: string }; error?: { message?: string; code?: unknown } };
  return `${text(err)} ${e?.info?.error?.message ?? ""} ${String(e?.info?.error?.code ?? "")} ${e?.error?.code ?? ""} ${e?.info?.responseStatus ?? ""} ${String(e?.info?.responseBody ?? "").slice(0, 300)}`;
}

/**
 * A rate-limited, overloaded or unreachable RPC (never an answer about the chain). Shapes seen from the configured RPCs
 * through ethers 6: HTTP 429 -> SERVER_ERROR "exceeded maximum retry limit" (status 599 … 429); a JSON-RPC limit error
 * without an id -> BAD_DATA "missing response for request"; with an id -> UNKNOWN_ERROR "could not coalesce error", or
 * CALL_EXCEPTION "missing revert data" for eth_call (the limit error is in info.error).
 */
export function isTransient(err: unknown): boolean {
  const t = allText(err);
  if (/rate.?limit|too many requests|\b429\b|usage limit|exceed(s|ed)? (the )?(capacity|quota|limit)|request exceeds capacity|-32005|-32029|missing response for request|provider destroyed/i.test(t)) return true;
  if (/user rejected|ACTION_REJECTED/i.test(t)) return false;
  return /timeout|timed out|failed to fetch|network|ECONN|ENOTFOUND|\b50[234]\b|server response|exceeded maximum retry limit|bad gateway|service unavailable/i.test(t);
}

/**
 * Runs `op`; on a transient answer moves to the next RPC at once (one pass over the list), then backs off (0.8 s,
 * 1.6 s, 3.2 s …, still moving on) until TRANSIENT_BUDGET_MS is spent; then the last error is thrown. Anything else
 * throws at once.
 */
export async function retryTransient<T>(
  op: () => Promise<T>,
  o: { rotate: () => void; sleep: (ms: number) => Promise<void>; now: () => number; rpcCount: number; budgetMs?: number },
): Promise<T> {
  const budget = o.budgetMs ?? TRANSIENT_BUDGET_MS;
  const start = o.now();
  let failures = 0;
  let wait = BACKOFF_START_MS;
  for (;;) {
    try {
      return await op();
    } catch (err) {
      if (!isTransient(err)) throw err;
      failures++;
      o.rotate();
      if (failures < o.rpcCount) continue;
      if (o.now() - start + wait > budget) throw err;
      await o.sleep(wait);
      wait *= 2;
    }
  }
}

/** A concurrency cap: at most `n` operations run at once, the rest wait their turn (in order). */
export function createLimiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= n) await new Promise<void>((ok) => queue.push(ok));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

/** The "behind" signature of an error, or null for anything else. */
export function behindKind(err: unknown): BehindKind | null {
  if (isTransient(err)) return null;
  const t = text(err);
  const code = (err as { code?: unknown })?.code;
  if (code === "INSUFFICIENT_FUNDS" || /insufficient funds/i.test(t)) return "funds";
  // a nonce too HIGH for the node: it has not seen our previous transaction yet. (Too LOW means the nonce is used:
  // that is never a lag; the wallet re-checks its own transaction and signs again, see guestWallet.ts.)
  if (/nonce too high/i.test(t)) return "nonce";
  if (code === "CALL_EXCEPTION" && !hasRevertData(err) && /missing revert data/i.test(t)) return "stale-state";
  if (code === "BAD_DATA" && /value="0x"/.test(t)) return "stale-state";
  return null;
}

/** Whether an error of this kind may be a node behind right now. */
export function catchUpOpen(s: CatchUp, kind: BehindKind, now: number): boolean {
  if (kind === "funds") return s.fundedAt > 0 && now - s.fundedAt < FUNDED_WINDOW_MS;
  return s.blockAt > 0 && now - s.blockAt < OWN_TX_WINDOW_MS;
}

export type RetryBehindOptions = {
  state: CatchUp;
  /** Moves the next attempt to another node of the RPC list. */
  rotate: () => void;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  budgetMs?: number;
  intervalMs?: number;
  /** Called with true while retrying, false when done. */
  onLag?: (lagging: boolean) => void;
};

/**
 * Runs `op`; while it fails in a "behind" way inside its window, retries the same request on the next node (with a
 * short pause) until it answers or the budget is spent; then the last error is thrown. Anything else throws at once.
 */
export async function retryBehind<T>(op: () => Promise<T>, o: RetryBehindOptions): Promise<T> {
  const budget = o.budgetMs ?? BUDGET_MS;
  const interval = o.intervalMs ?? INTERVAL_MS;
  let started: number | null = null;
  try {
    for (;;) {
      try {
        return await op();
      } catch (err) {
        const kind = behindKind(err);
        const now = o.now();
        if (!kind) throw err;
        if (started === null) {
          if (!catchUpOpen(o.state, kind, now)) throw err;
          started = now;
          o.onLag?.(true);
        }
        if (now - started + interval > budget) throw err;
        o.rotate();
        await o.sleep(interval);
      }
    }
  } finally {
    if (started !== null) o.onLag?.(false);
  }
}
