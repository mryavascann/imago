// A creature's card in its drawn frame, chosen by class only (game/model/cardFrame.ts): card-frame-radiant / -plain /
// -scarred, the plain frame for an unevolved hunchling or a seed (card-frame-hatchling once it is drawn). The still
// sits in the transparent picture window, the name on the strip, a short body below, the drawn stamps on top. The
// frames have different widths (506-514 px for 720): they sit centred in one common box.
import type { ReactNode } from "react";
import type { CreatureRef, Look } from "../../art/manifest";
import { uiPart, uiUrl, useUi, type Rect } from "../../art/ui";
import { cardFrameFor } from "../../game/model/cardFrame";
import { Still } from "../Sprite";

const FRAMES = ["plain", "radiant", "scarred", "hatchling"] as const;

const pct = (v: number) => `${Math.round(v * 100000) / 1000}%`;

export function CardFrame({
  cls,
  creature,
  look,
  name,
  children,
  overlays,
  className = "",
}: {
  /** The creature's evolution class ("none" for an unevolved hunchling or a seed). */
  cls: string;
  creature: CreatureRef;
  look: Look;
  name: ReactNode;
  /** Short lines on the cream body of the card. */
  children?: ReactNode;
  /** Drawn stamps and seals on top of the card. */
  overlays?: ReactNode;
  className?: string;
}) {
  const ui = useUi();
  const kind = cardFrameFor(cls, { hatchlingDrawn: !!uiPart(ui, "card-frame-hatchling") });
  const partName = `card-frame-${kind}`;
  const part = uiPart(ui, partName);
  const url = uiUrl(ui, partName);
  // common box: the widest frame's proportions; each frame is centred in it at full height
  const boxW = Math.max(...FRAMES.map((k) => uiPart(ui, `card-frame-${k}`)?.width ?? 0), part?.width ?? 547);
  const boxH = part?.height ?? 720;
  const win = part?.window as Rect | undefined;
  const text = part?.text as Rect | undefined;
  const body = part?.body as Rect | undefined;
  const fw = part?.width ?? boxW;
  // a part's rect, as percentages of the common box (the frame is centred horizontally)
  const place = (r: Rect) => ({
    left: pct(((boxW - fw) / 2 + r.x) / boxW),
    top: pct(r.y / boxH),
    width: pct(r.width / boxW),
    height: pct(r.height / boxH),
  });
  return (
    <div className={`card-frame k-${kind} ${className}`} style={{ aspectRatio: `${boxW} / ${boxH}` }}>
      {win && (
        <div className="card-window" style={place(win)}>
          <Still creature={creature} look={look} className="card-still" />
        </div>
      )}
      {url && <img className="card-frame-img" src={url} alt="" draggable={false} style={{ left: pct((boxW - fw) / 2 / boxW), width: pct(fw / boxW) }} />}
      {text && (
        <div className="card-name" style={place(text)}>
          {name}
        </div>
      )}
      {body && children && (
        <div className="card-body-text" style={place(body)}>
          {children}
        </div>
      )}
      {overlays}
    </div>
  );
}
