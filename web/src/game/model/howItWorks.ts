// "How it works" (components/game/HowItWorks.tsx): the core idea in four drawn steps, readable before the first
// battle. A newcomer sees them as a card in the village (beside "Start your first game", never over it) until it is
// closed once or the player has played; How to play opens with the same four steps. The first game's lessons then
// teach each step at its battle (game/model/tutorial.ts), so the card only names them. Pure: the words, and when the
// village card shows.
import { SETUP_BUDGET } from "@imago/rules";

export type HowStepKey = "hidden" | "setup" | "signs" | "evolve";
export type HowStep = { key: HowStepKey; title: string; line: string };

export const HOW_TITLE = "How it works";

export const HOW_STEPS: HowStep[] = [
  { key: "hidden", title: "Its nature is hidden", line: "Element and affinity are sealed, even from you." },
  { key: "setup", title: "Set up each battle", line: `Spread ${SETUP_BUDGET} points over four stats and pick a focus.` },
  { key: "signs", title: "Read the signs", line: "Hits above “expected” and “Attuned!” point to its nature." },
  { key: "evolve", title: "Call the evolution", line: "Guess element and affinity. Both right: Radiant. Element only: Plain. Wrong element: Scarred." },
];

export const HOW_FOOT = "Your first game teaches each step as you go.";

export type HowCardInput = {
  /** Closed once, How to play opened (it starts with the same steps), or a wallet of this browser has played: kept in this browser. */
  done: boolean;
  /** This browser's own memory shows play (playedHere). */
  playedHere: boolean;
  /** No wallet, a remembered wallet still reconnecting after the load, or a connected one. */
  wallet: "none" | "reconnecting" | "connected";
  /** The connected wallet's creatures (in play and finished); null while they load. */
  creatures: number | null;
  /** Whether the connected wallet's first game is still open; undefined while unknown. */
  firstGameOpen: boolean | undefined;
  /** The village's one call to action leads to the Nest: no creature in play, no battle on its way. */
  ctaToNest: boolean;
};

/**
 * Whether the village shows the card: to a newcomer only. Never once it was closed or the player has played; never
 * while the village leads elsewhere; and with a wallet only once its creatures are known to be none and its first
 * game open (a returning player's card would otherwise flash while the wallet reconnects and its creatures load).
 */
export function howCardShows(i: HowCardInput): boolean {
  if (i.done || i.playedHere || !i.ctaToNest) return false;
  if (i.wallet === "reconnecting") return false;
  if (i.wallet === "connected") return i.creatures === 0 && i.firstGameOpen === true;
  return true;
}

/** What the village knows proves the player has played: the card is then put away for good in this browser. */
export function hasPlayed(i: Pick<HowCardInput, "creatures" | "firstGameOpen">): boolean {
  return (i.creatures ?? 0) > 0 || i.firstGameOpen === false;
}

/** This browser's memory of play (game/localState.ts `seen`): a dismissed lesson, opened notes or card, a watched battle. */
export function playedHere(seen: { notes?: Record<number, number>; cards?: number[]; lessons?: Record<number, number>; watched?: number[] }): boolean {
  return Object.keys(seen.lessons ?? {}).length > 0 || Object.keys(seen.notes ?? {}).length > 0 || (seen.cards ?? []).length > 0 || (seen.watched ?? []).length > 0;
}
