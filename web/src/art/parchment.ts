// The parchment sheet that in-between information flies in on (components/game/Parchment.tsx). Pure: which sheet to
// show, where its clean writing area is, and the text size that fits. The drawn sheets (`parchment`, landscape about
// 3:2, and `parchment-portrait`, about 3:4, optionally with a `safe` box) take over as soon as they are in ui.json;
// until then a CSS stand-in of the same proportions shows. `parchment-seal` is drawn on top when it exists.
import type { UiManifest } from "./ui";

/** The parchment's drawn parts (planned; none is required, each has a fallback). */
export const PARCHMENT_PARTS = ["parchment", "parchment-portrait", "parchment-seal"] as const;

/** Insets of the writing area from each edge of the sheet, as fractions of the sheet's width (left/right) or height (top/bottom). */
export type Insets = { left: number; top: number; right: number; bottom: number };

/** Writing area when the drawing gives none: 11 % from the left and right, 14 % from the top and bottom. */
export const DEFAULT_SAFE: Insets = { left: 0.11, top: 0.14, right: 0.11, bottom: 0.14 };

/** Width / height of the stand-in, the proportions the drawn sheets are ordered at. */
export const STAND_IN_ASPECT = { landscape: 3 / 2, portrait: 3 / 4 } as const;

export type Sheet = {
  /** The drawn part, or null for the CSS stand-in. */
  part: string | null;
  /** Width / height of the sheet. */
  aspect: number;
  insets: Insets;
  portrait: boolean;
};

const frac = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * The writing area of a drawn sheet. `safe` is the box [left, top, right, bottom] as fractions of the drawing, its
 * edges measured from the top-left corner (right > left). If it is clearly given as insets from each edge instead
 * (right < left), it is read that way. Anything else is ignored: the default padding applies.
 */
export function safeInsets(safe: unknown): Insets {
  if (!Array.isArray(safe) || safe.length !== 4 || !safe.every(frac)) return DEFAULT_SAFE;
  const [l, t, r, b] = safe as [number, number, number, number];
  if (r > l && b > t) return { left: l, top: t, right: 1 - r, bottom: 1 - b };
  if (l + r < 1 && t + b < 1 && r < l) return { left: l, top: t, right: r, bottom: b };
  return DEFAULT_SAFE;
}

/**
 * The sheet for this screen: the drawn portrait sheet on portrait phones, the drawn landscape sheet elsewhere, each at
 * the drawing's own proportions. A drawing is never squeezed into the other orientation: without the matching sheet,
 * the stand-in shows.
 */
export function pickSheet(ui: UiManifest | null, portrait: boolean): Sheet {
  const name = portrait ? "parchment-portrait" : "parchment";
  const p = ui?.parts[name];
  if (p && p.width > 0 && p.height > 0) return { part: name, aspect: p.width / p.height, insets: safeInsets(p.safe), portrait };
  return { part: null, aspect: portrait ? STAND_IN_ASPECT.portrait : STAND_IN_ASPECT.landscape, insets: DEFAULT_SAFE, portrait };
}

const pct = (f: number) => `${Math.round(f * 10000) / 100}%`;

/** The writing area as CSS `top/right/bottom/left` of an absolutely placed box inside the sheet. */
export function insetsToCss(i: Insets): { top: string; right: string; bottom: string; left: string } {
  return { top: pct(i.top), right: pct(i.right), bottom: pct(i.bottom), left: pct(i.left) };
}

/**
 * The largest text size in [min, max] (px, half-pixel steps) for which `fits` holds; `min` when none does. Binary
 * search, so a re-fit costs a handful of layouts.
 */
export function fitFont(min: number, max: number, fits: (px: number) => boolean): number {
  let lo = Math.round(min * 2);
  let hi = Math.round(max * 2);
  if (fits(hi / 2)) return hi / 2;
  let best = lo;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid / 2)) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best / 2;
}
