// This browser's memory of things only its player knows or already decrypted: the setups the player sealed (the
// chain keeps them encrypted until retirement), the player's decrypted battle views, and public settlements with
// their proofs (so a reload does not ask the relayer again). Everything is keyed by contract address.
import type { Settlement } from "./model/settlement";
import type { DecryptedView } from "./model/script";
import { GAME } from "./deployment";
import type { EvolveRequest } from "./types";

export type SealedSetup = { stats: number[]; focus: number; evolve: EvolveRequest };

/** v2: packed view handles. A record of another deployment (other address) or shape is simply never read. */
const prefix = () => `imago:${GAME.toLowerCase()}:v2:`;

export function load<T>(key: string): T | null {
  try {
    const raw = globalThis.localStorage?.getItem(prefix() + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function save(key: string, value: unknown) {
  try {
    globalThis.localStorage?.setItem(prefix() + key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the chain is still the source of truth */
  }
}

export const setupCache = {
  get: (battleId: number) => load<SealedSetup>(`setup:${battleId}`),
  set: (battleId: number, s: SealedSetup) => save(`setup:${battleId}`, s),
};

export const viewCache = {
  get: (battleId: number, role: DecryptedView["role"]) => load<DecryptedView>(`view:${battleId}:${role}`),
  set: (battleId: number, v: DecryptedView) => save(`view:${battleId}:${v.role}`, v),
};

export const settlementCache = {
  get: (battleId: number) => load<Settlement>(`settle:${battleId}`),
  set: (s: Settlement) => save(`settle:${s.battleId}`, s),
};

/** The last verification this browser ran for a finished career (the Nest album shows its seal from it). */
export const verifiedCache = {
  get: (creatureId: number) => load<{ verified: number; total: number }>(`verified:${creatureId}`),
  set: (creatureId: number, v: { verified: number; total: number }) => save(`verified:${creatureId}`, v),
};
