// "How it works": the four steps of game/model/howItWorks.ts, each with the game's own drawings (the hunchling and the
// "encrypted" tag, the stat icons, the "Attuned!" sticker, the three evolution stamps). Two places use them: the
// village card a newcomer sees beside "Start your first game" (never over it; one tap puts it away for good), and
// the top of How to play. Layout: howItWorks.css.
import { useId } from "react";
import { Link } from "react-router";
import { HOW_FOOT, HOW_STEPS, HOW_TITLE, type HowStepKey } from "../../game/model/howItWorks";
import { Still } from "../Sprite";
import { DrawnPart, StatIcon } from "./drawn";

/** The suggested start of the first battle (game/model/tutorial.ts, lesson 1): the four stats, 16 points. */
const START = [6, 3, 4, 3];

function StepArt({ k }: { k: HowStepKey }) {
  switch (k) {
    case "hidden":
      return (
        <>
          <Still creature={{ kind: "hatchling" }} className="hiw-hunchling" />
          <DrawnPart name="tag-encrypted" className="hiw-tag" />
        </>
      );
    case "setup":
      return (
        <span className="hiw-stats">
          {START.map((v, i) => (
            <span key={i}>
              <StatIcon stat={i} /> {v}
            </span>
          ))}
        </span>
      );
    case "signs":
      return <DrawnPart name="sticker-attuned" className="hiw-sticker" />;
    case "evolve":
      return (
        <span className="hiw-stamps">
          <DrawnPart name="stamp-radiant" className="hiw-stamp s1" />
          <DrawnPart name="stamp-plain" className="hiw-stamp s2" />
          <DrawnPart name="stamp-scarred" className="hiw-stamp s3" />
        </span>
      );
  }
}

/** The four steps in order: two by two on the village card (a list on a phone), a row of framed cards on How to play. */
export function HowSteps({ variant }: { variant: "village" | "page" }) {
  return (
    <ol className={`hiw-steps in-${variant}`}>
      {HOW_STEPS.map((s) => (
        <li key={s.key} className={`hiw-step step-${s.key} ${variant === "page" ? "panel slim" : ""}`}>
          <span className="hiw-art" aria-hidden="true" data-testid={variant === "page" && s.key === "hidden" ? "how-sealed" : undefined}>
            <StepArt k={s.key} />
          </span>
          <span className="hiw-words">
            <strong className="hiw-title">{s.title}</strong>
            <span className="hiw-line">{s.line}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * The village card for a newcomer: the four steps, the line that the first game teaches as it goes, the way to the
 * full guide and "Got it". Not a dialog: the village stays usable around it and its one call to action stays the
 * only primary button.
 */
export function HowItWorksCard({ onClose, onGuide }: { onClose: () => void; onGuide: () => void }) {
  const title = useId();
  return (
    <aside className="hiw-card panel" aria-labelledby={title} data-testid="how-it-works">
      <h2 id={title} className="hiw-head">
        {HOW_TITLE}
      </h2>
      <HowSteps variant="village" />
      <div className="hiw-foot">
        <p className="hiw-teach">{HOW_FOOT}</p>
        <span className="hiw-actions">
          <Link to="/how-to-play" className="button hiw-guide" onClick={onGuide} viewTransition>
            Full guide →
          </Link>
          <button type="button" className="hiw-close" onClick={onClose}>
            Got it
          </button>
        </span>
      </div>
    </aside>
  );
}
