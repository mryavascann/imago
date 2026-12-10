// Hall of verified careers: finished careers whose six battles were all recomputed from published chain data and
// matched the chain (6/6), ranked by career score (wins + card). Ties: the career that finished earlier ranks higher.
import { LIFESPAN, type EvoClass } from "../types";
import type { WatchCareer } from "./watch";

export type HallFilter = "all" | "firstGame" | "free";

export type HallRow = {
  rank: number;
  creatureId: number;
  owner: string;
  mode: "firstGame" | "free";
  /** Career score, doubled (as on-chain). */
  scoreX2: number;
  wins: number;
  cls: EvoClass;
  /** Block of the retirement (earlier finishes win ties). */
  finishedBlock: number;
};

/** Only 6/6 verified careers, filtered by mode, best first; ranks are 1-based and shared by nobody (ties broken). */
export function rankHall(careers: WatchCareer[], filter: HallFilter = "all"): HallRow[] {
  const rows: Omit<HallRow, "rank">[] = careers
    .filter((c) => c.fullyVerified && c.total === LIFESPAN && c.verified === LIFESPAN && !!c.creature.retired)
    .map((c) => ({
      creatureId: c.creature.id,
      owner: c.creature.owner,
      mode: c.creature.mode === 0 ? ("firstGame" as const) : ("free" as const),
      scoreX2: c.creature.retired!.scoreX2,
      wins: c.wins,
      cls: c.creature.evoClass,
      finishedBlock: c.creature.retired!.block ?? Number.MAX_SAFE_INTEGER,
    }))
    .filter((r) => filter === "all" || r.mode === filter);
  rows.sort((a, b) => b.scoreX2 - a.scoreX2 || a.finishedBlock - b.finishedBlock || a.creatureId - b.creatureId);
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}
