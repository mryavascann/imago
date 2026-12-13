// "Why did I win / lose?": one line after the last round, from what the owner saw (the script) and the public
// winner. The rival's HP is never shown; the line still states the rule (no faint: more HP left wins, a tie goes
// to the defender). Invalid ("popped") setups have their own lines.
import type { Role, Step } from "./script";

export type Outcome = {
  /** Win or loss of the side whose screen this is. */
  won: boolean;
  headline: string;
  reason: string;
  kind: "koByMe" | "koOnMe" | "points" | "tie" | "invalidMe" | "invalidRival";
};

/** The line shown after a battle without the "Attuned!" sticker. */
export const NO_ATTUNED_LINE = "No 'Attuned!' this time. It shows only half the time even when your focus is right.";

/**
 * The result-area line about "Attuned!": after a battle in which the sticker did not appear, always the same
 * sentence, whether the focus matched or not (it must not leak anything). A Radiant creature never sees "Attuned!"
 * (its attunement is permanent), so it never gets the line either. Null when nothing is to be said.
 */
export function attunedNote(steps: readonly Step[], look: "plain" | "radiant" | "scarred"): string | null {
  if (look === "radiant") return null;
  return steps.some((s) => s.kind === "attuned") ? null : NO_ATTUNED_LINE;
}

/**
 * Where a first-game result stands for the other clue: "now" (battles 2–6: the own hits show next to “expected”),
 * "next" (battle 1: “expected” comes with battle 2, Arena.tsx).
 */
export type ClueWhen = "now" | "next";

/** How to read what the result shows (never a count, never a hint about the hidden nature). */
export const CLUE_HOW = "The other clue is “expected”: compare each hit you land with it, battle after battle.";
/** Battle 1 of the first game shows no “expected” yet. */
export const CLUE_NEXT = "The other clue comes next battle: each hit you land will show next to “expected”.";

/**
 * Whether a result gets the other clue, and which one: the owner's first game only (the tutorial's flow), as the
 * challenger; never free play, ranked play, a defence or a replay. Owner decision, 13 December 2026.
 */
export function clueFor(o: { firstGame: boolean; battleNo: number; role: Role | "spectator" }): ClueWhen | undefined {
  if (!o.firstGame || o.role !== "challenger") return undefined;
  return o.battleNo < 2 ? "next" : "now";
}

/**
 * The line after NO_ATTUNED_LINE in a first game: how to read the other clue (the gap between “expected” and what
 * you hit, which the rules engine leaves to read attunement, arena and speed). It explains what is on the screen and
 * adds nothing to it: no count, no verdict. Null wherever NO_ATTUNED_LINE is not said, and on a screen that shows no
 * “expected” outside battle 1 (a setup sealed in another browser: nothing to compare there).
 */
export function otherClue(steps: readonly Step[], look: "plain" | "radiant" | "scarred", when: ClueWhen): string | null {
  if (attunedNote(steps, look) === null) return null;
  const shown = steps.some((s) => s.kind === "strike" && s.by === "me" && !!s.expected);
  if (shown) return CLUE_HOW;
  return when === "next" ? CLUE_NEXT : null;
}

/**
 * @param steps the owner's script (faints come from it)
 * @param won whether this owner's side won (public)
 * @param role challenger or defender (a tie goes to the defender)
 * @param valid validity of each side's sealed setup, when known (public after settlement)
 * @param hpLeft exact HP left of both sides: only the engine knows it (dev pages, verification); lets the line say
 *               "tie" instead of "the rival had more or the same"
 */
export function outcomeOf({
  steps,
  won,
  role,
  valid = { me: true, rival: true },
  hpLeft,
}: {
  steps: Step[];
  won: boolean;
  role: Role;
  valid?: { me: boolean; rival: boolean };
  hpLeft?: { me: number; rival: number };
}): Outcome {
  const headline =
    role === "challenger" ? (won ? "You won!" : "You lost.") : won ? "Your creature defended and won." : "Your creature defended and lost.";
  if (!valid.me) return { won, headline, kind: "invalidMe", reason: "Your sealed setup broke the rules, so this battle counts as lost and your creature is popped." };
  if (!valid.rival) return { won, headline, kind: "invalidRival", reason: "The rival's sealed setup broke the rules, so you win whatever the hits were." };

  const faint = steps.find((s): s is Extract<Step, { kind: "faint" }> => s.kind === "faint");
  if (faint?.who === "rival" || (hpLeft && hpLeft.rival <= 0)) return { won, headline, kind: "koByMe", reason: "You knocked the rival out." };
  if (faint?.who === "me" || (hpLeft && hpLeft.me <= 0)) return { won, headline, kind: "koOnMe", reason: "Your creature was knocked out." };

  // Nobody fainted on screen. One case stays open for the owner: when the very last strike of the battle was their
  // own, it may have knocked the rival out (the rival has no bar, so its faint is not shown).
  const iAmDefender = role === "defender";
  const strikes = steps.filter((s): s is Extract<Step, { kind: "strike" }> => s.kind === "strike");
  const lastWasMine = strikes.length === 6 && strikes[5]!.by === "me";
  if (won && lastWasMine && !hpLeft)
    return {
      won,
      headline,
      kind: "points",
      reason: "After three rounds the creature with more HP left wins — you had more (your last hit may even have knocked the rival out).",
    };
  if (hpLeft && hpLeft.me === hpLeft.rival)
    return {
      won,
      headline,
      kind: "tie",
      reason: `Nobody fainted and both had the same HP left: a tie goes to the defender — ${iAmDefender ? "that was you" : "the rival"}.`,
    };
  if (won)
    return {
      won,
      headline,
      kind: "points",
      reason: `Nobody fainted: the creature with more HP left wins — you had more${iAmDefender ? " (a tie would also have gone to you, the defender)" : ""}.`,
    };
  return {
    won,
    headline,
    kind: "points",
    reason: `Nobody fainted: the creature with more HP left wins — the rival had more${iAmDefender || hpLeft ? "" : " (or the same: a tie goes to the defender)"}.`,
  };
}
