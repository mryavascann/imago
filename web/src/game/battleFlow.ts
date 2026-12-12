// The battle transaction, persisted step by step so a reload at any point resumes from chain state:
//   encrypting -> awaiting signature -> sent (hash) -> confirmed (battle id) -> decrypting -> done | failed
// One transaction carries the setup, the optional evolution and the previous battle's settlement proof.
// The Arena page drives "decrypting" (see arenaFlow.ts); this module owns everything up to the battle id.
import type { TransactionReceipt } from "ethers";
import { encryptValues } from "../fhe/api";
import { classifyError } from "../fhe/errors";
import { withRead } from "../chain/rpc";
import { createStore } from "../lib/store";
import { sleep } from "../lib/time";
import { playSound } from "../sound/engine";
import { advance, fail, isTerminal, pendingSlot, startAction, type ActionStatus } from "../tx/status";
import { isGuest, playingAsGuest, type ConnectedWallet } from "../wallet/wallet";
import { walletWords } from "../wallet/guestFlow";
import { guestAccount } from "../wallet/guestWallet";
import { setupCache } from "./cache";
import { findBattlesOf, noteCreatedId, noteOwnReceipt, parseBattleHandles, rememberBattleHandles } from "./chain";
import { GAME } from "./deployment";
import { explainError, type Explained } from "./errors";
import { sealSetup } from "./model/setup";
import type { WarmScene } from "./model/warmup";
import { askPermitEarly } from "./permit";
import { createPresealer, presealKey } from "./preseal";
import type { Settlement } from "./model/settlement";
import { confirm, ensureSepolia, prepareGameTx, receiptEvents, sendPrepared } from "./tx";
import type { EvolveRequest, Hex } from "./types";

export type PendingBattle = {
  id: string;
  creatureId: number;
  player: Hex;
  /** Block when the attempt started: lower bound for recovering the transaction from events. */
  fromBlock: number;
  stats: number[];
  focus: number;
  evolve: EvolveRequest;
  /** Previous battle settled inside this transaction (0 = none). */
  settles: number;
  action: ActionStatus;
  battleId?: number;
  /** The encrypted setup (handles + input proof), kept so a rejected or failed wallet step can be retried as is. */
  sealed?: { handles: string[]; inputProof: string };
  /** The two creatures and the arena, for the warm-up shown while the battle is on its way (public art only). */
  scene?: WarmScene;
  /** What the last failure means (its contract error code and the actions offered beside it: rematch, reload, get ETH). */
  explained?: Explained;
};

export type BattleFlowState = { record: PendingBattle | null; busy: boolean; note?: string };

const slot = pendingSlot<PendingBattle>(`battle:${GAME.toLowerCase()}`, 2);
export const battleFlow = createStore<BattleFlowState>({ record: slot.load(), busy: false });

function save(record: PendingBattle | null) {
  if (record) slot.save(record);
  else slot.clear();
  battleFlow.set((s) => ({ ...s, record }));
}
const current = () => battleFlow.get().record;

/** The record if it belongs to `account` (or while no wallet is connected yet); a record of another account is not shown. */
export function recordFor(record: PendingBattle | null, account: string | undefined): PendingBattle | null {
  if (!record) return null;
  return !account || record.player.toLowerCase() === account.toLowerCase() ? record : null;
}
function patch(fn: (r: PendingBattle) => PendingBattle) {
  const r = current();
  if (r) save(fn(r));
}
const note = (busy: boolean, text?: string) => battleFlow.set((s) => ({ ...s, busy, note: text }));

type Sealed = Awaited<ReturnType<typeof encryptValues>>;
const presealer = createPresealer<Sealed>();
const sealValues = (w: ConnectedWallet, values: number[]) =>
  encryptValues({
    values: values.map((v) => ({ type: "euint8" as const, value: v })),
    contractAddress: GAME,
    userAddress: w.account,
    ethereum: w.ethereum,
  });

/**
 * Encrypts the setup on screen ahead of the click (see preseal.ts): "Seal and battle" then finds it ready. Does nothing
 * for an invalid setup or while a battle is being sent.
 */
export function presealBattle(w: ConnectedWallet, input: { creatureId: number; stats: number[]; focus: number }): void {
  if (battleFlow.get().busy) return;
  let values: number[];
  try {
    values = sealSetup(input.stats, input.focus);
  } catch {
    return;
  }
  presealer.want(presealKey(w.account, input.creatureId, values), () => sealValues(w, values));
}

function failWith(err: unknown) {
  const kind = classifyError(err);
  const explained = explainError(err);
  patch((r) => ({ ...r, action: fail(r.action, explained.message, kind), explained }));
}

