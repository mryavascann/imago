// The connected wallet's creatures, read from the chain (shared by the village, the Nest and the Lab), and what this
// browser knows about each one's last battle. Reads only; moved here from the Nest unchanged.
import { settlementCache } from "./cache";
import { findOwnedCreatures, readCreature, readPendingBattle } from "./chain";
import { battleWatched, seenStore } from "./localState";
import { ownView } from "./model/ownView";
import { LIFESPAN, type Creature } from "./types";

export type Row = { c: Creature; pending: number; rivalActive?: boolean };

export async function loadMine(account: string): Promise<Row[]> {
  const ids = await findOwnedCreatures(account as `0x${string}`);
  const rows = await Promise.all(
    ids.map(async (id) => {
      const c = await readCreature(id);
      const pending = c.status === "active" && !c.seed ? await readPendingBattle(id) : 0;
      let rivalActive: boolean | undefined;
      if (c.status === "active" && !c.seed && c.battlesPlayed < LIFESPAN) rivalActive = c.opponent !== 0;
      return { c, pending, rivalActive };
    }),
  );
  return rows.reverse();
}

/**
 * The wallet's own creature as its player may see it now (game/model/ownView.ts): the last fought battle watched in
 * this browser or not, and its decided result only once watched. `projected` is the career as shown.
 */
export function rowState(r: Row) {
  const settlement = r.pending ? settlementCache.get(r.pending) : null;
  const v = ownView({ c: r.c, pendingBattleId: r.pending, settlement: settlement?.values ?? null, watched: battleWatched(seenStore.get(), r.pending), own: true });
  return { ...v, projected: v.career };
}

export const inPlay = (rows: Row[]) => rows.filter((r) => r.c.status === "active" && !r.c.seed);
export const finished = (rows: Row[]) => rows.filter((r) => r.c.status !== "active" && !r.c.seed);
