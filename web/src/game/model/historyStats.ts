// The site's small summary of the game's history (public/history/sepolia-stats.json, written by
// tools/e2e/snapshot-logs.mjs next to the saved copy of the events, counted by model/careerStats.ts with the Hall's
// own rule): read lazily by the entry screen and the village for one line. The count is the Hall's at the copy's
// block, so the line says "as of" that day; it is never called live. Light on purpose (no game code): it ships with
// the first screen.
export const STATS_URL = "/history/sepolia-stats.json";

export type CareerCounts = {
  /** Finished careers the Watch page lists (retired, not seeds, at least one battle). */
  careersFinished: number;
  /** Of those, careers with at least one publication event. */
  careersPublished: number;
  /** Of those, careers the Hall shows: six battles, every one recomputed and equal to the chain. */
  careersVerifiable: number;
};

export type WalletCounts = {
  /** Distinct wallets that hatched an egg, the project's own wallets left out (guest wallets of tests still in). */
  walletsPlayed: number;
  /** How many of the project's wallets (tools/e2e/project-wallets.json) were left out. */
  walletsExcluded: number;
};

export type HistoryStats = { v: 1; toBlock: number; generatedAt: string } & CareerCounts & WalletCounts;

const count = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;

/** The file's body, checked; null for anything else. */
export function readStats(x: unknown): HistoryStats | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (s.v !== 1 || !count(s.toBlock) || typeof s.generatedAt !== "string" || Number.isNaN(Date.parse(s.generatedAt))) return null;
  if (!count(s.careersFinished) || !count(s.careersPublished) || !count(s.careersVerifiable)) return null;
  if (!count(s.walletsPlayed) || !count(s.walletsExcluded)) return null;
  return s as unknown as HistoryStats;
}

const asOf = (s: HistoryStats) =>
  `as of ${new Date(s.generatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`.replace(/\s/g, " ");

/** "N wallets played as of <day>" for the live line's end: a static count, so it carries its day. Null at zero. */
export function walletsLine(s: HistoryStats | null | undefined): string | null {
  if (!s || s.walletsPlayed === 0) return null;
  const n = s.walletsPlayed;
  return `${n.toLocaleString("en-US")} ${n === 1 ? "wallet" : "wallets"} played ${asOf(s)}`;
}

/**
 * The line (the check mark and "check one →" are drawn around it): how many finished careers anyone can verify from
 * chain data, as of the copy's day (UTC). Null when there is none, or no file.
 */
export function verifiedLine(s: HistoryStats | null | undefined): string | null {
  if (!s || s.careersVerifiable === 0) return null;
  const n = s.careersVerifiable;
  // "as of <day>" never breaks inside
  return `${n.toLocaleString("en-US")} ${n === 1 ? "career" : "careers"} anyone can verify from chain data, ${asOf(s)}`;
}
