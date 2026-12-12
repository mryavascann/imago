// The ranked season's chain steps that are not plain view reads: the transaction targets with their errors in plain
// sentences, the ticket run (back to back for a guest, serial for a browser wallet), the KMS proof of a deposit's `paid` handle, the wallet's own encrypted balance, the wait for a lagging
// node after our own transaction (`untilVisible`), the player's own seasons (for the lock and the warning), counting
// the player's own ticket (settling an unsettled counted battle first), and closing a season in pages.
import type { TransactionReceipt } from "ethers";
import { decryptPrivate, pickClear, withDecryptRetry } from "../../fhe/api";
import { sleep } from "../../lib/time";
import type { ConnectedWallet } from "../../wallet/wallet";
import { isZeroHandle, readPendingBattle } from "../chain";
import { getSettlement, publicProof } from "../decrypt";
import { prepareGameTx, type PreparedTx, type TxTarget } from "../tx";
import {
  faucetInterface,
  readBalanceHandle,
  readDepositHandle,
  LOOK_BACK_SEASONS,
  mapLimited,
  readNextToFinalize,
  readPendingDeposits,
  readPhase,
  readSeasonInfo,
  readStanding,
  readTicketOf,
  readTicketsForFinalize,
  readUncounted,
  readVaultParams,
  syncChainClock,
  tokenCallInterface,
  tokenInterface,
  vaultInterface,
} from "./chain";
import {
  COUNT_PAGE,
  PAY_PAGE,
  finalizeOrder,
  ownLookBack,
  enterableOpen,
  seasonAt,
  seasonWindow,
  shownSeason,
  type Hex,
  type SeasonConfig,
  type StepState,
  type TicketStepId,
  type TicketView,
} from "./model";

const VAULT_ERRORS: Record<string, string> = {
  NoOpenSeason: "No season is open right now.",
  NotOperator: "The season does not have the right to take the ticket price from your balance yet.",
  NotTreasury: "Only the treasury can add to the pool.",
  AlreadyHasTicket: "This wallet already has a ticket for this season.",
  SeasonFull: "This season has no ticket left.",
  UnknownDeposit: "This payment was already resolved.",
  NoTicket: "This wallet has no ticket in this season.",
  SeasonNotEnded: "This season has not ended yet.",
  SeasonFinalized: "This season is already closed.",
  NotFinalized: "This season is not closed yet.",
  PreviousSeasonOpen: "An earlier season with tickets must be closed first.",
  PendingTickets: "A ticket of this season still waits for its proof.",
  UncountedTickets: "Some tickets of this season are not counted yet.",
  NotCountable: "This ticket is already counted.",
  Unsettled: "The last battle of a counted career is not settled yet.",
  WrongTicketCount: "The standings changed while closing. Try again.",
  NotRanked: "The standings changed while closing. Try again.",
  WrongOrder: "The standings changed while closing. Try again.",
  AllPaid: "Every prize of this season is already paid.",
  LowGas: "The transaction needs more gas to read the standings.",
};

export const vaultTarget = (cfg: SeasonConfig): TxTarget => ({ to: cfg.vault, iface: vaultInterface, explain: (n) => VAULT_ERRORS[n] });
export const faucetTarget = (cfg: SeasonConfig): TxTarget => ({
  to: cfg.faucet,
  iface: faucetInterface,
  explain: (n) => (n === "AlreadyClaimed" ? "This wallet already got its test cUSDT." : undefined),
});
export const tokenTarget = (cfg: SeasonConfig): TxTarget => ({ to: cfg.token, iface: tokenInterface });
/**
 * The one-transaction ticket of a "call" vault goes to the token; the vault's hook errors (a second ticket, a full or
 * closed season) bubble up through it, so they are read with the vault's sentences.
 */
export const callTarget = (cfg: SeasonConfig): TxTarget => ({ to: cfg.token, iface: tokenCallInterface, explain: (n) => VAULT_ERRORS[n] });

/** useTx().run: the receipt, or null when it failed (the runner shows the error). */
export type TxRun = (w: ConnectedWallet, fn: string, args: unknown[], target?: TxTarget) => Promise<TransactionReceipt | null>;
export type OnLine = (text: string | null, since?: number) => void;

/** The deposit a `buyTicket` receipt recorded. */
export function depositFromReceipt(cfg: SeasonConfig, receipt: TransactionReceipt): { depositId: number; paid: Hex } | null {
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== cfg.vault.toLowerCase()) continue;
    try {
      const p = vaultInterface.parseLog({ topics: [...l.topics], data: l.data });
      if (p?.name === "Deposited") return { depositId: Number(p.args.depositId), paid: String(p.args.paid) as Hex };
    } catch {
      /* another event */
    }
  }
  return null;
}

