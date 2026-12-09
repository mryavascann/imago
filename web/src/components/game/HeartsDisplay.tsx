// The one hearts display used on every game screen. It always says which number it shows: what the chain stores
// ("on-chain"), or the hearts after a battle whose result is decided but not written yet. The next battle is
// marked when it is protected (a loss there costs no heart).
//
// The hearts are drawn (assets/ui heart-full / heart-cracked / heart-empty): a cracked heart is the one lost in the
// battle just shown, while that result is not on-chain yet.
import { uiUrl, useUi } from "../../art/ui";
import { heartIcons, type HeartsView } from "../../game/model/career";
import { heartsTerm } from "../../game/model/terms";
import { Term } from "./Term";

export function HeartsDisplay({ view, compact = false }: { view: HeartsView; compact?: boolean }) {
  const { hearts, max } = view;
  const ui = useUi();
  const icons = heartIcons(view);
  const kinds = [
    ...Array<string>(icons.full).fill("heart-full"),
    ...Array<string>(icons.cracked).fill("heart-cracked"),
    ...Array<string>(icons.empty).fill("heart-empty"),
  ];
  return (
    <span className={`hearts-display ${compact ? "compact" : ""}`}>
      <span className="hearts" role="img" aria-label={`${hearts} of ${max} hearts${icons.cracked ? `, ${icons.cracked} just lost` : ""}`}>
        {kinds.map((k, i) => {
          const src = uiUrl(ui, k);
          return src ? <img key={i} className={`heart-icon ${k}`} src={src} alt="" draggable={false} /> : <span key={i} className="heart-icon" aria-hidden="true" />;
        })}
      </span>{" "}
      <span className="hearts-caption">
        <Term k={heartsTerm(view.mode)}>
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
