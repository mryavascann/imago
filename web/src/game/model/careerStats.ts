// The careers counted from the game's events, for the site's stats file (public/history/sepolia-stats.json, written
// by tools/e2e/snapshot-logs.mjs, which runs this module through the web's Vite): finished careers, published ones,
// and the ones anyone can verify by the Hall's own rule (rankHall: six battles, every one recomputed from published
// values and equal to the chain). The Watch page decodes its logs with the same parseWatchLog.
import type { Interface } from "ethers";
import { rankHall } from "./hall";
import type { CareerCounts, HistoryStats, WalletCounts } from "./historyStats";
import { careersFromEvents, type WatchCareer, type WatchEvent } from "./watch";

export type RawLog = { topics: string[]; data: string; blockNumber: number; transactionHash: string; index: number };

/** One raw game log as a Watch event (named arguments, arrays spread); null for a log the ABI does not know. */
export function parseWatchLog(iface: Interface, l: RawLog): WatchEvent | null {
  try {
    const p = iface.parseLog({ topics: l.topics, data: l.data });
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

export function careerCounts(careers: WatchCareer[]): CareerCounts {
  return {
    careersFinished: careers.length,
    careersPublished: careers.filter((c) => c.published).length,
    careersVerifiable: rankHall(careers).length,
  };
}

/**
 * Distinct wallets that hatched at least one egg (owners of the Hatched events, seed and training creatures left out),
 * minus the project's own wallets (`excluded`, tools/e2e/project-wallets.json). `walletsExcluded`: how many of those
 * were actually among the owners. A wallet is what the chain shows: it is not a person.
 */
export function walletCounts(events: WatchEvent[], excluded: string[]): WalletCounts {
  const owners = new Set(events.filter((e) => e.name === "Hatched" && !e.args.seed).map((e) => String(e.args.owner).toLowerCase()));
  const project = new Set(excluded.map((a) => a.toLowerCase()));
  const removed = [...owners].filter((o) => project.has(o)).length;
  return { walletsPlayed: owners.size - removed, walletsExcluded: removed };
}

/** The counts for a list of raw logs (the saved copy's), in the file's shape. */
export function statsFromLogs(iface: Interface, logs: RawLog[], at: { toBlock: number; generatedAt: string }, excluded: string[] = []): HistoryStats {
  const events = logs.map((l) => parseWatchLog(iface, l)).filter((x): x is WatchEvent => !!x);
  return { v: 1, toBlock: at.toBlock, generatedAt: at.generatedAt, ...careerCounts(careersFromEvents(events)), ...walletCounts(events, excluded) };
}
