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

/** The "behind" signature of an error, or null for anything else. */
export function behindKind(err: unknown): BehindKind | null {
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