/**
 * Starts the battle transaction. Throws before anything is sent when the setup is invalid. Returns once the
 * wallet has returned a hash (the caller moves to the Arena) or the attempt failed (see the record).
 */
export async function startBattle(
  w: ConnectedWallet,
  input: { creatureId: number; stats: number[]; focus: number; evolve: EvolveRequest; settlement: Settlement | null; scene?: WarmScene },
): Promise<void> {
  const values = sealSetup(input.stats, input.focus); // refuses any invalid setup: nothing leaves the screen
  if (battleFlow.get().busy) return;
  // a failed attempt with the same setup keeps its encrypted inputs: "Try again" reuses them (nothing is re-sealed)
  const prev = current();
  const reuse =
    prev && prev.action.phase === "failed" && !prev.battleId && !prev.action.txHash && prev.sealed && prev.creatureId === input.creatureId &&
    prev.player.toLowerCase() === w.account.toLowerCase() && prev.focus === values[4] && prev.stats.every((v, i) => v === values[i])
      ? prev.sealed
      : null;
  note(true, reuse ? "Reusing your sealed setup…" : "Encrypting your setup in the browser…");
  try {
    // the encryption starts at once (or was done ahead, while the setup was on screen); the block number is read meanwhile
    const ahead = reuse ? null : presealer.take(presealKey(w.account, input.creatureId, values));
    const sealing: Promise<Sealed> = reuse
      ? Promise.resolve(reuse as Sealed)
      : (ahead ?? Promise.reject(new Error("none"))).catch(() => sealValues(w, values));
    sealing.catch(() => {}); // awaited below; a failure before then is reported there
    const fromBlock = await withRead((p) => p.getBlockNumber());
    const id = crypto.randomUUID();
    live.add(id);
    save({
      id,
      creatureId: input.creatureId,
      player: w.account,
      fromBlock,
      stats: values.slice(0, 4),
      focus: values[4]!,
      evolve: input.evolve,
      settles: input.settlement?.battleId ?? 0,
      action: startAction("encrypting"),
      sealed: reuse ?? undefined,
      scene: input.scene,
    });
    const enc = await sealing;
    patch((r) => ({ ...r, sealed: { handles: [...enc.handles], inputProof: enc.inputProof }, action: advance(r.action, "awaiting-signature") }));
    note(true, walletWords(isGuest()).battleChecking);
    await ensureSepolia(w);
    const evo = [input.evolve.evolve, input.evolve.guessElement, input.evolve.guessAffinity];
    const prepared = await prepareGameTx(w, "battle", [
      input.creatureId,
      enc.handles,
      enc.inputProof,
      evo,
      input.settlement?.cleartexts ?? "0x",
      input.settlement?.proof ?? "0x",
    ]);
    note(true, walletWords(isGuest()).battleConfirm);
    const hash = await sendPrepared(w, prepared);
    patch((r) => ({ ...r, action: advance(r.action, "sent", { txHash: hash }) }));
    playSound("tx-sent");
    // the signature that opens the battle's own signs (only when this browser has none): asked now, right after the
    // player confirmed the battle in the same wallet, so it is done before the battle is on-chain. A guest signs by itself
    if (!isGuest()) askPermitEarly(w);
  } catch (err) {
    failWith(err);
    note(false);
    return;
  }
  note(false);
  // the screen moves to the Arena now; the receipt is awaited here (and again by resumeBattle after a reload)
  await confirmBattle();
}

/** From "sent": receipt -> battle id. Idempotent; used right after sending and on resume. */
export async function confirmBattle(): Promise<number | null> {
  const r = current();
  if (!r) return null;
  if (r.battleId) return r.battleId;
  if (r.action.phase !== "sent" || !r.action.txHash) return null;
  note(true, "Waiting for Sepolia to include your battle transaction (about 12 s)…");
  try {
    const receipt = await battleReceipt(r);
    const ev = receiptEvents(receipt, "BattleFought")[0];
    if (!ev) throw new Error("No BattleFought event in the receipt.");
    const battleId = Number(ev.battleId);
    noteOwnReceipt(receipt.blockNumber);
    noteCreatedId("battle", battleId);
    // the view handles are only emitted: keep them from the receipt (no log query needed later)
    const hv = receiptEvents(receipt, "BattleHandles")[0];
    if (hv) rememberBattleHandles(parseBattleHandles(hv));
    setupCache.set(battleId, { stats: r.stats, focus: r.focus, evolve: r.evolve });
    patch((x) => ({ ...x, battleId, action: advance(x.action, "confirmed", { blockNumber: receipt.blockNumber }) }));
    if (live.has(r.id)) playSound("tx-confirmed");
    return battleId;
  } catch (err) {
    failWith(err);
    return null;
  } finally {
    note(false);
  }
}

