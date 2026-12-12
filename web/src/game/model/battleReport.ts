// The battle report (this one battle: its log, and at its top the setup the player sealed for it) and the career
// notes (every battle of the career side by side, to compare). One pair of names everywhere they appear, so a player
// who wonders "what did I choose?" or "how do my battles compare?" knows which one to open.
import type { SealedSetup } from "../cache";
import { STAT_NAMES } from "../types";

export const LABEL = { report: "Battle report", notes: "Career notes" } as const;

/** Said when this browser does not hold the setup sealed for the battle. */
export const SETUP_MISSING = "Your setup for this battle was sealed in another browser, so it cannot be shown here.";

export type SealedSetupView =
  | { kind: "setup"; stats: { stat: number; name: string; value: number }[]; focus: { stat: number; name: string } }
  | { kind: "missing"; text: string };

/** The setup the player sealed for the battle (this browser's own copy); only the challenger sealed one here. */
export function sealedSetupView(role: "challenger" | "defender" | "spectator", setup: SealedSetup | null): SealedSetupView | null {
  if (role !== "challenger") return null;
  const ok = !!setup && setup.stats.length === STAT_NAMES.length && setup.stats.every((v) => Number.isInteger(v)) && STAT_NAMES[setup.focus] !== undefined;
  if (!ok) return { kind: "missing", text: SETUP_MISSING };
  return {
    kind: "setup",
    stats: setup.stats.map((value, stat) => ({ stat, name: STAT_NAMES[stat]!, value })),
    focus: { stat: setup.focus, name: STAT_NAMES[setup.focus]! },
  };
}

/** How many battles the after-battle panel points out the career notes for. */
export const NOTES_HINT_TIMES = 2;
export const NOTES_HINT = "Your career notes keep this battle next to your earlier ones, to compare.";

/** Whether the after-battle panel points out the career notes for this battle, and the battles it was shown for. */
export function notesHint(shown: readonly number[], battleId: number): { show: boolean; shown: number[] } {
  if (shown.includes(battleId)) return { show: true, shown: [...shown] };
  if (shown.length >= NOTES_HINT_TIMES) return { show: false, shown: [...shown] };
  return { show: true, shown: [...shown, battleId] };
}
