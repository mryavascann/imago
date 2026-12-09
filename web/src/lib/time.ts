export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

export function withTimeout<T>(p: Promise<T>, ms: number, label = "operation"): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error(`${label} timeout after ${ms} ms`)), ms))),
  ]).finally(() => clearTimeout(t));
}

export const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Short, single-line description of any thrown value (with up to two causes). */
export function describeError(err: unknown): string {
  if (err == null) return String(err);
  const e = err as { name?: string; code?: unknown; shortMessage?: string; message?: string; cause?: unknown };
  const parts: string[] = [];
  if (e.name && e.name !== "Error") parts.push(e.name);
  if (e.code !== undefined) parts.push(`[${String(e.code)}]`);
  parts.push(e.shortMessage ?? e.message ?? String(err));
  let c = e.cause as typeof e | undefined;
  for (let i = 0; c && i < 2; i++) {
    parts.push(`<- ${c.message ?? String(c)}`);
    c = c.cause as typeof e | undefined;
  }
  return parts.join(" ").slice(0, 600);
}
