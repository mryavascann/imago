// Event logs over the RPCs that keep the chain's history. Public Sepolia nodes differ: some prune receipts older
// than ~10,000 blocks ("pruned history unavailable"), some cap the block range of one request, one serves the whole
// history at once. A log read asks them in order and falls through to the next on any failure, so one node's limits
// never end a scan another node can serve. Pure: the caller supplies how a URL is asked.
import { isTransient } from "./catchUp";

function allText(err: unknown): string {
  const parts: string[] = [];
  let e = err as Record<string, unknown> | undefined;
  for (let i = 0; e && typeof e === "object" && i < 5; i++) {
    for (const k of ["message", "shortMessage", "code"]) if (e[k] !== undefined) parts.push(String(e[k]));
    const info = e.info as { error?: { message?: unknown } } | undefined;
    if (info?.error?.message) parts.push(String(info.error.message));
    e = (e.error ?? e.cause) as Record<string, unknown> | undefined;
  }
  return parts.join(" ");
}

/** The node refuses this request's block range or result size (a smaller window would pass); not a rate limit. */
export function isRangeRefusal(err: unknown): boolean {
  const t = allText(err);
  if (/rate.?limit|too many requests|\b429\b/i.test(t)) return false;
  return /block range|range is|limited to|over limit|more than [\d,.]+ results|response size|range too (large|wide)|exceeds? (the )?(max(imum)? )?(block )?range/i.test(t);
}

export type LogReader = { read: <T>(run: (url: string) => Promise<T>) => Promise<T> };

/**
 * `read(run)` asks `urls` in order until one answers. A node that is unreachable or rate limited is asked last for
 * `coolMs`; a refusal about the request itself (range, pruned history) does not change the order. When every node
 * fails, a range refusal is thrown if there was one (the caller then asks a smaller window), else the last error.
 */
export function createLogReader(o: { urls: readonly string[]; now: () => number; coolMs?: number }): LogReader {
  const coolMs = o.coolMs ?? 30_000;
  const coolUntil = new Map<string, number>();
  return {
    async read<T>(run: (url: string) => Promise<T>): Promise<T> {
      const t = o.now();
      const cooling = (u: string) => (coolUntil.get(u) ?? 0) > t;
      const order = [...o.urls.filter((u) => !cooling(u)), ...o.urls.filter(cooling)];
      let last: unknown;
      let range: unknown;
      for (const url of order) {
        try {
          const r = await run(url);
          coolUntil.delete(url);
          return r;
        } catch (err) {
          last = err;
          if (isRangeRefusal(err)) range ??= err;
          else if (isTransient(err)) coolUntil.set(url, o.now() + coolMs);
        }
      }
      throw range ?? last ?? new Error("No RPC to read event logs from.");
    },
  };
}
