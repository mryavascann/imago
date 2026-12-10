// Paging for the paged panels (How to play): which page, from the address and the arrow keys. Pure.

/** A page index within 0 … total-1 (whole numbers; anything odd is the first page). */
export function clampPage(i: number, total: number): number {
  if (!Number.isFinite(i) || total <= 0) return 0;
  return Math.min(Math.max(Math.floor(i), 0), total - 1);
}

/** The page of a 1-based `?step=` value. */
export function pageFromParam(raw: string | null, total: number): number {
  const n = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(n) ? clampPage(n - 1, total) : 0;
}

type KeyLike = { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; target?: { tagName?: string; isContentEditable?: boolean } | null };

/** -1 / +1 for the left / right arrow; 0 for anything else, with a modifier, or while typing in a field. */
export function pageKeyStep(e: KeyLike): -1 | 0 | 1 {
  if (e.altKey || e.ctrlKey || e.metaKey) return 0;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? ""))) return 0;
  return e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
}