/** The KMS public decryption of a deposit's `paid` handle, with its proof for `confirm`. */
export async function paidProof(handle: Hex, signal?: AbortSignal): Promise<{ value: boolean; cleartexts: Hex; proof: Hex }> {
  const res = await publicProof([handle], { signal });
  const v = pickClear(res.clearValues, handle);
  if (v === undefined) throw new Error("The relayer returned no value for the payment proof.");
  return { value: v === true || v === "true" || v === 1n || v === "1", cleartexts: res.abiEncodedClearValues, proof: res.decryptionProof };
}

/** The wallet's own test cUSDT balance (6 decimals), user-decrypted with its permit for the token contract. */
export async function ownBalance(cfg: SeasonConfig, w: ConnectedWallet): Promise<bigint> {
  const h = await readBalanceHandle(cfg, w.account);
  if (isZeroHandle(h)) return 0n;
  const res = await withDecryptRetry(() => decryptPrivate(w.ethereum, [{ handle: h, contractAddress: cfg.token }]));
  const v = pickClear(res.value, h);
  if (v === undefined) throw new Error("The relayer returned no value for your balance.");
  return BigInt(v as bigint);
}

/**
 * Right after our own transaction a load-balanced RPC node may not have its block yet: an estimate there fails with
 * the error the new state removes (`NotOperator` before the operator block, `UnknownDeposit` before the buy block,
 * `Unsettled` before a settle block, …). Waits (up to ~20 s) until the estimate of `fn` no longer fails with one of
 * `codes`; any other answer goes on to the send.
 */
export async function untilVisible(w: ConnectedWallet, target: TxTarget, fn: string, args: unknown[], codes: string | string[]) {
  const list = Array.isArray(codes) ? codes : [codes];
  for (let k = 0; k < 12; k++) {
    try {
      await prepareGameTx(w, fn, args, target);
      return;
    } catch (e) {
      if (!list.includes((e as { code?: string }).code ?? "")) return;
      await sleep(1_700);
    }
  }
}

/** The error code a dry run of `fn` would give now (null: it would go through). */
async function wouldFail(w: ConnectedWallet, target: TxTarget | undefined, fn: string, args: unknown[]): Promise<string | null> {
  try {
    await prepareGameTx(w, fn, args, target);
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? null;
  }
}

/**
 * Like prepareGameTx, but while the estimate fails with one of `codes` (the error our own last block removes, on a
 * node that does not have that block yet) it waits and estimates again, up to ~20 s. One estimate when nothing lags.
 */
export async function prepareWhenVisible(w: ConnectedWallet, target: TxTarget, fn: string, args: unknown[], codes: readonly string[]): Promise<PreparedTx> {
  for (let k = 0; ; k++) {
    try {
      return await prepareGameTx(w, fn, args, target);
    } catch (e) {
      if (k >= 11 || !codes.includes((e as { code?: string }).code ?? "")) throw e;
      await sleep(1_700);
    }
  }
}

// ---- buying a ticket --------------------------------------------------------------------------------------------------

/**
 * The gas of a `buyTicket` sent before the operator block of the same run is mined (its estimate would revert
 * NotOperator then). Measured gasUsed on Sepolia: 2.10–2.20M; sendPrepared adds its 30 % on top.
 */
export const BUY_GAS_FIXED = 2_500_000n;

/**
 * The same for the one-transaction ticket of a "call" vault (`confidentialTransferAndCall`) sent behind an unmined
 * faucet drip. Measured gasUsed on Sepolia: 3.13–3.23M in the scripted trial (docs/measurements/season3-trial-sepolia.md),
 * 3.32M from the web app; with sendPrepared's 30 % the wallet sends a limit of 4.68M (about 40 % above the largest).
 */
export const CALL_BUY_GAS_FIXED = 3_600_000n;

/** A transaction of the ticket run (`confirm` belongs to the `proof` step). */
export type TicketTx = "faucet" | "operator" | "buy" | "confirm";
export type Deposit = { depositId: number; paid: Hex };

