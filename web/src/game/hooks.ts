// Small React helpers for the game screens: async loads with reload, and a transaction runner with status.
import { useCallback, useEffect, useRef, useState } from "react";
import type { TransactionReceipt } from "ethers";
import { advance, fail, startAction, type ActionStatus } from "../tx/status";
import type { ConnectedWallet } from "../wallet/wallet";
import { noteOwnReceipt } from "./chain";
import { explainError, type Explained } from "./errors";
import { confirm, prepareGameTx, sendOrRelay, type Relay, type TxTarget } from "./tx";
import { playSound } from "../sound/engine";

export type Async<T> = { data: T | undefined; error: unknown; loading: boolean; reload: () => void };

/** Runs `fn` when `deps` change (and on reload()); keeps the last data while reloading. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): Async<T> {
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({ data: undefined, error: undefined, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fn().then(
      (data) => live && setState({ data, error: undefined, loading: false }),
      (error) => live && setState((s) => ({ data: s.data, error, loading: false })),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** Calls `fn` every `ms` while `active`. */
export function useInterval(fn: () => void, ms: number, active = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms, active]);
}

/** Seconds since `since` (epoch ms), ticking once per second. */
export function useElapsed(since: number | undefined): number {
  const [now, setNow] = useState(Date.now());
  useInterval(() => setNow(Date.now()), 1000, since !== undefined);
  return since === undefined ? 0 : Math.max(0, Math.round((now - since) / 1000));
}

export type TxRunner = {
  status: ActionStatus | undefined;
  error: Explained | null;
  busy: boolean;
  /**
   * `target`: another contract than the game (the season vault, its faucet, the test token). `relay`: how the site's
   * gas function is asked for this call, where the arguments alone do not say it (`publish`).
   */
  run: (w: ConnectedWallet, fn: string, args: unknown[], target?: TxTarget, relay?: Relay) => Promise<TransactionReceipt | null>;
  reset: () => void;
};

/** One plain (unencrypted) game transaction: awaiting signature -> sent -> confirmed -> done. */
export function useTx(): TxRunner {
  const [status, setStatus] = useState<ActionStatus | undefined>();
  const [error, setError] = useState<Explained | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (w: ConnectedWallet, fn: string, args: unknown[], target?: TxTarget, relay?: Relay) => {
    let s = startAction("awaiting-signature");
    setStatus(s);
    setError(null);
    setBusy(true);
    try {
      const prepared = await prepareGameTx(w, fn, args, target);
      // a browser wallet's settle, publish and revealDice are sent by the site's gas functions (no wallet window); see sendOrRelay
      const { hash } = await sendOrRelay(w, fn, args, prepared, target, { relay });
      s = advance(s, "sent", { txHash: hash });
      setStatus(s);
      playSound("tx-sent");
      const receipt = await confirm(hash);
      // reads that follow (the new creature, the settled battle, the published card) see this block at least
      noteOwnReceipt(receipt.blockNumber);
      s = advance(s, "confirmed", { blockNumber: receipt.blockNumber });
      s = advance(s, "done");
      setStatus(s);
      playSound("tx-confirmed");
      return receipt;
    } catch (err) {
      const ex = explainError(err);
      setError(ex);
      setStatus(fail(s, ex.message));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  const reset = useCallback(() => {
    setStatus(undefined);
    setError(null);
  }, []);
  return { status, error, busy, run, reset };
}
