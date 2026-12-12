// The face-off before a battle (Setup), laid out like a versus card: a centre line with the VS on it, the two creatures
// at the same distance from it on one ground line, an identical plate under each, the arena's sign hanging at the top.
// Everything is placed by the VISIBLE body (art/bodies), in CSS pixels of the stage; the component only draws it.
import type { Body } from "../../art/bodies";

export type Box = { x: number; y: number; width: number; height: number };
export type VersusFighter = { /** The whole 640 x 512 drawing. */ frame: Box; /** Its visible body, feet on the ground. */ body: Box; shadow: Box };
export type VersusLayout = {
  width: number;
  height: number;
  /** A low stage (short phones, phone landscape): slimmer plates and sign, the creatures stand further out. */
  low: boolean;
  /** Lower still (phone landscape): the plates keep one line of facts, without captions. */
  flat: boolean;
  ground: number;
  me: VersusFighter;
  rival: VersusFighter;
  /** The plates with the tag that sits on their upper edge. */
  plates: { me: Box; rival: Box };
  sign: Box;
  vs: Box;
  /** Type sizes and edges of the plates, in px. */
  type: { tag: number; tagHeight: number; name: number; caption: number; fact: number; edge: number; sign: number; vs: number };
};

/** The shorter creature is at least this much of the taller one's visible height. */
export const MIN_HEIGHT_RATIO = 0.83;
/** No creature covers more than the square of this part of the stage's width (a round hunchling would crowd the VS). */
export const MAX_MASS = 0.225;
/** Free air on each side of the VS, in widths of the VS. */
export const VS_AIR = 0.35;
/** Width and height of the drawn letters "VS" (outline and tilt included) for a font size of 1. */
export const VS_WIDTH = 1.42;
export const VS_HEIGHT = 1.2;
/** The hanging sign's drawing (ui part sign-small). */
const SIGN_RATIO = 126 / 360;
/** The ground shadow's drawing (ui part ground-shadow). */
const SHADOW_RATIO = 80 / 512;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function versusLayout({
  width: w,
  height: h,
  frame,
  me,
  rival,
}: {
  width: number;
  height: number;
  frame: { width: number; height: number; footY: number };
  /** Visible bodies as shown (already mirrored to face the centre), in frame pixels. */
  me: Body;
  rival: Body;
}): VersusLayout {
  const low = h < 212;
  const flat = h < 140;
  const u = clamp(Math.min(w / 660, h / 390), 0.62, 1.7);
  const type = low
    ? { tag: 10.5, tagHeight: 15, name: 14, caption: flat ? 0 : 10, fact: flat ? 11 : 10.5, edge: 6, sign: 10.5, vs: 0 }
    : { tag: Math.max(w < 420 ? 11 : 12, 14 * u), tagHeight: Math.max(18, 22 * u), name: Math.max(15, 23 * u), caption: Math.max(11, 13 * u), fact: Math.max(w < 420 ? 11.5 : 12.5, 16 * u), edge: 15 * u, sign: Math.max(11, 16 * u), vs: 0 };

  // plates: the tag sits on the frame's upper edge, half over it; the name starts right under the tag
  const edgeGap = low ? 2 : 0.018 * w;
  const plateW = (low ? 0.4 : 0.47) * w;
  const inside = low ? type.name * 1.15 + type.caption * 1.15 + type.fact * 1.35 : type.name * 1.2 + type.caption * 1.25 + type.fact * 1.4 + 4 * u;
  const plateH = Math.max(type.tagHeight, type.tagHeight / 2 + type.edge) + inside + type.edge + (low ? 0 : 3 * u);
  const plateX = low ? edgeGap : (0.5 * w - plateW) / 2;
  const plateY = h - edgeGap - plateH;
  const plates = { me: { x: plateX, y: plateY, width: plateW, height: plateH }, rival: { x: w - plateX - plateW, y: plateY, width: plateW, height: plateH } };
  const centre = plateX + plateW / 2;

  const signW = low ? 93 : Math.max(116, 190 * u);
  const sign = { x: (w - signW) / 2, y: 0, width: signW, height: signW * SIGN_RATIO };

  const ground = plateY - (low ? 2 : 0.02 * w);
  const vsW = (low ? 0.13 : 0.1) * w;
  const air = VS_AIR * vsW;

  const top = low ? 5 : Math.max(7, 0.045 * h);

  // size: the drawings already give every creature the same mass at the same scale; the pair is then evened out in
  // height, and both grow together until one of them fills its place
  const tall = (b: Body) => frame.footY - b.top;
  const ratio = Math.min(tall(me), tall(rival)) / Math.max(tall(me), tall(rival));
  const even = Math.sqrt(Math.max(1, MIN_HEIGHT_RATIO / ratio));
  const part = { me: tall(me) >= tall(rival) ? 1 / even : even, rival: tall(me) >= tall(rival) ? even : 1 / even };
  const wide = Math.max((me.right - me.left) * part.me, (rival.right - rival.left) * part.rival);
  const high = Math.max(tall(me) * part.me, tall(rival) * part.rival);
  const half = Math.min(centre - 0.012 * w, w / 2 - centre - vsW / 2 - air);
  // under the sign, or beside it when both bodies stay clear of it: whichever lets them stand larger
  const beside = Math.min((2 * Math.min(half, sign.x - 2.5 - centre)) / wide, (ground - top) / high);
  const under = Math.min((2 * half) / wide, (ground - sign.height - 4) / high);
  const mass = Math.max(Math.sqrt(me.area) * part.me, Math.sqrt(rival.area) * part.rival);
  const scale = Math.min(Math.max(beside, under), ((low ? 0.245 : MAX_MASS) * w) / mass);

  const place = (b: Body, cx: number, k: number): VersusFighter => {
    const bw = (b.right - b.left) * k;
    const sw = bw * 1.06;
    return {
      frame: { x: cx - ((b.left + b.right) / 2) * k, y: ground - frame.footY * k, width: frame.width * k, height: frame.height * k },
      body: { x: cx - bw / 2, y: ground - tall(b) * k, width: bw, height: tall(b) * k },
      shadow: { x: cx - sw / 2, y: ground - sw * SHADOW_RATIO * 0.55, width: sw, height: sw * SHADOW_RATIO },
    };
  };
  const mine = place(me, centre, scale * part.me);
  const theirs = place(rival, w - centre, scale * part.rival);

  // VS at chest height of the pair, under the sign; on a low stage it may reach down into the gap between the plates
  const floor = low ? ground + type.tagHeight : ground;
  type.vs = Math.min(vsW / VS_WIDTH, (floor - sign.height - 8) / VS_HEIGHT);
  const vs = { x: (w - type.vs * VS_WIDTH) / 2, y: 0, width: type.vs * VS_WIDTH, height: type.vs * VS_HEIGHT };
  const chest = ground - (0.55 * (mine.body.height + theirs.body.height)) / 2;
  vs.y = clamp(chest - vs.height / 2, sign.height + 3, floor - vs.height);

  return { width: w, height: h, low, flat, ground, me: mine, rival: theirs, plates, sign, vs, type };
}
