// The connected wallet's creatures, read from the chain (shared by the village, the Nest and the Lab), and what this
// browser knows about each one's last battle. Reads only; moved here from the Nest unchanged.
import { settlementCache, viewCache } from "./cache";
import { findOwnedCreatures, readCreature, readPendingBattle } from "./chain";
import { gateFor, heartsView, pendingState, projectCareer, type PendingState } from "./model/career";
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

/** What this browser knows about a creature's last fought battle: read or not, and its decided result. */
export function rowState(r: Row) {
  const settlement = r.pending ? settlementCache.get(r.pending) : null;
  const read = !!settlement || (!!r.pending && !!viewCache.get(r.pending, "challenger"));
  const pending: PendingState = pendingState(r.c, r.pending, read);
  const projected = projectCareer(r.c, settlement?.values ?? null);
  return { pending, projected, hearts: heartsView(r.c, settlement ? projected : null), gate: gateFor(projected), decided: !r.pending || !!settlement };
}

export const inPlay = (rows: Row[]) => rows.filter((r) => r.c.status === "active" && !r.c.seed);
export const finished = (rows: Row[]) => rows.filter((r) => r.c.status !== "active" && !r.c.seed);
