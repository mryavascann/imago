// The way in without a wallet, beside the start action of the entry screen and the village: "Watch a verified
// career" (/watch replays a finished career and checks it in the browser), on the entry screen the 2-min demo video
// beside it, and one live line read from the chain
// (game/model/firstMinute.ts liveLine). The line never holds the first paint: it shows when it arrives, nothing while
// loading, nothing on an error. One read per page load, shared by both screens.
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { readTotals } from "../../game/chain";
import { DEMO_LINK, DEMO_URL } from "../../game/model/disclaimer";
import { liveLine, type Totals } from "../../game/model/firstMinute";
import { readStats, STATS_URL, verifiedLine, walletsLine, type HistoryStats } from "../../game/model/historyStats";
import { DrawnIcon } from "./drawn";
import { WAY_ICON } from "./Ways";

let totalsP: Promise<Totals | null> | null = null;
const totals = () => (totalsP ??= readTotals().catch(() => ((totalsP = null), null)));

// the site's small summary of the history (public/history/sepolia-stats.json, written with the saved copy of the
// events by tools/e2e/snapshot-logs.mjs): one fetch per page load, after the first paint; nothing on an error
let statsP: Promise<HistoryStats | null> | null = null;
const stats = () =>
  (statsP ??= fetch(STATS_URL)
    .then((r) => (r.ok ? r.json() : null))
    .then(readStats)
    .catch(() => null));

/** The stats file's body: null while loading or on an error. */
export function useHistoryStats(): HistoryStats | null {
  const [s, setS] = useState<HistoryStats | null>(null);
  useEffect(() => {
    let live = true;
    void stats().then((x) => live && setS(x));
    return () => {
      live = false;
    };
  }, []);
  return s;
}

export function useLiveLine(): string | null {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void totals().then((t) => live && setLine(liveLine(t)));
    return () => {
      live = false;
    };
  }, []);
  return line;
}

/** A play badge in the drawn icons' look (gold disc, ink outline): the drawn set has no play icon. */
function PlayGlyph() {
  return (
    <svg className="icon play-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="10" fill="var(--num)" stroke="var(--ink)" strokeWidth="2" />
      <path d="M10 7.8 16.2 12 10 16.2Z" fill="var(--ink)" stroke="var(--ink)" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * `onWatch`: the entry screen leaves itself before the page changes (a plain link elsewhere). `demo` (the entry screen
 * only): the 2-min demo video beside the watch link, in the same look; `stacked` puts it under the watch link where
 * the row would not fit (game/model/entry.ts inviteSideBySide).
 */
export function WatchInvite({ className = "", onWatch, demo, children }: { className?: string; onWatch?: () => void; demo?: { stacked: boolean }; children?: ReactNode }) {
  const line = useLiveLine();
  const history = useHistoryStats();
  // "N careers anyone can verify…, as of <day>" and "N wallets played as of <day>": counts of the saved copy
  const proof = verifiedLine(history);
  const wallets = walletsLine(history);
  const click = (e: MouseEvent) => {
    // the entry screen enters on a press anywhere: this press is the link's own
    e.stopPropagation();
    if (onWatch) {
      e.preventDefault();
      onWatch();
    }
  };
  const watch = (
    <Link to="/watch" className="button watch-invite-link" onClick={click} viewTransition>
      <DrawnIcon name={WAY_ICON.replay} />
      <span>Watch a verified career</span>
    </Link>
  );
  return (
    <div className={`watch-invite ${demo ? `with-demo ${demo.stacked ? "stacked" : "side-by-side"}` : ""} ${className}`} onClick={(e) => e.stopPropagation()}>
      {demo ? (
        // the watch link first (it keeps the corner; the demo stands to its left, or under it when stacked)
        <div className="watch-invite-links">
          {watch}
          <a href={DEMO_URL} target="_blank" rel="noreferrer" className="button watch-invite-link watch-invite-demo" onClick={(e) => e.stopPropagation()}>
            <PlayGlyph />
            <span>{DEMO_LINK}</span>
          </a>
        </div>
      ) : (
        watch
      )}
      {line && (
        <p className="watch-invite-line" data-testid="live-line">
          <span className="live-dot" aria-hidden="true" />
          {line}
          {wallets && (
            <>
              {" · "}
              <span className="wallets-played" data-testid="wallets-played">
                {wallets}
              </span>
            </>
          )}
        </p>
      )}
      {proof && (
        <p className="watch-invite-line watch-invite-proof" data-testid="verified-line">
          <span className="proof-check" aria-hidden="true">
            ✓
          </span>
          {proof} ·{" "}
          <Link to="/watch" onClick={click} viewTransition>
            check one →
          </Link>
        </p>
      )}
      {children}
    </div>
  );
}