/** How often a battle waiting for its receipt also looks for its BattleFought event. */
const REPLACED_POLL_MS = 30_000;

/**
 * The battle's receipt. A transaction the wallet replaced ("Speed up" sends the same battle under a new hash) never
 * gets a receipt for the old hash: while waiting, the creature's BattleFought event since the attempt began is looked
 * for too, and a battle found under another hash is followed instead.
 */
async function battleReceipt(r: PendingBattle): Promise<TransactionReceipt> {
  const hash = r.action.txHash!;
  const stop = new AbortController();
  const replaced = (async () => {
    for (;;) {
      await sleep(REPLACED_POLL_MS, stop.signal);
      const found = (await findBattlesOf(r.creatureId, r.fromBlock).catch(() => [])).at(-1);
      if (found && found.txHash.toLowerCase() !== hash.toLowerCase()) return found.txHash;
    }
  })();
  try {
    return await Promise.race([
      confirm(hash, { signal: stop.signal }),
      replaced.then((h) => {
        patch((x) => ({ ...x, action: advance(x.action, "sent", { txHash: h }) }));
        return confirm(h);
      }),
    ]);
  } finally {
    stop.abort();
  }
}

/** A guest's transaction still waiting in the mempool (its pending nonce ahead of the latest). False when unknown. */
async function guestTxPending(player: string): Promise<boolean> {
  if (guestAccount()?.toLowerCase() !== player.toLowerCase()) return false;
  try {
    const [pending, latest] = await Promise.all([
      withRead((p) => p.getTransactionCount(player, "pending")),
      withRead((p) => p.getTransactionCount(player, "latest")),
    ]);
    return pending > latest;
  } catch {
    return false;
  }
}
const MEMPOOL_POLL_MS = 6_000;
const MEMPOOL_TRIES = 20;

/** Marks the record's decryption steps (driven by the Arena). */
export function markBattle(battleId: number, phase: "decrypting" | "done") {
  const r = current();
  if (!r || r.battleId !== battleId || isTerminal(r.action.phase) || r.action.phase === phase) return;
  patch((x) => ({ ...x, action: advance(x.action, phase) }));
}

export function failBattle(battleId: number, message: string, kind?: string) {
  const r = current();
  if (!r || r.battleId !== battleId) return;
  patch((x) => ({ ...x, action: fail(x.action, message, kind) }));
}

const resumed = new Set<string>();
/** Attempts started in this page (their steps sound); an attempt picked up after a reload stays silent. */
const live = new Set<string>();

/**
 * After a reload: continues the persisted attempt from chain state.
 * - encrypting: nothing was sent; the attempt is marked failed (start again from Setup).
 * - awaiting signature: the wallet may still have sent it; look for our BattleFought event since the attempt began.
 * - sent: wait for the receipt.
 */
export async function resumeBattle(): Promise<void> {
  const r = current();
  if (!r || battleFlow.get().busy || resumed.has(r.id)) return;
  resumed.add(r.id);
  try {
    if (r.action.phase === "encrypting") {
      patch((x) => ({ ...x, action: fail(x.action, "The page was reloaded while encrypting; nothing was sent. Start the battle again.", "interrupted") }));
      return;
    }
    if (r.action.phase === "awaiting-signature" && !r.action.txHash) {
      note(true, "Looking on-chain for a battle sent while the page was reloading…");
      let found = (await findBattlesOf(r.creatureId, r.fromBlock)).at(-1);
      // a guest's battle broadcast just before the reload waits in the mempool: not "interrupted" while it is there
      // (a "Try again" would send a second battle); look again until it is mined (bounded)
      for (let k = 0; !found && k < MEMPOOL_TRIES; k++) {
        if (!(await guestTxPending(r.player))) break;
        await sleep(MEMPOOL_POLL_MS);
        found = (await findBattlesOf(r.creatureId, r.fromBlock)).at(-1);
      }
      if (found) patch((x) => ({ ...x, action: advance(x.action, "sent", { txHash: found.txHash }) }));
      else {
        patch((x) => ({
          ...x,
          action: fail(x.action, walletWords(playingAsGuest()).reloadedBeforeSent, "interrupted"),
        }));
        return;
      }
    }
    if (current()!.action.phase === "sent") await confirmBattle();
  } catch (err) {
    failWith(err);
  } finally {
    note(false);
  }
}
