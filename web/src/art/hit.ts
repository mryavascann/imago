// Hit-testing drawn parts by their visible pixels. The UI prepare script (tools/art/prepare-ui.mjs) writes a coarse
// alpha grid (`mask`) and the opaque bounding box (`bounds`) of every village building into ui.json; a tap or a hover
// lands on the front-most part whose mask is solid under the pointer, never on a transparent corner of a box. Pure:
// rectangles and masks in, the winner out (the village measures the rendered rectangles and passes them here).

/** A part's alpha grid as ui.json carries it: `cols` x `rows` cells, row-major, 8 cells a byte (high bit first), base64. */
export type RawMask = { cols: number; rows: number; bits: string };
export type HitMask = { cols: number; rows: number; bits: Uint8Array };
export type Box = { left: number; top: number; width: number; height: number };
export type HitTarget<T> = {
  id: T;
  /** Where the part is drawn (the whole image, padding included), in the same units as the point. */
  rect: Box;
  /** Its alpha grid; null = the whole rectangle counts (a sign, a stand-in icon). */
  mask: HitMask | null;
  /** Drawing order: the highest z under the point wins. */
  z: number;
};

function fromBase64(s: string): Uint8Array {
  if (typeof atob === "function") return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  return new Uint8Array(Buffer.from(s, "base64"));
}

export function decodeMask(raw: unknown): HitMask | null {
  const m = raw as Partial<RawMask> | null | undefined;
  if (!m || typeof m.cols !== "number" || typeof m.rows !== "number" || typeof m.bits !== "string" || m.cols < 1 || m.rows < 1) return null;
  const bits = fromBase64(m.bits);
  if (bits.length * 8 < m.cols * m.rows) return null;
  return { cols: m.cols, rows: m.rows, bits };
}

/** Is the mask solid at (u, v), fractions of the part's width and height? Outside [0, 1) is never solid. */
export function maskAt(mask: HitMask, u: number, v: number): boolean {
  if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return false;
  const i = Math.floor(v * mask.rows) * mask.cols + Math.floor(u * mask.cols);
  return (mask.bits[i >> 3]! & (0x80 >> (i & 7))) !== 0;
}

/** Does the target cover the point with a visible pixel? */
export function covers<T>(t: HitTarget<T>, x: number, y: number): boolean {
  const { rect } = t;
  if (rect.width <= 0 || rect.height <= 0) return false;
  const u = (x - rect.left) / rect.width;
  const v = (y - rect.top) / rect.height;
  if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return false;
  return t.mask ? maskAt(t.mask, u, v) : true;
}

/** The front-most target with a visible pixel under (x, y), or null. Several targets may share an id (a building and its sign). */
export function hitTest<T>(x: number, y: number, targets: readonly HitTarget<T>[]): T | null {
  let best: HitTarget<T> | null = null;
  for (const t of targets) if ((!best || t.z > best.z) && covers(t, x, y)) best = t;
  return best ? best.id : null;
}

/** Overlap of two boxes as [width, height] (0 when they do not overlap). */
export function overlap(a: Box, b: Box): [number, number] {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? [w, h] : [0, 0];
}
