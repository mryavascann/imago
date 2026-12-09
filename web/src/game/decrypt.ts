// Decryption flows of the game: public settlement with proof, the owner's private battle view, public reveal
// values (after retirement / revealDice) and the "Decrypt my nature" attempt that must fail.
import { decryptPrivate, decryptPublic, decryptPublicClear, pickClear } from "../fhe/api";
import { classifyError } from "../fhe/errors";
import { withDecryptRetry, type RetryAttempt } from "../fhe/retry";
import { describeError, sleep } from "../lib/time";
import type { ConnectedWallet } from "../wallet/wallet";
import { settlementCache, viewCache } from "./cache";
import { readCreatureHandles, readSettlementHandles } from "./chain";
import { GAME } from "./deployment";
import { buildSettlement, clearToNumber, type Settlement } from "./model/settlement";
import type { DecryptedView, Role } from "./model/script";
import type { Battle, Hex } from "./types";

export type DecryptProgress = (a: RetryAttempt) => void;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x.toLowerCase() === b[i]!.toLowerCase());

/**
 * Public decryption (with KMS proof) of a battle's settlement handles. Retries through the relayer's propagation
 * window after the receipt; gives up after the retry policy's limit with a typed error.
 */
export async function getSettlement(battleId: number, opts: { blockTag?: number; onAttempt?: DecryptProgress; signal?: AbortSignal } = {}): Promise<Settlement> {
  // a load-balanced RPC node one block behind may not know a battle that was just confirmed: re-read
  let handles: Hex[] = [];
  for (let k = 0; ; k++) {
    try {
      handles = await readSettlementHandles(battleId, opts.blockTag);
      break;
    } catch (err) {
      if (k >= 8) throw err;
      await sleep(1_000);
    }
  }
  const cached = settlementCache.get(battleId);
  if (cached && sameList(cached.handles, handles)) return cached;
  const res = await withDecryptRetry(() => decryptPublic(handles), { onAttemptFailed: opts.onAttempt, signal: opts.signal });
  const s = buildSettlement(battleId, handles, res.value);
  settlementCache.set(s);
  return s;
}

/** Handles of one owner's view: 6 hit buckets + flags (shared), then that owner's two own values. */
export function viewHandles(b: Battle, role: Role): Hex[] {
  const own = role === "challenger" ? b.own.slice(0, 2) : b.own.slice(2, 4);
  return [...b.shared, ...own];
}

/** The connected owner's private view of a battle (asks for the decrypt permit if this browser has none). */
export async function getOwnView(w: ConnectedWallet, b: Battle, role: Role, opts: { onAttempt?: DecryptProgress; signal?: AbortSignal } = {}): Promise<DecryptedView> {
  const cached = viewCache.get(b.id, role);
  if (cached) return cached;
  const handles = viewHandles(b, role);
  const res = await withDecryptRetry(
    () => decryptPrivate(w.ethereum, handles.map((h) => ({ handle: h, contractAddress: GAME }))),
    { onAttemptFailed: opts.onAttempt, signal: opts.signal },
  );
  const values = handles.map((h) => {
    const v = pickClear(res.value, h);
    if (v === undefined) throw new Error(`The relayer returned no value for ${h.slice(0, 10)}…`);
    return clearToNumber(v);
  });
  const view: DecryptedView = { role, shared: values.slice(0, 7), own: values.slice(7, 9) };
  viewCache.set(b.id, view);
  return view;
}

/** Values that are already public (reveals): read for display, with a short retry for relayer hiccups. */
export async function publicNumbers(handles: Hex[], onAttempt?: DecryptProgress): Promise<number[]> {
  if (handles.length === 0) return [];
  const res = await withDecryptRetry(() => decryptPublicClear(handles), { timeoutMs: 30_000, onAttemptFailed: onAttempt });
  return handles.map((h) => {
    const v = pickClear(res.value, h);
    if (v === undefined) throw new Error(`The relayer returned no value for ${h.slice(0, 10)}…`);
    return clearToNumber(v);
  });
}

export type NatureAttempt = { outcome: "not-entitled" | "decrypted" | "error"; message: string; values?: number[] };

/**
 * One real attempt to decrypt the creature's own hidden nature with the owner's permit. Nobody is on its ACL
 * before evolution or retirement, the owner included: the expected outcome is "not entitled".
 */
export async function tryDecryptNature(w: ConnectedWallet, creatureId: number): Promise<NatureAttempt> {
  const h = await readCreatureHandles(creatureId);
  try {
    const res = await decryptPrivate(w.ethereum, [
      { handle: h.element, contractAddress: GAME },
      { handle: h.affinity, contractAddress: GAME },
    ]);
    const values = [h.element, h.affinity].map((x) => clearToNumber(pickClear(res, x)));
    return { outcome: "decrypted", message: "Decrypted (this should never happen).", values };
  } catch (err) {
    const kind = classifyError(err);
    return { outcome: kind === "not-entitled" ? "not-entitled" : "error", message: describeError(err) };
  }
}
