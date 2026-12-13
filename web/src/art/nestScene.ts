// The Nest's painted place: assets/scenes/nest.webp + nest.json (landscape), nest-portrait.webp + nest-portrait.json
// (portrait), written by tools/art/prepare-scenes.mjs. Fractions of the scene, turned into percent here: where the
// creature (or the egg) stands, how tall it is drawn, the painted album shelf (its tap box) and the calm bands kept
// free for the HUD.
import { useEffect, useState } from "react";
import { ART_BASE } from "../config";

export type NestLayout = {
  /** Where the bottom edge of the creature / egg stands (percent of the scene width and height). */
  foot: { x: number; y: number };
  /** Drawn heights, percent of the scene height. */
  creatureHeight: number;
  eggHeight: number;
  /** The painted album shelf: centre and tap box (percent). */
  album: { x: number; y: number; box: { left: number; top: number; right: number; bottom: number } };
  /** Bands free for the top and bottom HUD: above `top`, below `bottom` (percent of the height). */
  calm: { top: number; bottom: number };
};

/** The artist's nest.json / nest-portrait.json, used while the JSON loads or if it cannot be read. */
export const NEST_STANDIN: { landscape: NestLayout; portrait: NestLayout } = {
  landscape: { foot: { x: 61.5, y: 80 }, creatureHeight: 40, eggHeight: 26, album: { x: 9.5, y: 69, box: { left: 4, top: 56, right: 15, bottom: 78 } }, calm: { top: 16, bottom: 88 } },
  portrait: { foot: { x: 59, y: 83 }, creatureHeight: 25, eggHeight: 16, album: { x: 34, y: 60, box: { left: 23, top: 52.5, right: 45, bottom: 65.5 } }, calm: { top: 12, bottom: 88 } },
};

const pct = (v: unknown) => Number(v) * 100;

/** Reads the artist's JSON (fractions); anything missing or malformed keeps the fallback's value. */
export function parseNestLayout(raw: unknown, fallback: NestLayout): NestLayout {
  const r = (raw ?? {}) as Record<string, unknown>;
  const ok = (...n: number[]) => n.every(Number.isFinite);
  const out: NestLayout = structuredClone(fallback);
  const foot = r.foot as Record<string, unknown> | undefined;
  if (foot && ok(pct(foot.x), pct(foot.y))) out.foot = { x: pct(foot.x), y: pct(foot.y) };
  if (ok(pct(r.creature_height))) out.creatureHeight = pct(r.creature_height);
  if (ok(pct(r.egg_height))) out.eggHeight = pct(r.egg_height);
  const album = r.album as Record<string, unknown> | undefined;
  const box = album?.box as unknown[] | undefined;
  if (album && Array.isArray(box) && box.length === 4 && ok(...box.map(pct), pct(album.x), pct(album.y)))
    out.album = { x: pct(album.x), y: pct(album.y), box: { left: pct(box[0]), top: pct(box[1]), right: pct(box[2]), bottom: pct(box[3]) } };
  const calm = r.calm as Record<string, unknown> | undefined;
  if (calm && ok(pct(calm.top), pct(calm.bottom))) out.calm = { top: pct(calm.top), bottom: pct(calm.bottom) };
  return out;
}

/**
 * Portrait phones: where the creature (or the egg) stands so the bottom actions never cover it. Everything in px of
 * the same box (the stage's top and height, the lowest edge of the top HUD and the top edge of the bottom actions);
 * the answer in percent of the stage, like the layout. The artist's foot point stays when the actions sit below it;
 * otherwise it rises to `gap` above them, and the drawn heights shrink to the room left under the HUD (never below
 * 60 %: a tiny creature is worse than touching the HUD's corner).
 */
export function fitPortraitFoot(
  layout: NestLayout,
  stage: { top: number; height: number },
  clear: { top: number; bottom: number },
  gap = 8,
): { footY: number; creatureHeight: number; eggHeight: number } {
  const keep = { footY: layout.foot.y, creatureHeight: layout.creatureHeight, eggHeight: layout.eggHeight };
  const H = stage.height;
  if (!(H > 0)) return keep;
  const drawn = stage.top + (layout.foot.y / 100) * H;
  const lifted = drawn > clear.bottom - gap;
  const foot = lifted ? clear.bottom - gap : drawn;
  const room = foot - (clear.top + gap);
  const fit = (pct: number) => {
    const px = (pct / 100) * H;
    return (Math.min(px, Math.max(room, px * 0.6)) / H) * 100;
  };
  return { footY: lifted ? ((foot - stage.top) / H) * 100 : layout.foot.y, creatureHeight: fit(layout.creatureHeight), eggHeight: fit(layout.eggHeight) };
}

/**
 * Landscape, a creature in play: where the centre of the bottom action group goes (px from the frame's left edge), so
 * the next battle stands right under the creature. The group stays whole inside the frame, `margin` px from each edge;
 * one wider than that room sits in the middle.
 */
export function actionsUnderFoot(footX: number, groupWidth: number, frameWidth: number, margin: number): number {
  const lo = margin + groupWidth / 2;
  const hi = frameWidth - margin - groupWidth / 2;
  if (lo > hi) return frameWidth / 2;
  return Math.min(Math.max(footX, lo), hi);
}

export type NestArt = { image: string; layout: NestLayout };

const cache = new Map<string, Promise<NestArt>>();

async function load(portrait: boolean): Promise<NestArt> {
  const name = portrait ? "nest-portrait" : "nest";
  const fallback = NEST_STANDIN[portrait ? "portrait" : "landscape"];
  const image = `${ART_BASE}/scenes/${name}.webp`;
  try {
    const res = await fetch(`${ART_BASE}/scenes/${name}.json`, { cache: "no-cache" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return { image, layout: fallback };
    const raw = (await res.json()) as { image?: string };
    return { image: `${ART_BASE}/scenes/${raw.image ?? `${name}.webp`}`, layout: parseNestLayout(raw, fallback) };
  } catch {
    return { image, layout: fallback };
  }
}

export function useNestArt(portrait: boolean): NestArt {
  const [art, setArt] = useState<NestArt>({ image: `${ART_BASE}/scenes/${portrait ? "nest-portrait" : "nest"}.webp`, layout: NEST_STANDIN[portrait ? "portrait" : "landscape"] });
  useEffect(() => {
    let live = true;
    const key = portrait ? "p" : "l";
    if (!cache.has(key)) cache.set(key, load(portrait));
    void cache.get(key)!.then((a) => live && setArt(a));
    return () => {
      live = false;
    };
  }, [portrait]);
  return art;
}