export type TicketRunDeps = {
  /** Send every planned transaction one right after the other (a guest wallet: no window, local nonces). */
  backToBack: boolean;
  /** The call without an estimate (for the fixed-gas buy). */
  encode: (tx: TicketTx, args: unknown[]) => { to: string; data: string };
  /** Encoded and estimated; throws the contract's error. `args` only for `confirm` (the others have fixed ones). */
  prepare: (tx: TicketTx, args: unknown[]) => Promise<PreparedTx>;
  /** Sends; returns the hash. */
  send: (p: PreparedTx) => Promise<string>;
  /** The receipt (a reverted one throws). */
  receipt: (hash: string) => Promise<TransactionReceipt>;
  /** The deposit a buy receipt recorded. */
  deposit: (r: TransactionReceipt) => Deposit | null;
  /** The KMS proof of the deposit's `paid` handle. */
  proof: (paid: Hex) => Promise<{ value: boolean; cleartexts: Hex; proof: Hex }>;
  /**
   * A browser wallet: the site's gas function sends `confirm` (relay.ts), so the wallet opens no window for it. The
   * hash of its transaction, or null: the wallet sends `confirm` as before. A guest has none (it sends its own).
   */
  relayConfirm?: (deposit: Deposit, p: { cleartexts: Hex; proof: Hex }) => Promise<string | null>;
  /**
   * A "call" vault: encrypts the ticket price in the browser and returns the buy's arguments (for the token's
   * transfer-and-call). Run once, before anything of the run is sent; the buy step shows "encrypting" meanwhile.
   * Without it the buy is the operator route's `buyTicket()`.
   */
  encryptBuy?: () => Promise<unknown[]>;
  /** A step changed state (with its transaction hash once known). */
  on: (id: TicketStepId, state: StepState, hash?: string) => void;
};

/**
 * Runs a ticket plan (model.ticketPlan). Back to back (a guest): the faucet, operator and buy transactions are sent
 * one right after the other, a buy behind an unmined step of this run with BUY_GAS_FIXED instead of an estimate; then
 * the receipts are awaited in order. Serial (a browser wallet, whose own simulation would warn about a buy sent
 * before its operator block): each transaction waits for the previous receipt. Then the proof and `confirm`. A failed
 * estimate, send, receipt or proof marks its step failed and sends nothing further (a transaction already sent keeps
 * its own outcome); the error is thrown. `pending`: the deposit of a pending ticket when the plan starts at the proof.
 * With `relayConfirm` the site sends `confirm`; only when it cannot does the wallet. With `encryptBuy` (a "call"
 * vault) the price is encrypted first, then the run goes on as above with the buy's arguments from it; a buy behind
 * an unmined faucet drip then gets CALL_BUY_GAS_FIXED.
 */
export async function runTicket(plan: readonly TicketStepId[], d: TicketRunDeps, pending?: Deposit): Promise<{ paid: boolean }> {
  let deposit = pending ?? null;
  const txSteps = plan.filter((s): s is Exclude<TicketStepId, "proof"> => s !== "proof");
  const inFlight: { id: TicketStepId; hash: string }[] = [];
  let current: TicketStepId | null = null;
  let buyArgs: unknown[] = [];
  const buyGas = d.encryptBuy ? CALL_BUY_GAS_FIXED : BUY_GAS_FIXED;
  const args = (id: TicketTx) => (id === "buy" ? buyArgs : []);
  // a transaction already sent whose receipt this run will not wait for any more still shows its outcome
  const settleLater = (rest: { id: TicketStepId; hash: string }[]) => {
    for (const x of rest)
      d.receipt(x.hash).then(
        () => d.on(x.id, "done", x.hash),
        () => d.on(x.id, "failed", x.hash),
      );
  };
  const took = (id: TicketStepId, r: TransactionReceipt, hash: string) => {
    if (id === "buy") {
      deposit = d.deposit(r);
      if (!deposit) throw new Error("The ticket's receipt has no deposit.");
    }
    d.on(id, "done", hash);
  };
  try {
    // the encryption comes before every send (a guest's faucet and buy then still go out back to back)
    if (d.encryptBuy && txSteps.includes("buy")) {
      current = "buy";
      d.on("buy", "encrypting");
      buyArgs = await d.encryptBuy();
      d.on("buy", "todo");
      current = null;
    }
    if (d.backToBack) {
      for (const id of txSteps) {
        current = id;
        d.on(id, "active");
        const p = id === "buy" && inFlight.length > 0 ? { ...d.encode("buy", buyArgs), gas: buyGas } : await d.prepare(id, args(id));
        const hash = await d.send(p);
        inFlight.push({ id, hash });
        d.on(id, "active", hash);
      }
      while (inFlight.length > 0) {
        const x = inFlight[0]!;
        current = x.id;
        const r = await d.receipt(x.hash);
        inFlight.shift();
        took(x.id, r, x.hash);
      }
    } else {
      for (const id of txSteps) {
        current = id;
        d.on(id, "active");
        const hash = await d.send(await d.prepare(id, args(id)));
        d.on(id, "active", hash);
        took(id, await d.receipt(hash), hash);
      }
    }
    if (!plan.includes("proof")) return { paid: false };
    current = "proof";
    d.on("proof", "active");
    if (!deposit) throw new Error("The ticket has no payment to prove.");
    const p = await d.proof(deposit.paid);
    const relayed = d.relayConfirm ? await d.relayConfirm(deposit, p).catch(() => null) : null;
    const hash = relayed ?? (await d.send(await d.prepare("confirm", [deposit.depositId, p.cleartexts, p.proof])));
    d.on("proof", "active", hash);
    await d.receipt(hash);
    d.on("proof", "done", hash);
    return { paid: p.value };
  } catch (e) {
    if (current) {
      const failed = inFlight.find((x) => x.id === current);
      d.on(current, "failed", failed?.hash);
      settleLater(inFlight.filter((x) => x.id !== current));
    }
    throw e;
  }
}

