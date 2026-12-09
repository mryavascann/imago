// A small scene in the battle stage's language: an arena behind, a creature (or the egg) standing on the drawn ground
// shadow, optionally the rival seen from the front on the right, turned to face left. Used by the Nest, Setup and the
// intro. Everything drawn comes from the art; code only places it. Sizes are container units of the scene.
import type { ReactNode } from "react";
import { arenaUrl, mirrorFor, type CreatureRef, type Element, type Look } from "../../art/manifest";
import { uiUrl, useUi } from "../../art/ui";
import { Sprite, Still, useManifest } from "../Sprite";

type Who = { ref: CreatureRef; look: Look; /** Plays the idle loop (otherwise the still of the look). */ animate?: boolean };

export function MiniStage({
  arena,
  me,
  rival,
  egg,
  children,
  className = "",
  label,
}: {
  arena: number | null;
  me?: Who;
  rival?: Who;
  /** The egg instead of a creature on the left (1 whole, 2 cracked, 3 broken). */
  egg?: 1 | 2 | 3;
  /** Drawn on top (tags, stickers, words). */
  children?: ReactNode;
  className?: string;
  label: string;
}) {
  const { manifest } = useManifest();
  const ui = useUi();
  const shadow = uiUrl(ui, "ground-shadow");
  const eggSrc = egg ? uiUrl(ui, `egg-${egg}`) : null;
  const solo = !rival;
  return (
    <div className={`mini-stage ${solo ? "solo" : "duo"} ${className}`} role="img" aria-label={label}>
      {manifest && arena !== null && <img className="ms-arena" src={arenaUrl(manifest, arena as Element)} alt="" draggable={false} />}
      {shadow && <img className="ms-shadow ms-shadow-me" src={shadow} alt="" draggable={false} />}
      {eggSrc && <img key={eggSrc} className={`ms-egg egg-stage-${egg}`} src={eggSrc} alt="" draggable={false} />}
      {!egg && me && manifest && (
        <div className="ms-fighter ms-me">
          {me.animate ? (
            <Sprite creature={me.ref} look="plain" action="idle" mirror={mirrorFor(manifest, me.ref, "left")} className="ms-sprite" />
          ) : (
            <Still creature={me.ref} look={me.look} mirror={mirrorFor(manifest, me.ref, "left")} className="ms-sprite" />
          )}
        </div>
      )}
      {rival && manifest && (
        <>
          {shadow && <img className="ms-shadow ms-shadow-rival" src={shadow} alt="" draggable={false} />}
          <div className="ms-fighter ms-rival">
            <Still creature={rival.ref} look={rival.look} mirror={mirrorFor(manifest, rival.ref, "right")} className="ms-sprite" />
          </div>
        </>
      )}
      {children}
    </div>
  );
}
