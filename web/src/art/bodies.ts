// The visible body of every look still inside the common frame box (bodies.json, written by tools/art/measure-bodies.mjs):
// the bounding box of the opaque pixels, right and bottom exclusive, and their number (`area`). Layouts that must look even use it, because the
// empty margins of the frame differ per creature.
import { creatureEntry, type ArtManifest, type CreatureRef, type Look } from "./manifest";
import table from "./bodies.json";

export type Body = { left: number; top: number; right: number; bottom: number; area: number };
export const BODIES = table as Record<string, Body>;

/** The visible body of a look as drawn (not mirrored), in frame pixels. A look the creature lacks shows plain. */
export function bodyOf(m: ArtManifest, ref: CreatureRef, look: Look): Body {
  const c = creatureEntry(m, ref);
  return BODIES[`${c.name}/${look}`] ?? BODIES[`${c.name}/plain`] ?? { left: 0, top: 0, right: m.frameSize.width, bottom: m.footY, area: 0 };
}

/** The same body in the mirrored drawing. */
export const mirrored = (b: Body, frameWidth: number): Body => ({ ...b, left: frameWidth - b.right, right: frameWidth - b.left });
