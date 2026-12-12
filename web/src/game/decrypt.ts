// Decryption flows of the game: public settlement with proof, the owner's private battle view (packed handles from
// the `BattleHandles` event), public reveal values (after retirement / revealDice), the publication proof, and the
// "Decrypt my nature" attempt that must fail.
import { DECRYPT_REPEAT_MS, PUBLIC_DECRYPT } from "../config";
import { decryptPrivate, decryptPublic, decryptPublicClear, pickClear, type PublicDecryption } from "../fhe/api";
import { classifyError } from "../fhe/errors";
import { firstAnswer } from "../fhe/firstAnswer";
import { withDecryptRetry, type RetryAttempt } from "../fhe/retry";
import { describeError, sleep } from "../lib/time";
import type { ConnectedWallet } from "../wallet/wallet";
import { settlementCache, viewCache } from "./cache";
import { readCreatureHandles, readSettlementHandles } from "./chain";
import { GAME } from "./deployment";
import { ensurePermit } from "./permit";
import { chunkList } from "./model/published";
import { buildSettlement, clearToBigInt, clearToNumber, type Settlement } from "./model/settlement";
import type { DecryptedView, Role } from "./model/script";
import type { BattleHandles, Hex } from "./types";

export type DecryptProgress = (a: RetryAttempt) => void;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x.toLowerCase() === b[i]!.toLowerCase());

/** One decryption (≤ 50 handles) with its own timeout; a request that hangs gets another one beside it (firstAnswer.ts). */
const asked = (label: string, signal?: AbortSignal) => ({ everyMs: DECRYPT_REPEAT_MS, timeoutMs: PUBLIC_DECRYPT.requestTimeoutMs, label, signal });
const timedPublic = (handles: Hex[], signal?: AbortSignal) => firstAnswer((s) => decryptPublic(handles, { signal: s }), asked("Public decryption request", signal));
const timedPublicClear = (handles: Hex[]) => firstAnswer((s) => decryptPublicClear(handles, { signal: s }), asked("Public decryption request"));
/**
 * The private decryption, once the signature step is over (permit.ts). `stored` false: this browser could not keep the
 * permit, so each request signs again: then one request only, with the time a signature needs, never repeated by itself.
 */
const SIGNING_REQUEST_TIMEOUT_MS = 120_000;
const timedPrivate = (w: ConnectedWallet, handles: Hex[], stored: boolean, signal?: AbortSignal) =>
  firstAnswer((s) => decryptPrivate(w.ethereum, handles.map((x) => ({ handle: x, contractAddress: GAME })), { signal: s, account: w.account }), {
    ...asked("Private decryption request", signal),
    ...(stored ? {} : { everyMs: SIGNING_REQUEST_TIMEOUT_MS + 1, timeoutMs: SIGNING_REQUEST_TIMEOUT_MS }),
  });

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
  const res = await withDecryptRetry(() => timedPublic(handles, opts.signal), { onAttemptFailed: opts.onAttempt, signal: opts.signal });
  const s = buildSettlement(battleId, handles, res.value);
  settlementCache.set(s);
  return s;
}

/** Handles of one owner's view: the shared handle, then that owner's own handle. */
export function viewHandles(h: BattleHandles, role: Role): [Hex, Hex] {
  return [h.shared, role === "challenger" ? h.ownChallenger : h.ownDefender];
}

/** The connected owner's private view of a battle: first the signature step (if this browser has no permit), then the decryption. */
export async function getOwnView(
  w: ConnectedWallet,
  h: BattleHandles,
  role: Role,
  opts: { onAttempt?: DecryptProgress; signal?: AbortSignal } = {},
): Promise<DecryptedView> {
  const cached = viewCache.get(h.battleId, role);
  if (cached) return cached;
  const handles = viewHandles(h, role);
  const stored = await ensurePermit(w);
  opts.signal?.throwIfAborted();
  const res = await withDecryptRetry(() => timedPrivate(w, handles, stored, opts.signal), { onAttemptFailed: opts.onAttempt, signal: opts.signal });
  const [shared, own] = handles.map((x) => {
    const v = pickClear(res.value, x);
    if (v === undefined) throw new Error(`The relayer returned no value for ${x.slice(0, 10)}…`);
    return clearToBigInt(v);
  }) as [bigint, bigint];
  const view: DecryptedView = { role, shared: shared.toString(), own: Number(own) };
  viewCache.set(h.battleId, view);
  return view;
}

/**
 * Values that are already public (reveals), for display: split into requests of at most 50 handles, each with a
 * timeout and the retry policy. Returned as bigints (packed values exceed a JS number).
 */
export async function publicValues(handles: Hex[], onAttempt?: DecryptProgress): Promise<bigint[]> {
  if (handles.length === 0) return [];
  const out = new Map<string, bigint>();
  for (const part of chunkList(handles, PUBLIC_DECRYPT.maxHandles)) {
    const res = await withDecryptRetry(() => timedPublicClear(part), { timeoutMs: 60_000, onAttemptFailed: onAttempt });
    for (const h of part) {
      const v = pickClear(res.value, h);
      if (v === undefined) throw new Error(`The relayer returned no value for ${h.slice(0, 10)}…`);
      out.set(h.toLowerCase(), clearToBigInt(v));
    }
  }
  return handles.map((h) => out.get(h.toLowerCase())!);
}

/** Small public values (bools, euint8) as numbers. */
export async function publicNumbers(handles: Hex[], onAttempt?: DecryptProgress): Promise<number[]> {
  return (await publicValues(handles, onAttempt)).map((v) => clearToNumber(v));
}

/**
 * Public decryption WITH proof of an exact handle list (≤ 50: one request), e.g. `publishHandles` for `publish`.
 * The KMS proof is valid only for this list in this order: it is never deduplicated or reordered.
 */
export async function publicProof(handles: Hex[], opts: { onAttempt?: DecryptProgress; signal?: AbortSignal } = {}): Promise<PublicDecryption> {
  if (handles.length > PUBLIC_DECRYPT.maxHandles) throw new Error(`A proof request holds at most ${PUBLIC_DECRYPT.maxHandles} handles (got ${handles.length}).`);
  const res = await withDecryptRetry(() => timedPublic(handles, opts.signal), { onAttemptFailed: opts.onAttempt, signal: opts.signal });
  return res.value;
}

export type NatureAttempt = { outcome: "not-entitled" | "decrypted" | "error"; message: string; values?: number[] };

/**
 * One real attempt to decrypt the creature's own hidden nature with the owner's permit. Nobody is on its ACL
 * before retirement, the owner included: the expected outcome is "not entitled".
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
