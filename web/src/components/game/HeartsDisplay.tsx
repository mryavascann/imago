// The one hearts display used on every game screen. It always says which number it shows: what the chain stores
// ("on-chain"), or the hearts after a battle whose result is decided but not written yet. The next battle is
// marked when it is protected (a loss there costs no heart).
import type { HeartsView } from "../../game/model/career";
import { Term } from "./Term";

export function HeartsDisplay({ view, compact = false }: { view: HeartsView; compact?: boolean }) {
  const { hearts, max } = view;
  return (
    <span className={`hearts-display ${compact ? "compact" : ""}`}>
      <span className="hearts" role="img" aria-label={`${hearts} of ${max} hearts`}>
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={i < hearts ? "heart full" : "heart empty"} aria-hidden="true">
            {i < hearts ? "♥" : "♡"}
          </span>
        ))}
      </span>{" "}
      <span className="hearts-caption">
        <Term k="hearts">
          {hearts}/{max} hearts
        </Term>{" "}
        {view.source === "after" ? (
          <span className="hearts-source after" title="Written on-chain with your next battle or the retirement">
            after battle {view.afterBattle}, not yet on-chain{view.chainHearts !== hearts ? ` (on-chain: ${view.chainHearts})` : ""}
          </span>
        ) : (
          <span className="hearts-source">on-chain</span>
        )}
        {!compact && view.nextBattle !== null && view.nextProtected && (
          <>
            {" "}
            <span className="tag protected">
              battle {view.nextBattle}: <Term k="protected">protected</Term>
            </span>
          </>
        )}
      </span>
    </span>
  );
}
