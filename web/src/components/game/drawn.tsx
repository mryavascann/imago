// Small drawn pieces used around the screens: icons, tags, stamps, the egg. Every image is a drawn UI part from
// assets/ui (ui.json); a part that is not there is simply not shown (never imitated in code). The words a drawing
// carries are given to screen readers as alt text; layout and sizes live in styles.css.
import type { CSSProperties } from "react";
import { ELEMENT_ICON, STAT_ICON, uiUrl, useUi } from "../../art/ui";
import { CLASS_LABEL, ELEMENT_NAMES, STAT_NAMES } from "../../game/types";

/** The first of the names that is drawn (a planned part first, then its stand-in). */
export function firstDrawn(ui: ReturnType<typeof useUi>, name: string | readonly string[]): string | null {
  for (const n of typeof name === "string" ? [name] : name) if (uiUrl(ui, n)) return n;
  return null;
}

/** A drawn UI part as an image (decorative unless `alt` is given). A list of names shows the first one drawn. */
export function DrawnPart({ name, alt = "", className, style }: { name: string | readonly string[]; alt?: string; className?: string; style?: CSSProperties }) {
  const ui = useUi();
  const found = firstDrawn(ui, name);
  const src = found ? uiUrl(ui, found) : null;
  if (!src) return null;
  return <img className={className ? `drawn ${className}` : "drawn"} src={src} alt={alt} draggable={false} style={style} aria-hidden={alt ? undefined : true} />;
}

/** A drawn icon (128 px source, shown at the CSS size of `.icon`). */
export function DrawnIcon({ name, alt, className = "" }: { name: string | readonly string[]; alt?: string; className?: string }) {
  return <DrawnPart name={name} alt={alt} className={`icon ${className}`} />;
}

export function StatIcon({ stat, labelled = false }: { stat: number; labelled?: boolean }) {
  const name = STAT_ICON[stat];
  return name ? <DrawnIcon name={name} alt={labelled ? STAT_NAMES[stat] : undefined} className="stat-icon" /> : null;
}

export function ElementIcon({ element, labelled = false }: { element: number; labelled?: boolean }) {
  const name = ELEMENT_ICON[element];
  return name ? <DrawnIcon name={name} alt={labelled ? ELEMENT_NAMES[element] : undefined} className="element-icon" /> : null;
}

/** A sealed value: the drawn "encrypted" tag, with what is sealed for screen readers and as a caption. */
export function Encrypted({ what, caption = true }: { what: string; caption?: boolean }) {
  return (
    <span className="sealed-tag" role="img" aria-label={`${what}: encrypted`}>
      <DrawnPart name="tag-encrypted" className="sealed-tag-img" />
      {caption && <span className="sealed-tag-what" aria-hidden="true">{what}</span>}
    </span>
  );
}

/** A lock: closed for a sealed value, open for one that has been opened. */
export function Lock({ open, title }: { open: boolean; title?: string }) {
  return <DrawnIcon name={open ? "icon-lock-open" : "icon-lock-closed"} alt={title ?? (open ? "opened" : "sealed")} className="lock-icon" />;
}

type Cls = "radiant" | "plain" | "scarred";

/** The class stamp of an evolved creature (drawn: RADIANT / PLAIN / SCARRED). */
export function ClassStamp({ cls, className = "" }: { cls: Cls; className?: string }) {
  return <DrawnPart name={`stamp-${cls}`} alt={CLASS_LABEL[cls]} className={`class-stamp ${className}`} />;
}

/** The egg, whole (1), cracked (2) or broken with light (3), on a common box with the bottom aligned. */
export function Egg({ stage, size = 200, className = "" }: { stage: 1 | 2 | 3; size?: number; className?: string }) {
  return (
    <span className={`egg-box ${className}`} style={{ width: size, height: size }}>
      <DrawnPart name={`egg-${stage}`} alt={stage === 1 ? "An egg" : stage === 2 ? "The egg cracks" : "The egg breaks open"} className="egg-img" />
    </span>
  );
}

/**
 * The drawn mark of a verdict (mark-verified / mark-pending), with the word for screen readers and as a tooltip.
 * "waiting" (a rival still plays) shows the same calm hourglass as pending.
 */
export function VerdictMark({ status }: { status: string }) {
  const name = status === "verified" ? "mark-verified" : status === "pending" || status === "waiting" ? "mark-pending" : null;
  const word = status === "waiting" ? "opens later" : status;
  return (
    <span className={`verdict-mark ${status}`} title={word}>
      {name && <DrawnPart name={name} alt={word} className="mark" />}
      <strong className={name ? "visually-hidden" : ""}>{word}</strong>
    </span>
  );
}
