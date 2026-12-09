// Which drawn card frame a creature's card uses: chosen by its evolution class only. Radiant → card-frame-radiant,
// Plain → card-frame-plain, Scarred → card-frame-scarred; an unevolved hunchling or a seed creature → the plain frame
// (until a hatchling frame is drawn: `card-frame-hatchling`, used when present). The laurel frame
// (card-frame-ranked) is reserved for ranked careers, a mode that does not exist yet: it is never chosen here.
export type FrameKind = "plain" | "radiant" | "scarred" | "hatchling";

export function cardFrameFor(cls: string | null | undefined, opts: { hatchlingDrawn?: boolean } = {}): FrameKind {
  if (cls === "radiant" || cls === "plain" || cls === "scarred") return cls;
  return opts.hatchlingDrawn ? "hatchling" : "plain";
}
