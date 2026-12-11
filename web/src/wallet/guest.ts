// Guest play in the app: whether the gas endpoint is open, the start flow's phase (for the drawn waiting line), and
// the watch that asks for gas again when a returning guest's balance is empty (only if the endpoint allows it).
import { useEffect } from "react";
import { noteAccountFunded, withRead } from "../chain/rpc";
import { createStore, useStore } from "../lib/store";
import { sleep } from "../lib/time";
import { askDrip, gateRetryDelay, readGate, runGuestStart, topUpIfLow, type Gate, type GuestPhase } from "./guestFlow";
import { guestAccount, hasGuestKey, setGuestBeforeSend } from "./guestWallet";
import { connectGuest, disconnect, isGuest, refreshBalance, walletStore } from "./wallet";

export type GuestState = { gate?: Gate; phase: GuestPhase };
export const guestStore = createStore<GuestState>({ phase: "idle" });

let gateP: Promise<Gate> | null = null;
let gateTries = 0;
let gateTimer: ReturnType<typeof setTimeout> | undefined;
/** Reads the endpoint's open/closed answer (once per page load unless `fresh`; an "unavailable" answer is read again). */
export function checkGuestGate(fresh = false): Promise<Gate> {
  if (!gateP || fresh) {
    gateP = readGate().then((gate) => {
      guestStore.set((s) => ({ ...s, gate }));
      // network trouble: read again a few times with growing gaps; any real answer ends the retries
      clearTimeout(gateTimer);
      const delay = gateRetryDelay(gate, gateTries);
      if (gate.open || gate.reason !== "unavailable") gateTries = 0;
      else if (delay !== null) {
        gateTries++;
        gateTimer = setTimeout(() => void checkGuestGate(true), delay);
      }
      return gate;
    });
  }
  return gateP;
}

let onVisible = false;
/** The endpoint's answer (undefined until known); asks for it on first use, and again when the tab comes back after "unavailable". */
export function useGuestGate(): Gate | undefined {
  const s = useStore(guestStore);
  useEffect(() => {
    if (!gateP) void checkGuestGate();
    if (onVisible || typeof document === "undefined") return;
    onVisible = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && guestStore.get().gate?.reason === "unavailable") void checkGuestGate(true);
    });
  }, []);
  return s.gate;
}

/** Whether to offer guest play: the endpoint is open, or this browser already holds a guest (a returning guest with
 * gas goes on without asking the endpoint; one without gas reads the closed sentence). */
export const guestEntryOpen = (gate: Gate | undefined) => !!gate?.open || hasGuestKey();

export function useIsGuest(): boolean {
  return isGuest(useStore(walletStore));
}

/** 0.00005 ETH: a guest holding this much goes straight on. */
export const GUEST_MIN_BALANCE = 50_000_000_000_000n;

export const guestBusy =(p: GuestPhase) => p === "checking" || p === "funding";

let running: Promise<"ready" | "closed"> | null = null;
/**
 * Plays as a guest: a returning guest with gas goes straight on; otherwise (endpoint open) the key is made and
 * connected, test gas is asked for and the balance watched until it arrives. A fresh guest that got no gas is
 * disconnected again (its key stays), so the screen is back on the "Connect wallet" path.
 */
export function startGuest(): Promise<"ready" | "closed"> {
  if (running) return running;
  const existing = guestAccount();
  let lastSeen: bigint | null = null;
  running = runGuestStart({
    existing,
    gate: () => checkGuestGate(true),
    connect: connectGuest,
    balance: async (a) => {
      const b = await withRead((p) => p.getBalance(a));
      // the drip arrived (0 -> positive): nodes that have not seen it yet are retried for a while (chain/catchUp.ts)
      if (lastSeen === 0n && b > 0n) noteAccountFunded();
      lastSeen = b;
      return b;
    },
    drip: (a) => askDrip(a),
    sleep,
    now: () => Date.now(),
    onPhase: (phase) => guestStore.set((s) => ({ ...s, phase })),
    fundTimeoutMs: 120_000,
    pollMs: 3_000,
    // below the contract's smallest drip (0.0003 ETH), so a guest that got one never reads as "not enough"
    minBalance: GUEST_MIN_BALANCE,
  })
    .then(async (r) => {
      if (r === "ready") void refreshBalance();
      else if (!existing && isGuest()) await disconnect();
      return r;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** After a "closed" answer: back to idle (the sentence is dismissed). */
export function dismissGuestClosed() {
  guestStore.set((s) => (s.phase === "closed" ? { ...s, phase: "idle" } : s));
}

let lastTopUpAt: number | null = null;
/**
 * Before each guest transaction (called by the guest provider): a guest that is LOW by the contract's rule, or that
 * cannot pay this transaction, asks for a top-up once (at most one request per few minutes) and waits for it. If none
 * comes and the transaction cannot be paid, the closed sentence shows (the transaction then fails as it would).
 */
async function topUpBeforeSend({ address, need, baseFee }: { address: string; need: bigint; baseFee: bigint | null }): Promise<void> {
  if (baseFee === null || !isGuest()) return;
  const r = await topUpIfLow(need, baseFee, {
    balance: () => withRead((p) => p.getBalance(address)),
    gate: () => checkGuestGate(true),
    drip: () => askDrip(address),
    sleep,
    now: () => Date.now(),
    lastAskAt: lastTopUpAt,
    onAsk: (at) => void (lastTopUpAt = at),
    onPhase: (phase) => guestStore.set((s) => ({ ...s, phase })),
    onFunded: () => {
      noteAccountFunded();
      void refreshBalance();
    },
    pollMs: 3_000,
    timeoutMs: 90_000,
  });
  if (r === "short") guestStore.set((s) => ({ ...s, phase: "closed" }));
}

let watching = false;
/** A connected guest whose balance reads 0 asks for gas again once per page load (if the endpoint allows it). */
export function installGuest() {
  if (watching) return;
  watching = true;
  setGuestBeforeSend(topUpBeforeSend);
  let asked = false;
  walletStore.subscribe(() => {
    const w = walletStore.get();
    if (asked || !isGuest(w) || w.balance !== 0n || guestStore.get().phase !== "idle") return;
    asked = true;
    void startGuest();
  });
}
