// The battle transaction, persisted step by step so a reload at any point resumes from chain state:
//   encrypting -> awaiting signature -> sent (hash) -> confirmed (battle id) -> decrypting -> done | failed
// One transaction carries the setup, the optional evolution and the previous battle's settlement proof.
// The Arena page drives "decrypting" (see arenaFlow.ts); this module owns everything up to the battle id.
import { encryptValues } from "../fhe/api";
import { classifyError } from "../fhe/errors";
import { withRead } from "../chain/rpc";
import { createStore } from "../lib/store";
import { playSound } from "../sound/engine";
import { advance, fail, isTerminal, pendingSlot, startAction, type ActionStatus } from "../tx/status";
import type { ConnectedWallet } from "../wallet/wallet";
import { setupCache } from "./cache";
import { findBattlesOf, noteCreatedId, noteOwnReceipt, parseBattleHandles, rememberBattleHandles } from "./chain";
import { GAME } from "./deployment";
import { explainError } from "./errors";
import { sealSetup } from "./model/setup";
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
function patch(fn: (r: PendingBattle) => PendingBattle) {
  const r = current();
  if (r) save(fn(r));
}
const note = (busy: boolean, text?: string) => battleFlow.set((s) => ({ ...s, busy, note: text }));

function failWith(err: unknown) {
  const kind = classifyError(err);
  const { message } = explainError(err);
  patch((r) => ({ ...r, action: fail(r.action, message, kind) }));
}

/**
 * Starts the battle transaction. Throws before anything is sent when the setup is invalid. Returns once the
 * wallet has returned a hash (the caller moves to the Arena) or the attempt failed (see the record).
 */
export async function startBattle(
  w: ConnectedWallet,
  input: { creatureId: number; stats: number[]; focus: number; evolve: EvolveRequest; settlement: Settlement | null },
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
    });
    const enc =
      reuse ??
      (await encryptValues({
        values: values.map((v) => ({ type: "euint8" as const, value: v })),
        contractAddress: GAME,
        userAddress: w.account,
        ethereum: w.ethereum,
      }));
    patch((r) => ({ ...r, sealed: { handles: [...enc.handles], inputProof: enc.inputProof }, action: advance(r.action, "awaiting-signature") }));
    note(true, "Checking the transaction, then opening your wallet…");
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
    note(true, "Confirm the battle in your wallet…");
    const hash = await sendPrepared(w, prepared);
    patch((r) => ({ ...r, action: advance(r.action, "sent", { txHash: hash }) }));
    playSound("tx-sent");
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
    const receipt = await confirm(r.action.txHash);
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
      const found = (await findBattlesOf(r.creatureId, r.fromBlock)).at(-1);
      if (found) patch((x) => ({ ...x, action: advance(x.action, "sent", { txHash: found.txHash }) }));
      else {
        patch((x) => ({
          ...x,
          action: fail(x.action, "The page was reloaded before the battle was sent. If you still confirm it in the wallet, it will appear on the Nest; otherwise start again.", "interrupted"),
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