// ---- the player's own seasons ----------------------------------------------------------------------------------------

/** `season`: the vault's own index (for contract calls); `shown`: the number players see (shownSeason). */
export type OwnSeason = { season: number; shown: number; end: number; ticket: TicketView; creatures: number[] };

/**
 * The wallet's ticket in the open season (with the careers it counts) and its tickets in ended seasons that are
 * confirmed but not counted yet (these lock their careers' Battle action until counted). Clock: the chain's.
 */
/** Ended seasons where this wallet has no ticket, or a counted one: nothing left to do there (per vault and wallet). */
const settledOwn = new Set<string>();

export async function readOwnSeasons(cfg: SeasonConfig, wallet: Hex): Promise<{ open: OwnSeason | null; toCount: OwnSeason[] }> {
  const [params, now] = await Promise.all([readVaultParams(cfg), syncChainClock()]);
  const at = seasonAt(now, params);
  if (!at.open) return { open: null, toCount: [] };
  const withCreatures = async (season: number, t: TicketView): Promise<OwnSeason> => ({
    season,
    shown: shownSeason(season, cfg.numberOffset),
    end: seasonWindow(season, params).end,
    ticket: t,
    creatures: (await readStanding(cfg, season, wallet)).creatures,
  });
  // past the config's entry limit the open season is not one players can enter: no line talks about it
  const openTicket = enterableOpen({ season: at.season }, cfg) ? await readTicketOf(cfg, at.season, wallet) : null;
  const open = openTicket && openTicket.state !== 0 ? await withCreatures(at.season, openTicket) : null;
  // ended seasons not closed yet, within the look-back (seasons are skipped when empty, so nextToFinalize may lag far)
  const seasons = ownLookBack(at.season, await readNextToFinalize(cfg), LOOK_BACK_SEASONS).filter((s) => !settledOwn.has(`${cfg.vault}:${wallet}:${s}`.toLowerCase()));
  const tickets = await mapLimited(seasons, 4, async (s) => ({ s, t: await readTicketOf(cfg, s, wallet) }));
  const toCount: OwnSeason[] = [];
  for (const { s, t } of tickets) {
    // an ended season without a ticket stays so, and a counted ticket stays counted: never read again
    if (t.state === 0 || (t.state === 2 && t.counted)) settledOwn.add(`${cfg.vault}:${wallet}:${s}`.toLowerCase());
    else if (t.state === 2) toCount.push(await withCreatures(s, t));
  }
  return { open, toCount };
}

// ---- counting ---------------------------------------------------------------------------------------------------------

/**
 * Settles the unsettled last battle of every counted career of `wallet`'s ticket (the game lets anyone settle a
 * battle with its public proof). Returns false if a settle transaction failed (the runner shows why).
 */
async function settleCounted(cfg: SeasonConfig, w: ConnectedWallet, season: number, wallet: Hex, run: TxRun, onLine: OnLine): Promise<boolean> {
  for (let k = 0; k < 12; k++) {
    const { unsettled } = await readStanding(cfg, season, wallet);
    if (unsettled === 0) return true;
    const battle = await readPendingBattle(unsettled);
    if (battle === 0) {
      // settled in a block this node does not have yet
      await sleep(1_500);
      continue;
    }
    onLine(`Reading the result of the last battle of creature #${unsettled}…`, Date.now());
    const s = await getSettlement(battle);
    onLine(`Writing the result of the last battle of creature #${unsettled}…`);
    // settled by someone else meanwhile: read the standing again
    if ((await wouldFail(w, undefined, "settle", [battle, s.cleartexts, s.proof])) === "AlreadySettled") continue;
    if (!(await run(w, "settle", [battle, s.cleartexts, s.proof]))) return false;
  }
  return true;
}

