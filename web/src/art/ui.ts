// Drawn UI parts (repo-root assets/ui/, served at /art/ui/), written by tools/art/prepare-ui.mjs with their geometry
// in assets/ui/ui.json. Everything drawn on the battle stage (plates, fills, plaque, hearts, hit effects, stickers)
// comes from here; code only places and times it. A part that is not in ui.json is simply not drawn (never replaced
// by a coded box), so new parts only need to be used, and missing ones show up in `missingParts`.
import { useEffect, useState } from "react";
import { ART_BASE } from "../config";

export type Rect = { x: number; y: number; width: number; height: number };
export type UiPart = {
  /** Relative to the art base (e.g. "ui/round-plaque.png"). */
  file: string;
  width: number;
  height: number;
  source?: { file: string; width: number; height: number };
  /** Recessed bar area of a plate, in the part's own pixels, including its dark outline. */
  slot?: Rect;
  /** Width of the rounded ends of a 3-slice fill, in the part's own pixels. */
  caps?: number;
  /** Text area of a plate (name tab), in the part's own pixels, when the drawing says where it is. */
  text?: Rect;
  [k: string]: unknown;
};
export type UiManifest = { version: number; parts: Record<string, UiPart> };

/** Parts the battle stage uses. */
export const STAGE_PARTS = [
  "hp-plate-frame",
  "hp-plate-rival",
  "hp-fill-green",
  "hp-fill-yellow",
  "hp-fill-red",
  "hp-fill-ghost",
  "round-plaque",
  "heart-full",
  "heart-empty",
  "heart-cracked",
  "fx-hit-1",
  "fx-hit-2",
  "fx-hit-3",
  "fx-hit-4",
  "fx-fire",
  "fx-grass",
  "fx-earth",
  "fx-water",
  "sticker-crit",
  "sticker-surge",
  "sticker-attuned",
  "sticker-ko",
  "sticker-victory",
  "sticker-defeat",
] as const;

/** Element effects, by element index (0 Fire, 1 Grass, 2 Earth, 3 Water). */
export const ELEMENT_FX = ["fx-fire", "fx-grass", "fx-earth", "fx-water"] as const;

export function uiPart(ui: UiManifest | null, name: string): UiPart | null {
  return ui?.parts[name] ?? null;
}

export function uiUrl(ui: UiManifest | null, name: string, base = ART_BASE): string | null {
  const p = uiPart(ui, name);
  return p ? `${base}/${p.file}` : null;
}

/** Stage parts the manifest does not have (drawn art still to come). */
export function missingParts(ui: UiManifest, names: readonly string[] = STAGE_PARTS): string[] {
  return names.filter((n) => !ui.parts[n]);
}

/** Every file ui.json references, relative to the art base (used by the asset test). */
export function referencedUiFiles(ui: UiManifest): string[] {
  return Object.values(ui.parts)
    .map((p) => p.file)
    .sort();
}

let cached: Promise<UiManifest> | null = null;
let loaded: UiManifest | null = null;

export function loadUi(): Promise<UiManifest> {
  if (!cached) {
    cached = fetch(`${ART_BASE}/ui/ui.json`).then((r) => {
      if (!r.ok) throw new Error(`ui.json: HTTP ${r.status}`);
      return r.json() as Promise<UiManifest>;
    });
    cached.then(
      (m) => (loaded = m),
      () => (cached = null),
    );
  }
  return cached;
}

/** The UI parts manifest (null until loaded, or when it cannot be read: the stage then draws no UI parts). */
export function useUi(): UiManifest | null {
  const [ui, setUi] = useState<UiManifest | null>(loaded);
  useEffect(() => {
    if (ui) return;
    let live = true;
    loadUi().then(
      (m) => live && setUi(m),
      () => undefined,
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ui;
}
