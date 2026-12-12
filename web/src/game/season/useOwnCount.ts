// The player's own ranked tickets seen from any screen: the open season's ticket (for the last-ten-minutes warning on
// the careers it counts) and the confirmed tickets of ENDED seasons that are not counted yet. Those are counted by the
// app itself: silently for a guest wallet (it signs without a window, through the guest send path with its gas
// top-up), on one button for a browser wallet (never opening the wallet unasked).
import { useCallback, useEffect, useRef, useState } from "react";
import { useAsync, useInterval, useTx, type TxRunner } from "../hooks";
import { useIsGuest } from "../../wallet/guest";
import type { ConnectedWallet } from "../../wallet/wallet";
import { chainNow } from "./chain";
import { countOwnTicket, readOwnSeasons, type OwnSeason } from "./flows";
import { shownSeason, type SeasonConfig } from "./model";

/** Counts already started in this page (per wallet and season): a second screen joins the same one. */
const running = new Map<string, Promise<boolean>>();
/** Seasons a guest's automatic count already tried in this page (a failure then waits for the button). */
const autoTried = new Set<string>();

export type OwnCount = {
  open: OwnSeason | null;
  toCount: OwnSeason[];
  loaded: boolean;
  /** The chain's clock, ticking. */
  now: number;
  /** Counts the ticket of `season` (settling first if needed). */
  count: (season: number) => Promise<void>;
  busy: boolean;
  line: { text: string; since?: number } | null;
  tx: TxRunner;
  error: unknown;
  guest: boolean;
  reload: () => void;
};

export function useOwnCount(cfg: SeasonConfig | null, wallet: ConnectedWallet | null, ready: boolean): OwnCount {
  const guest = useIsGuest();
  const account = wallet?.account ?? null;
  const own = useAsync(async () => (cfg && account ? readOwnSeasons(cfg, account) : { open: null, toCount: [] }), [cfg?.vault, account]);
  const [now, setNow] = useState(chainNow());
  useInterval(() => setNow(chainNow()), 1000, !!cfg && !!account);
  useInterval(own.reload, 30_000, !!cfg && !!account);
  // the open season ends: read again (its ticket now waits to be counted)
  const openEnd = own.data?.open?.end ?? 0;
  const ended = openEnd > 0 && now >= openEnd;
  useEffect(() => {
    if (ended) own.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<{ text: string; since?: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );

  const count = useCallback(
    async (season: number) => {
      if (!cfg || !wallet) return;
      const key = `${cfg.vault}:${wallet.account}:${season}`.toLowerCase();
      setBusy(true);
      setError(null);
      try {
        let p = running.get(key);
        if (!p) {
          p = countOwnTicket(cfg, wallet, season, tx.run, (text, since) => live.current && setLine(text ? { text, since } : null));
          running.set(key, p);
          void p.finally(() => running.delete(key));
        } else setLine({ text: `Counting your ticket of season ${shownSeason(season, cfg.numberOffset)}…`, since: Date.now() });
        await p;
      } catch (e) {
        if (live.current) setError(e);
      } finally {
        if (live.current) {
          setBusy(false);
          setLine(null);
          own.reload();
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg?.vault, wallet?.account, tx.run],
  );

  // a guest's wallet signs without a window: count its ended tickets by itself, once per page
  const first = own.data?.toCount[0];
  useEffect(() => {
    if (!guest || !ready || !cfg || !wallet || !first || busy) return;
    const key = `${cfg.vault}:${wallet.account}:${first.season}`.toLowerCase();
    if (autoTried.has(key)) return;
    autoTried.add(key);
    void count(first.season);
  }, [guest, ready, cfg, wallet, first, busy, count]);

  return {
    open: own.data?.open ?? null,
    toCount: own.data?.toCount ?? [],
    loaded: !!own.data,
    now,
    count,
    busy,
    line,
    tx,
    error: error ?? (own.data ? null : own.error),
    guest,
    reload: own.reload,
  };
}
