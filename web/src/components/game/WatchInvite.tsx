// The way in without a wallet, beside the start action of the entry screen and the village: "Watch a verified
// career" (/watch replays a finished career and checks it in the browser) and one live line read from the chain
// (game/model/firstMinute.ts liveLine). The line never holds the first paint: it shows when it arrives, nothing while
// loading, nothing on an error. One read per page load, shared by both screens.
import { useEffect, useState, type MouseEvent } from "react";
import { Link } from "react-router";
import { readTotals } from "../../game/chain";
import { liveLine, type Totals } from "../../game/model/firstMinute";
import { DrawnIcon } from "./drawn";
import { WAY_ICON } from "./Ways";

let totalsP: Promise<Totals | null> | null = null;
const totals = () => (totalsP ??= readTotals().catch(() => ((totalsP = null), null)));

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

/** `onWatch`: the entry screen leaves itself before the page changes (a plain link elsewhere). */
export function WatchInvite({ className = "", onWatch }: { className?: string; onWatch?: () => void }) {
  const line = useLiveLine();
  const click = (e: MouseEvent) => {
    // the entry screen enters on a press anywhere: this press is the link's own
    e.stopPropagation();
    if (onWatch) {
      e.preventDefault();
      onWatch();
    }
  };
  return (
    <div className={`watch-invite ${className}`} onClick={(e) => e.stopPropagation()}>
      <Link to="/watch" className="button watch-invite-link" onClick={click} viewTransition>
        <DrawnIcon name={WAY_ICON.replay} />
        <span>Watch a verified career</span>
      </Link>
      {line && (
        <p className="watch-invite-line" data-testid="live-line">
          <span className="live-dot" aria-hidden="true" />
          {line}
        </p>
      )}
    </div>
  );
}
