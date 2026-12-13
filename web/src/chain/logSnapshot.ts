// The site's saved copy of the game's events (public/history/sepolia-logs.json, written by
// tools/e2e/snapshot-logs.mjs): the last resort when the history RPCs do not answer. A log scan asks the RPCs first;
// only when its scan fails does it take the old part of the range from the copy and read the rest (recent blocks,
// which even a pruning node serves) from the chain. The screens then say so (COPY_NOTE) instead of claiming a reading
// from chain data alone.
import { createStore } from "../lib/store";

export type SnapshotLog = { blockNumber: number; transactionHash: string; index: number; topics: string[]; data: string };
export type SnapshotContract = { fromBlock: number; toBlock: number; logs: SnapshotLog[] };
export type LogSnapshot = { v: 1; chainId: number; generatedAt: string; contracts: Record<string, SnapshotContract> };
/** eth_getLogs topics: position by position, `null` is any, an array is any of them. */
export type TopicFilter = ReadonlyArray<string | null | ReadonlyArray<string> | undefined>;

export const SNAPSHOT_URL = "/history/sepolia-logs.json";

const isInt = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x);
const isHex = (x: unknown): x is string => typeof x === "string" && /^0x[0-9a-fA-F]*$/.test(x);

function isLog(l: unknown): l is SnapshotLog {
  const x = l as SnapshotLog;
  return !!x && isInt(x.blockNumber) && isInt(x.index) && isHex(x.transactionHash) && isHex(x.data) && Array.isArray(x.topics) && x.topics.every(isHex);
}

/** The copy, or null when `raw` is not one (a malformed file counts as no copy). */
export function parseSnapshot(raw: unknown): LogSnapshot | null {
  const s = raw as LogSnapshot;
  if (!s || typeof s !== "object" || s.v !== 1 || !isInt(s.chainId) || !s.contracts || typeof s.contracts !== "object") return null;
  const contracts: Record<string, SnapshotContract> = {};
  for (const [address, c] of Object.entries(s.contracts)) {
    if (!c || !isInt(c.fromBlock) || !isInt(c.toBlock) || !Array.isArray(c.logs) || !c.logs.every(isLog)) return null;
    contracts[address.toLowerCase()] = c;
  }
  return { ...s, contracts };
}

/** The range of `address` in the copy when it covers `fromBlock` (the start of a scan), else null. */
export function copyCovers(s: LogSnapshot | null, address: string, fromBlock: number): { fromBlock: number; toBlock: number } | null {
  const c = s?.contracts[address.toLowerCase()];
  return c && c.fromBlock <= fromBlock && fromBlock <= c.toBlock ? { fromBlock: c.fromBlock, toBlock: c.toBlock } : null;
}

const topicMatches = (want: TopicFilter[number], got: string | undefined) => {
  if (want === null || want === undefined) return true;
  if (got === undefined) return false;
  const g = got.toLowerCase();
  return typeof want === "string" ? want.toLowerCase() === g : want.some((w) => w.toLowerCase() === g);
};

/** The copy's logs of `address` in [fromBlock, toBlock] that match `topics`, in chain order (eth_getLogs semantics). */
export function snapshotLogs(s: LogSnapshot, f: { address: string; topics: TopicFilter; fromBlock: number; toBlock: number }): SnapshotLog[] {
  const c = s.contracts[f.address.toLowerCase()];
  if (!c) return [];
  return c.logs.filter((l) => l.blockNumber >= f.fromBlock && l.blockNumber <= f.toBlock && f.topics.every((t, i) => topicMatches(t, l.topics[i])));
}

/** A once-only fetch of the copy; never rejects (no file, a failed fetch or a broken body: null). */
export function createSnapshotLoader(url: string, fetchFn: (url: string) => Promise<Response> = (u) => fetch(u)): () => Promise<LogSnapshot | null> {
  let p: Promise<LogSnapshot | null> | null = null;
  return () =>
    (p ??= (async () => {
      try {
        const r = await fetchFn(url);
        return r.ok ? parseSnapshot(await r.json()) : null;
      } catch {
        return null;
      }
    })());
}

export const loadLogSnapshot = createSnapshotLoader(SNAPSHOT_URL);

// ---- the fallback, shared by getContractLogs and the Watch scan -----------------------------------------------------

/** Set when data from the copy was used: the copy's last block, and how many scans used it (this page load). */
export const logCopyUsed = createStore<{ toBlock: number; uses: number } | null>(null);

/** The plain line the screens show when their data came (in part) from the copy. */
export const copyNote = (toBlock: number) =>
  `Read from the site's saved copy of the game's events up to block ${toBlock.toLocaleString("en-US")}: the history nodes did not answer. Newer events come from the chain.`;

/** After a scan failed and the copy served it, the next scans go to "copy + rest" at once for this long. */
export const PREFER_COPY_MS = 60_000;
let preferCopyUntil = 0;

/**
 * Logs of `address` from `fromBlock` to the head: `scan(from)` (the RPC scan from `from` to latest, with its own
 * retries) first; when it fails and the copy covers `fromBlock`, the copy's logs up to its last block and `scan` of
 * the rest. If the rest fails too, that error is thrown. For PREFER_COPY_MS after such a failure the RPC-only try is
 * skipped. `copyTo` is the copy's last block when the copy was used.
 */
export async function withLogCopy<T>(o: {
  address: string;
  topics: TopicFilter;
  fromBlock: number;
  scan: (from: number) => Promise<T[]>;
  fromCopy: (l: SnapshotLog) => T | null;
  load?: () => Promise<LogSnapshot | null>;
  now?: () => number;
}): Promise<{ logs: T[]; copyTo: number | null }> {
  const load = o.load ?? loadLogSnapshot;
  const now = o.now ?? Date.now;
  const viaCopy = async (s: LogSnapshot, toBlock: number) => {
    const old = snapshotLogs(s, { address: o.address, topics: o.topics, fromBlock: o.fromBlock, toBlock })
      .map(o.fromCopy)
      .filter((x): x is T => x !== null);
    const rest = await o.scan(toBlock + 1);
    logCopyUsed.set((u) => ({ toBlock, uses: (u?.uses ?? 0) + 1 }));
    return { logs: [...old, ...rest], copyTo: toBlock };
  };
  if (preferCopyUntil > now()) {
    const s = await load();
    const c = copyCovers(s, o.address, o.fromBlock);
    if (s && c) return viaCopy(s, c.toBlock);
  }
  try {
    return { logs: await o.scan(o.fromBlock), copyTo: null };
  } catch (err) {
    const s = await load();
    const c = copyCovers(s, o.address, o.fromBlock);
    if (!s || !c) throw err;
    preferCopyUntil = now() + PREFER_COPY_MS;
    console.warn("[logs] history RPCs failed, using the saved copy up to block", c.toBlock, (err as Error)?.message);
    return viaCopy(s, c.toBlock);
  }
}

/** Tests only: forget the "prefer the copy" window. */
export function resetLogCopyForTests(): void {
  preferCopyUntil = 0;
  logCopyUsed.set(null);
}