/** Counts the connected wallet's own ticket of an ended season (settling first if needed). True when it is counted. */
export async function countOwnTicket(cfg: SeasonConfig, w: ConnectedWallet, season: number, run: TxRun, onLine: OnLine): Promise<boolean> {
  try {
    if (!(await settleCounted(cfg, w, season, w.account, run, onLine))) return false;
    onLine(`Counting your ticket of season ${shownSeason(season, cfg.numberOffset)}…`);
    const args = [season, [w.account]];
    await untilVisible(w, vaultTarget(cfg), "count", args, ["Unsettled", "SeasonNotEnded"]);
    return !!(await run(w, "count", args, vaultTarget(cfg)));
  } finally {
    onLine(null);
  }
}

// ---- closing a season -------------------------------------------------------------------------------------------------

export type CloseProgress = { step: "confirm" | "count" | "finalize" | "pay"; done: number; total: number };

/**
 * Closes `season` as far as it can, in order: resolve pending deposits (public decryption with proof), count the
 * uncounted tickets in pages (settling an unsettled counted battle first), finalize with the order of the stored keys,
 * pay in pages. Every step starts from what the chain shows, so running it again continues where it stopped.
 * Returns true when the season is fully closed and paid.
 */
export async function closeSeason(
  cfg: SeasonConfig,
  w: ConnectedWallet,
  season: number,
  run: TxRun,
  onLine: OnLine,
  onProgress: (p: CloseProgress | null) => void,
): Promise<boolean> {
  const target = vaultTarget(cfg);
  try {
    let info = await readSeasonInfo(cfg, season);
    if (!info.finalized) {
      // 1. pending deposits
      const pending = await readPendingDeposits(cfg, season);
      for (let i = 0; i < pending.length; i++) {
        const id = pending[i]!;
        onProgress({ step: "confirm", done: i, total: pending.length });
        onLine(`Proving a payment of season ${shownSeason(season, cfg.numberOffset)}…`, Date.now());
        const handle = await readDepositHandle(cfg, id).catch(() => null);
        if (!handle) continue; // resolved by someone else meanwhile
        const p = await paidProof(handle);
        const args = [id, p.cleartexts, p.proof];
        if ((await wouldFail(w, target, "confirm", args)) === "UnknownDeposit") continue; // resolved by someone else
        onLine(`Recording that payment (${p.value ? "it arrived" : "it did not arrive"})…`);
        if (!(await run(w, "confirm", args, target))) return false;
      }
      // 2. count, a page at a time
      for (let guard = 0; guard < 500; guard++) {
        const left = await readUncounted(cfg, season);
        if (left.length === 0) break;
        info = await readSeasonInfo(cfg, season);
        onProgress({ step: "count", done: info.countedTickets, total: info.confirmed });
        const page = left.slice(0, COUNT_PAGE);
        for (const wallet of page) if (!(await settleCounted(cfg, w, season, wallet, run, onLine))) return false;
        onLine(`Counting ${page.length} ticket${page.length === 1 ? "" : "s"} of season ${shownSeason(season, cfg.numberOffset)}…`);
        const args = [season, page];
        await untilVisible(w, target, "count", args, "Unsettled");
        if (!(await run(w, "count", args, target))) return false;
      }
      // 3. finalize
      onProgress({ step: "finalize", done: 0, total: 1 });
      onLine(`Fixing the ranking of season ${shownSeason(season, cfg.numberOffset)}…`);
      const order = finalizeOrder(await readTicketsForFinalize(cfg, season));
      const args = [season, order];
      await untilVisible(w, target, "finalize", args, ["UncountedTickets", "PendingTickets", "WrongTicketCount", "NotRanked"]);
      if (!(await run(w, "finalize", args, target))) return false;
    }
    // 4. pay, a page at a time
    for (let guard = 0; guard < 500; guard++) {
      const ph = await readPhase(cfg, season);
      if (ph.done >= ph.total) break;
      onProgress({ step: "pay", done: ph.done, total: ph.total });
      onLine(`Paying prizes of season ${shownSeason(season, cfg.numberOffset)}…`);
      await untilVisible(w, target, "pay", [season, PAY_PAGE], "NotFinalized");
      if (!(await run(w, "pay", [season, PAY_PAGE], target))) return false;
    }
    return true;
  } finally {
    onLine(null);
    onProgress(null);
  }
}
