// The creature as the player may see it now (game/model/ownView.ts), for screens that read one creature themselves
// (Lab, Setup, Card). Reactive to the battle being watched.
import { setupCache } from "./cache";
import { useBattleWatched } from "./localState";
import { ownView, type OwnView } from "./model/ownView";
import type { SettlementValues } from "./model/settlement";
import type { Creature } from "./types";

export function useOwnView(c: Creature, pending: number, settlement: SettlementValues | null, isOwner: boolean): OwnView {
  const watched = useBattleWatched(pending);
  // this browser sealed the pending battle: it is the owner's, even before the wallet has reconnected
  const own = isOwner || (!!pending && !!setupCache.get(pending));
  return ownView({ c, pendingBattleId: pending, settlement, watched, own });
}
