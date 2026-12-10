// The village scene's art: assets/scenes/village.webp + village.json (landscape) and village-portrait.webp +
// village-portrait.json (portrait), written by tools/art/prepare-scenes.mjs from the artist's layout v3 (the Nest up on the hill, the
// Arena large in the middle). Per building:
// its foot point and width, its lettered sign (and the Ranked ribbon) and `box`, the building + sign area; no two boxes
// come closer than 3% of the scene width (village.test.ts). Buildings and signs come from assets/ui (`building-<place>`
// with `-hover`, `sign-<place>`, `ribbon-coming-next`); a missing building shows its stand-in icon.
import { useEffect, useState } from "react";
import { ART_BASE } from "../config";
import type { Place } from "../game/model/scene";

/** A drawn piece placed by its centre x, top edge and width, in percent of the scene (x and width of its width, top of its height). */
export type Piece = { x: number; top: number; width: number };
/** Foot point (x, y) and width of a place, its sign and ribbon, and its whole box (percent of the scene). */
export type Spot = { x: number; y: number; width: number; sign?: Piece; ribbon?: Piece; box?: { left: number; top: number; right: number; bottom: number } };
export type VillageLayout = Record<Place, Spot>;

/** The artist's layout v3 (village.json / village-portrait.json), used while the JSON loads or if it cannot be read. */
export const STANDIN_LAYOUT: { landscape: VillageLayout; portrait: VillageLayout } = {
  landscape: {
    nest: { x: 50, y: 35.5, width: 13 },
    rankedGate: { x: 78.5, y: 37.2, width: 12 },
    notes: { x: 26.2, y: 40, width: 12.5 },
    hall: { x: 27.5, y: 77, width: 16 },
    lab: { x: 79, y: 77.5, width: 16 },
    arena: { x: 52, y: 85.5, width: 25 },
  },
  portrait: {
    nest: { x: 27, y: 26.2, width: 33 },
    rankedGate: { x: 73, y: 33.5, width: 33 },
    arena: { x: 28, y: 52.7, width: 41 },
    lab: { x: 73, y: 59.2, width: 33 },
    notes: { x: 27, y: 78.2, width: 33 },
    hall: { x: 73, y: 80.5, width: 30 },
  },
};

/** Where a sign hangs when the layout does not say: at the building's foot, its ropes over the grass base. */
export function defaultSign(s: Spot, portrait: boolean): Piece {
  return { x: s.x, top: s.y - (portrait ? 1.4 : 1.7), width: portrait ? 24 : 9.5 };
}

/** Stand-in drawings of the places until the buildings are drawn (existing drawn icons). */
export const STANDIN_ICON: Record<Place, string> = {
  nest: "icon-nav-nest",
  arena: "icon-stat-power",
  lab: "icon-nav-watch",
  notes: "icon-nav-notes",
  hall: "icon-trophy",
  rankedGate: "icon-lock-closed",
};

export type VillageArt = { image: string | null; layout: VillageLayout };

const PLACES: Place[] = ["nest", "arena", "lab", "notes", "hall", "rankedGate"];

function piece(v: unknown, scale: number): Piece | undefined {
  const p = v as Record<string, number> | null | undefined;
  if (!p || typeof p !== "object") return undefined;
  const out = { x: Number(p.x) * scale, top: Number(p.top) * scale, width: Number(p.width) * scale };
  return Object.values(out).every(Number.isFinite) ? out : undefined;
}

/**
 * Accepts the artist's `{ buildings: { nest: { x, base, width, sign, ribbon, box } } }` (x = centre, base = bottom of the
 * grass patch, width = share of the scene width; "ranked-locked" for the gate) or `{ nest: { x, y, width } }`, 0-1 or 0-100.
 */
