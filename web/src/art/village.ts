// The village scene's art. When the drawn village arrives (assets/scenes/village.png + village.json for landscape,
// village-portrait.png + village-portrait.json for portrait: each building's foot point and width in percent of the
// scene) it is used as drawn, with the artist's coordinates. Until then the forest arena is the scene and the
// places stand at the stand-in coordinates below. Buildings come from assets/ui as `building-<place>` (with
// `-hover` and `building-ranked-locked`); a missing building shows its stand-in icon.
import { useEffect, useState } from "react";
import { ART_BASE } from "../config";
import type { Place } from "../game/model/scene";

/** Foot point (x, y) and width of a place, in percent of the scene. */
export type Spot = { x: number; y: number; width: number };
export type VillageLayout = Record<Place, Spot>;

export const STANDIN_LAYOUT: { landscape: VillageLayout; portrait: VillageLayout } = {
  // the artist's village.json / village-portrait.json (kept here too, so nothing moves when the JSON arrives)
  landscape: {
    hall: { x: 51.1, y: 39.2, width: 13.5 },
    rankedGate: { x: 72.2, y: 44.5, width: 10.5 },
    notes: { x: 27.5, y: 45.2, width: 12 },
    lab: { x: 62.9, y: 58.5, width: 17 },
    arena: { x: 38.9, y: 61.2, width: 18.5 },
    nest: { x: 50.7, y: 89.5, width: 25 },
  },
  portrait: {
    hall: { x: 29, y: 32.5, width: 33 },
    rankedGate: { x: 71.2, y: 39.2, width: 27 },
    notes: { x: 29.5, y: 49.2, width: 32 },
    lab: { x: 72, y: 58.8, width: 36 },
    arena: { x: 29, y: 70.5, width: 40 },
    nest: { x: 71.5, y: 83.5, width: 42 },
  },
};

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

/**
 * Accepts the artist's `{ buildings: { nest: { x, base, width } } }` (x = centre, base = bottom of the grass patch,
 * width = share of the scene width; "ranked-locked" for the gate) or `{ nest: { x, y, width } }`, 0-1 or 0-100.
 */
export function parseVillageLayout(raw: unknown, fallback: VillageLayout): VillageLayout {
  const src = (raw && typeof raw === "object" && "buildings" in raw ? (raw as { buildings: unknown }).buildings : raw) as Record<string, Record<string, number>> | null;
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
    out[p] = { x: x * scale, y: y * scale, width: width * scale };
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
