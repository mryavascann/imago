// One request, and another one beside it when it has not answered after a while: the first good answer wins. A request
// that hangs (a connection that died while the network still worked on the job) then costs seconds, not a whole
// timeout. Identical decryption requests join the same job in the network (measured: same job id), so a repeat costs
// nothing and loses no progress.

export type FirstAnswerOptions = { everyMs: number; timeoutMs: number; label: string; signal?: AbortSignal };

/**
 * Starts `start` now and again every `everyMs` while nothing has answered. Resolves with the first answer; a failure
 * ends it at once (the retry policy decides what is next); `timeoutMs` bounds all of them. Every request still open
 * at the end is aborted through the signal it was given.
 */
export async function firstAnswer<T>(start: (signal: AbortSignal) => Promise<T>, { everyMs, timeoutMs, label, signal }: FirstAnswerOptions): Promise<T> {
  signal?.throwIfAborted();
  const all = new AbortController();
  let repeat: ReturnType<typeof setInterval> | undefined;
  let limit: ReturnType<typeof setTimeout> | undefined;
  const onAbort = () => all.abort(signal!.reason);
  try {
    return await new Promise<T>((resolve, reject) => {
      const go = () => void start(all.signal).then(resolve, reject);
      limit = setTimeout(() => reject(new Error(`${label} timeout after ${timeoutMs} ms`)), timeoutMs);
      repeat = setInterval(go, everyMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      all.signal.addEventListener("abort", () => reject(all.signal.reason), { once: true });
      go();
    });
  } finally {
    clearInterval(repeat);
    clearTimeout(limit);
    signal?.removeEventListener("abort", onAbort);
    all.abort(new Error(`${label}: no longer needed`));
  }
}