export function parseVillageLayout(raw: unknown, fallback: VillageLayout): VillageLayout {
  const src = (raw && typeof raw === "object" && "buildings" in raw ? (raw as { buildings: unknown }).buildings : raw) as Record<string, Record<string, unknown>> | null;
  const out = { ...fallback };
  if (!src || typeof src !== "object") return out;
  for (const p of PLACES) {
    const v = src[p] ?? src[`building-${p}`] ?? (p === "rankedGate" ? (src["ranked-locked"] ?? src["building-ranked-locked"]) : undefined);
    if (!v) continue;
    const x = Number(v.x ?? v.footX);
    const y = Number(v.base ?? v.y ?? v.footY);
    const width = Number(v.width ?? v.w);
    if (![x, y, width].every(Number.isFinite)) continue;
    const scale = x <= 1 && y <= 1 && width <= 1 ? 100 : 1;
    const spot: Spot = { x: x * scale, y: y * scale, width: width * scale };
    const sign = piece(v.sign, scale);
    const ribbon = piece(v.ribbon, scale);
    if (sign) spot.sign = sign;
    if (ribbon) spot.ribbon = ribbon;
    const b = v.box as number[] | undefined;
    if (Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(Number(n))))
      spot.box = { left: Number(b[0]) * scale, top: Number(b[1]) * scale, right: Number(b[2]) * scale, bottom: Number(b[3]) * scale };
    out[p] = spot;
  }
  return out;
}

/** Natural size and opaque box of a building drawing (ui.json `width`, `height`, `bounds`), in its own pixels. */
export type BuildingArt = { width: number; height: number; bounds?: { x: number; y: number; width: number; height: number } };

/**
 * The opaque box of each building in percent of the scene (x of its width, y of its height), for a scene of the given
 * aspect (width / height). The building is drawn `width`% wide with its bottom edge at the foot point.
 */
export function buildingBoxes(layout: VillageLayout, art: Partial<Record<Place, BuildingArt>>, aspect: number): Partial<Record<Place, { left: number; top: number; width: number; height: number }>> {
  const out: Partial<Record<Place, { left: number; top: number; width: number; height: number }>> = {};
  for (const p of PLACES) {
    const a = art[p];
    if (!a) continue;
    const s = layout[p];
    const h = s.width * aspect * (a.height / a.width);
    const b = a.bounds ?? { x: 0, y: 0, width: a.width, height: a.height };
    out[p] = {
      left: s.x - s.width / 2 + (s.width * b.x) / a.width,
      top: s.y - h + (h * b.y) / a.height,
      width: (s.width * b.width) / a.width,
      height: (h * b.height) / a.height,
    };
  }
  return out;
}

const cache = new Map<string, Promise<VillageArt>>();

async function loadVillage(portrait: boolean): Promise<VillageArt> {
  const name = portrait ? "village-portrait" : "village";
  const fallback = STANDIN_LAYOUT[portrait ? "portrait" : "landscape"];
  try {
    const res = await fetch(`${ART_BASE}/scenes/${name}.json`, { cache: "no-cache" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return { image: null, layout: fallback };
    const raw = (await res.json()) as { image?: string };
    return { image: `${ART_BASE}/scenes/${raw.image ?? `${name}.webp`}`, layout: parseVillageLayout(raw, fallback) };
  } catch {
    return { image: null, layout: fallback };
  }
}

export function useVillageArt(portrait: boolean): VillageArt {
  const fallback = STANDIN_LAYOUT[portrait ? "portrait" : "landscape"];
  const [art, setArt] = useState<VillageArt>({ image: `${ART_BASE}/scenes/${portrait ? "village-portrait" : "village"}.webp`, layout: fallback });
  useEffect(() => {
    let live = true;
    const key = portrait ? "p" : "l";
    if (!cache.has(key)) cache.set(key, loadVillage(portrait));
    void cache.get(key)!.then((a) => live && setArt(a));
    return () => {
      live = false;
    };
  }, [portrait]);
  return art;
}

/** True when the scene area is taller than wide (portrait phones). */
export function usePortrait(): boolean {
  const q = "(orientation: portrait) and (max-width: 900px)";
  const [p, setP] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = () => setP(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return p;
}
