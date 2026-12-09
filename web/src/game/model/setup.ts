// Setup of one battle: four stats sharing a 16-point budget and a focus. Every rule number comes from @imago/rules.
// The stat rails can only produce in-range values, and the submit path refuses anything the rule calls invalid, so
// an honest player can never seal an invalid setup (an invalid setup "pops" the creature on-chain).
import { FOCUS_COUNT, isValidSetup, SETUP_BUDGET, STAT_MAX } from "@imago/rules";
import { GameError } from "../gameError";

export type Stats = [number, number, number, number];

export const BUDGET = SETUP_BUDGET;
export const MAX_STAT = STAT_MAX;
export const FOCUS_OPTIONS = FOCUS_COUNT;

export const DEFAULT_STATS: Stats = [4, 4, 4, 4];

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** Points still free. */
export const pointsLeft = (stats: readonly number[]) => BUDGET - sum(stats);

/** Highest value stat `i` can take with the others unchanged. */
export function maxFor(stats: readonly number[], i: number): number {
  const others = sum(stats) - (stats[i] ?? 0);
  return Math.max(0, Math.min(MAX_STAT, BUDGET - others));
}

/** Sets one stat, clamped to [0, min(8, points left for it)] and rounded to an integer. */
export function setStat(stats: Stats, i: number, value: number): Stats {
  const v = Number.isFinite(value) ? Math.round(value) : 0;
  const next = [...stats] as Stats;
  next[i] = Math.max(0, Math.min(maxFor(stats, i), v));
  return next;
}

/** Plain-language reasons why a setup cannot be sealed yet (empty = ready). */
export function setupProblems(stats: readonly number[], focus: number): string[] {
  const out: string[] = [];
  const left = pointsLeft(stats);
  if (left > 0) out.push(`Spread ${left} more point${left === 1 ? "" : "s"}.`);
  if (left < 0) out.push(`Remove ${-left} point${left === -1 ? "" : "s"}.`);
  if (stats.some((s) => !Number.isInteger(s) || s < 0 || s > MAX_STAT)) out.push(`Each stat must be between 0 and ${MAX_STAT}.`);
  if (!Number.isInteger(focus) || focus < 0 || focus >= FOCUS_OPTIONS) out.push("Pick a focus.");
  return out;
}

/**
 * The only way a setup leaves the screen: [Power, Armor, Speed, Vitality, focus] ready to encrypt.
 * Refuses (throws) anything that is not plain integers in range AND accepted by the rule's isValidSetup.
 */
export function sealSetup(stats: readonly number[], focus: number): number[] {
  const inRange = stats.length === 4 && stats.every((s) => Number.isInteger(s) && s >= 0 && s <= MAX_STAT);
  const focusOk = Number.isInteger(focus) && focus >= 0 && focus < FOCUS_OPTIONS;
  if (!inRange || !focusOk || !isValidSetup([...stats], focus)) throw new GameError("InvalidSetup");
  return [...stats, focus];
}
