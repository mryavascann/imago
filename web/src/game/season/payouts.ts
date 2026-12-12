// The transactions that closed and paid a season (the Ranked screen links them): the vault keeps no transaction
// hashes, so they come from its Finalized and PrizePaid events (both filtered by the indexed season). The read starts
// about where the season ended (from the latest block's time, never before the vault's deploy block): a payment can
// only come after the end, so nothing older is read. Pure parts here; the read is chain.ts readSeasonPayouts.

/** Sepolia's slot time. A missed slot means fewer blocks than slots, so the estimate only starts earlier. */
export const SLOT_SECONDS = 12;
/** Blocks read before the estimated end block (clock drift, a slow first payment is after it anyway). */
const MARGIN_BLOCKS = 600;

export function payoutScanFrom({ head, headTime, end, deployBlock }: { head: number; headTime: number; end: number; deployBlock: number }): number {
  const back = Math.max(0, Math.ceil((headTime - end) / SLOT_SECONDS)) + MARGIN_BLOCKS;
  return Math.max(deployBlock, head - back);
}

type Log = { name: string; args: Record<string, unknown> | { [k: string]: unknown }; txHash: string; blockNumber: number; logIndex: number };
export type PayoutTxs = { finalized: string | null; paid: Map<number, string> };

/** The season's finalize transaction and, per paid rank (1 = first), the transaction that paid it. */
export function payoutTxs(season: number, logs: readonly Log[]): PayoutTxs {
  const out: PayoutTxs = { finalized: null, paid: new Map() };
  const sorted = [...logs].sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  for (const l of sorted) {
    const a = l.args as Record<string, unknown>;
    if (Number(a.season) !== season) continue;
    if (l.name === "Finalized" && out.finalized === null) out.finalized = l.txHash;
    if (l.name === "PrizePaid") {
      const rank = Number(a.rank);
      if (rank > 0 && !out.paid.has(rank)) out.paid.set(rank, l.txHash);
    }
  }
  return out;
}
