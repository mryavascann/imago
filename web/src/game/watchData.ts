// Event scan for the Watch page: every log of the game contract the page needs, read from the public RPC in block
// windows from the deploy block (public RPCs cap the range: the window shrinks when one is refused), and cached in
// localStorage per game address, so a return visit only reads the new blocks. No wallet, no decryption service.
import type { Log } from "ethers";
import { withLogCopy } from "../chain/logSnapshot";
import { withLogRead } from "../chain/rpc";
import { sleep } from "../lib/time";
import { gameInterface } from "./chain";
import { DEPLOYMENT, GAME } from "./deployment";
import type { WatchEvent } from "./model/watch";

export const WATCH_EVENTS = [
  "Hatched",
  "SeedKind",
  "BattleFought",
  "BattleSettled",
  "Evolved",
  "EndOfLifeGuesses",
  "EvolutionSettled",
  "Retired",
  "CreaturePublished",
  "BattlePublished",
] as const;

/** Log scan window: starts here, shrinks (÷5, down to 500) when the RPC refuses a range. */
export const LOG_WINDOW = { initial: 50_000, min: 500 } as const;

type RawLog = { topics: string[]; data: string; blockNumber: number; transactionHash: string; index: number };
type Cached = { v: 1; game: string; fromBlock: number; toBlock: number; logs: RawLog[] };

const cacheKey = () => `imago:${GAME.toLowerCase()}:v2:watch-logs`;

function loadCache(): Cached | null {
  try {
    const raw = globalThis.localStorage?.getItem(cacheKey());
    if (!raw) return null;
    const c = JSON.parse(raw) as Cached;
    return c.v === 1 && c.game.toLowerCase() === GAME.toLowerCase() && c.fromBlock === DEPLOYMENT.deployBlock ? c : null;
  } catch {
    return null;
  }
}

function saveCache(c: Cached) {
  try {
    globalThis.localStorage?.setItem(cacheKey(), JSON.stringify(c));
  } catch {
    /* storage full: the next visit scans again */
  }
}

function parse(l: RawLog): WatchEvent | null {
  try {
    const p = gameInterface.parseLog({ topics: l.topics, data: l.data });
    if (!p) return null;
    const args: Record<string, unknown> = {};
    p.fragment.inputs.forEach((input, i) => {
      const v = p.args[i];
      args[input.name] = Array.isArray(v) || (v && typeof v === "object" && "toArray" in (v as object)) ? [...(v as Iterable<unknown>)] : v;
    });
    return { name: p.name, args, txHash: l.transactionHash, blockNumber: l.blockNumber, logIndex: l.index };
  } catch {
    return null;
  }
}

export type ScanProgress = { from: number; to: number; head: number; logs: number };

/**
 * All Watch events since the deploy block. The last ~12 blocks are always re-read (a lagging node may not have
 * served them yet); everything before is taken from the cache.
 */
export async function scanWatchEvents(
  onProgress?: (p: ScanProgress) => void,
): Promise<{ events: WatchEvent[]; head: number; cachedTo: number; copyTo: number | null }> {
  const topic0 = WATCH_EVENTS.map((name) => gameInterface.getEvent(name)!.topicHash);
  const head = await withLogRead((p) => p.getBlockNumber());
  const cached = loadCache();
  const safeTo = cached ? Math.max(DEPLOYMENT.deployBlock - 1, cached.toBlock - 12) : DEPLOYMENT.deployBlock - 1;
  const kept: RawLog[] = cached ? cached.logs.filter((l) => l.blockNumber <= safeTo) : [];
  /** [start, head] over the history RPCs, in windows. */
  const scan = async (start: number): Promise<RawLog[]> => {
    const logs: RawLog[] = [];
    let step: number = LOG_WINDOW.initial;
    let hiccups = 0;
    for (let from = start; from <= head; ) {
      const to = Math.min(head, from + step - 1);
      onProgress?.({ from, to, head, logs: kept.length + logs.length });
      try {
        const got: Log[] = await withLogRead((p) => p.getLogs({ address: GAME, topics: [topic0], fromBlock: from, toBlock: to }));
        for (const l of got)
          logs.push({ topics: [...l.topics], data: l.data, blockNumber: l.blockNumber, transactionHash: l.transactionHash, index: l.index });
        from = to + 1;
        hiccups = 0;
      } catch (err) {
        if (++hiccups > 6) throw err;
        if (step > LOG_WINDOW.min) step = Math.max(LOG_WINDOW.min, Math.floor(step / 5));
        await sleep(600 * hiccups);
      }
    }
    return logs;
  };
  // when the history RPCs fail, the old part comes from the site's saved copy (chain/logSnapshot.ts)
  const read = await withLogCopy({ address: GAME, topics: [topic0], fromBlock: safeTo + 1, scan, fromCopy: (l) => l });
  const logs: RawLog[] = [...kept, ...read.logs];
  // dedupe (a re-read tail may repeat logs) and keep chain order
  const seen = new Set<string>();
  const unique = logs.filter((l) => {
    const k = `${l.transactionHash}:${l.index}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // events from the copy are not cached: the next visit asks the chain again (and says so if the copy is still needed)
  if (read.copyTo === null) saveCache({ v: 1, game: GAME, fromBlock: DEPLOYMENT.deployBlock, toBlock: head, logs: unique });
  return { events: unique.map(parse).filter((x): x is WatchEvent => !!x), head, cachedTo: cached?.toBlock ?? 0, copyTo: read.copyTo };
}
