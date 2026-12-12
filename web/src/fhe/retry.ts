// Retry policy for decryptions issued right after a receipt.
//
// Facts (Sepolia, measured): for 1-4 s after a receipt (worst seen ~45 s) the relayer answers with errors the SDK
// marks as NON-retryable (NOT_ENTITLED, "not allowed for public decryption", "Dapp contract ... not authorized")
// because the ACL change has not reached the gateway yet. We retry those anyway, polling at a steady short interval
// (no exponential gaps), and give up after ~90 s with a clear message. A wallet rejection, a wallet that could not sign
// and a missing account are never retried: asking again changes nothing, and it would ask the wallet every second.
import { DECRYPT_RETRY } from "../config";
import { describeError } from "../lib/time";
import { classifyError, DecryptTimeoutError, NotEntitledError, toFheError, UserRejectedError, type FheErrorKind } from "./errors";

export type RetryAttempt = { attempt: number; atMs: number; kind: FheErrorKind; message: string };

export type RetryOptions = {
  timeoutMs?: number;
  fastIntervalMs?: number;
  fastPhaseMs?: number;
  slowIntervalMs?: number;
  signal?: AbortSignal;
  /** Called after each failed attempt (for progress display / logs). */
  onAttemptFailed?: (a: RetryAttempt) => void;
  /** Injection points for tests. */
  clock?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type RetryResult<T> = { value: T; attempts: number; elapsedMs: number };

/** Delay before the next attempt, given the time elapsed since the first attempt. */
export function nextDelayMs(elapsedMs: number, o: Required<Pick<RetryOptions, "fastIntervalMs" | "fastPhaseMs" | "slowIntervalMs">>) {
  return elapsedMs < o.fastPhaseMs ? o.fastIntervalMs : o.slowIntervalMs;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

/**
 * Calls `fn` until it succeeds, the user rejects a prompt, or `timeoutMs` passes.
 * Throws {@link UserRejectedError}, the wallet's own failure (kinds "wallet", "no-wallet"), {@link NotEntitledError} (still not entitled at the deadline: a distinct outcome)
 * or {@link DecryptTimeoutError}.
 */
export async function withDecryptRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<RetryResult<T>> {
  const o = {
    timeoutMs: options.timeoutMs ?? DECRYPT_RETRY.timeoutMs,
    fastIntervalMs: options.fastIntervalMs ?? DECRYPT_RETRY.fastIntervalMs,
    fastPhaseMs: options.fastPhaseMs ?? DECRYPT_RETRY.fastPhaseMs,
    slowIntervalMs: options.slowIntervalMs ?? DECRYPT_RETRY.slowIntervalMs,
  };
  const clock = options.clock ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const t0 = clock();
  let attempt = 0;
  for (;;) {
    options.signal?.throwIfAborted();
    attempt++;
    try {
      const value = await fn();
      return { value, attempts: attempt, elapsedMs: clock() - t0 };
    } catch (err) {
      const kind = classifyError(err);
      const elapsed = clock() - t0;
      options.onAttemptFailed?.({ attempt, atMs: elapsed, kind, message: describeError(err) });
      if (kind === "rejected") throw new UserRejectedError("Signature rejected in the wallet.", { cause: err });
      if (kind === "wallet" || kind === "no-wallet") throw toFheError(err);
      const delay = nextDelayMs(elapsed, o);
      if (elapsed + delay > o.timeoutMs) {
        const secs = Math.round(elapsed / 1000);
        if (kind === "not-entitled")
          throw new NotEntitledError(`Still not entitled to decrypt after ${secs} s (${attempt} attempts).`, { cause: err, attempts: attempt });
        throw new DecryptTimeoutError(`Decryption did not succeed within ${secs} s (${attempt} attempts): ${describeError(err)}`, {
          cause: err,
          attempts: attempt,
        });
      }
      await sleep(delay, options.signal);
    }
  }
}
