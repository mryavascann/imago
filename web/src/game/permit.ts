// The signature that lets this browser read the player's own battle signs (a gasless permit, kept 30 days), as one
// step of its own in front of the decryption. Facts it is built on (measured with a mock wallet, 12 Dec 2026):
// - a wallet that never shows or answers the request used to hold the battle for 120 s behind a generic line;
// - a wallet that refuses outright (an error other than "the user declined") was asked again every second for 90 s.
// So: the state says when the wallet has really been asked, every caller shares the one request, nothing but the
// player ("Ask again") opens another window, and a refusal is kept until then (or until the next battle).
import { checkPermit, grantPermit, onSignatureAsked } from "../fhe/api";
import { toFheError, walletBusy, type FheError } from "../fhe/errors";
import { createStore } from "../lib/store";
import { sleep } from "../lib/time";
import type { ConnectedWallet } from "../wallet/wallet";
import { GAME } from "./deployment";

export type PermitState = {
  /** `checking`: looking for a permit or preparing the request; `asking`: the wallet has been asked; `failed`: see error. */
  phase: "idle" | "checking" | "asking" | "done" | "failed";
  /** When the wallet was first and last asked in this step (epoch ms), and when the step ended. */
  askedAt?: number;
  lastAskedAt?: number;
  doneAt?: number;
  error?: FheError;
};
export const permitStore = createStore<PermitState>({ phase: "idle" });

type Run = { account: string; ethereum: object; open: number; over: boolean; promise: Promise<boolean>; end: (r: { stored: boolean } | { error: FheError }) => void };
let run: Run | null = null;

const same = (r: Run | null, w: ConnectedWallet): r is Run => !!r && r.ethereum === w.ethereum && r.account === w.account.toLowerCase();

/** Failures that did not involve the player are tried again this often. */
const QUIET_RETRIES = 8;
const QUIET_RETRY_MS = 2_000;

function begin(w: ConnectedWallet): Run {
  let resolve!: (stored: boolean) => void;
  let reject!: (e: FheError) => void;
  const promise = new Promise<boolean>((a, b) => ((resolve = a), (reject = b)));
  promise.catch(() => {}); // a request made early has no caller waiting for it yet
  const r: Run = {
    account: w.account.toLowerCase(),
    ethereum: w.ethereum,
    open: 0,
    over: false,
    promise,
    end(result) {
      if (r.over) return;
      r.over = true;
      if (run === r) permitStore.set("error" in result ? { phase: "failed", error: result.error, doneAt: Date.now() } : { phase: "done", doneAt: Date.now() });
      if ("error" in result) reject(result.error);
      else resolve(result.stored);
    },
  };
  return r;
}

/** One request to the wallet. Only the last one still open may end the step with a failure. */
async function ask(r: Run, w: ConnectedWallet) {
  r.open++;
  for (let k = 0; ; k++) {
    let asked = false;
    const off = onSignatureAsked(w.ethereum, () => {
      asked = true;
      if (run === r && !r.over) permitStore.set((s) => ({ phase: "asking", askedAt: s.askedAt ?? Date.now(), lastAskedAt: Date.now() }));
    });
    try {
      await grantPermit(w.ethereum, [GAME], w.account);
      off();
      // a browser that cannot keep the permit (storage blocked) signs again with the decryption itself
      return r.end({ stored: await checkPermit(w.ethereum, [GAME], w.account).catch(() => false) });
    } catch (err) {
      off();
      if (r.over) return;
      const error = toFheError(err);
      // tried again quietly: the wallet was never asked (a node failed first), or it said another request is open
      const quiet = walletBusy(err) || (!asked && (error.kind === "transient" || error.kind === "unknown"));
      if (quiet && r.open === 1 && k < QUIET_RETRIES) {
        await sleep(QUIET_RETRY_MS);
        if (r.over) return;
        continue;
      }
      r.open--;
      if (r.open === 0) r.end({ error });
      return;
    }
  }
}

/**
 * Makes sure this browser holds the permit; asks the wallet if it does not. Resolves once it is there (`false`: signed,
 * but this browser could not keep it), rejects when the wallet or the player refused. Never opens a second window.
 */
export function ensurePermit(w: ConnectedWallet): Promise<boolean> {
  // a step under way, or one that failed and waits for the player; a finished one is checked again (it can expire)
  if (same(run, w) && (!run.over || permitStore.get().phase === "failed")) return run.promise;
  const r = begin(w);
  run = r;
  permitStore.set({ phase: "checking" });
  void (async () => {
    const has = await checkPermit(w.ethereum, [GAME], w.account).catch((err) => {
      const e = toFheError(err);
      if (e.kind === "wallet" || e.kind === "no-wallet") r.end({ error: e });
      return false;
    });
    if (r.over) return;
    if (has) r.end({ stored: true });
    else await ask(r, w);
  })();
  return r.promise;
}

/** The player's "Ask again" while a request is open but nothing shows: one more request; either answer counts. */
export function askPermitAgain(w: ConnectedWallet): void {
  if (same(run, w) && !run.over) void ask(run, w);
  else {
    resetPermit();
    void ensurePermit(w);
  }
}

/** Asks while the battle's transaction confirms, so the signature adds nothing to the wait after it. Never throws. */
export function askPermitEarly(w: ConnectedWallet): void {
  if (permitStore.get().phase === "failed") resetPermit();
  void ensurePermit(w);
}

/** Forgets how the last step ended: the next `ensurePermit` starts over. */
export function resetPermit(): void {
  if (run && !run.over) run.over = true;
  run = null;
  permitStore.set({ phase: "idle" });
}
