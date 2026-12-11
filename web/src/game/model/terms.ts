// Short explanations of the game's terms, shown where the term appears (hover, focus or tap). Rule numbers come from
// @imago/rules, never from this file. One or two sentences each: these are hints, not the rulebook.
//
// The two element signs are kept apart everywhere (players mixed them up): "Very effective / Not very effective"
// compares YOUR element with the RIVAL's and says nothing about the arena; the arena only matters when it IS your
// element, and then nothing is written on screen: your hits simply land about RULE.arena above "expected".
import { DIE_SIDES, MODES, RULE, TYPICAL_OPPONENT_ARMOR } from "@imago/rules";

export type TermKey = "surge" | "crit" | "expected" | "focus" | "attuned" | "hearts" | "heartsFirst" | "protected" | "arena" | "effectiveness" | "flee";

const free = MODES.free;
const firstGame = MODES.firstGame;

/**
 * The hearts rule of a first game, in one line (How to play, the hearts hint). A first game never flees: a hunchling
 * still unevolved at the end evolves with the guesses of its last battle, even with no hearts left.
 */
export const FIRST_GAME_HEARTS_LINE = `Battles 1–${firstGame.protectedBattles} are protected. From battle ${firstGame.protectedBattles + 1}, a loss cracks a heart. In your first game the hunchling never runs away: it always evolves by the end.`;
/**
 * Why one side strikes first, for the battle notes (your notes are of battles you started, so the rival is the
 * defender): the effective Speed decides it for the whole battle.
 */
export const FIRST_STRIKE_LINE = `Who strikes first comes from Speed: the creature with more Speed strikes first in every round (a Speed focus that matches the affinity adds +${RULE.fB[2]}). On equal Speed the defender, your rival, strikes first.`;
/** The hearts rule of free play, in one line: here an unevolved hunchling with no hearts left flees. */
export const FREE_PLAY_HEARTS_LINE = `Battles 1–${free.protectedBattles} are protected; after that a loss costs a heart. A hunchling that runs out of hearts before it evolves flees: its career ends with an empty card. An evolved creature never flees.`;

/** The hearts hint to show for a creature of this mode. */
export const heartsTerm = (mode: string): TermKey => (mode === "firstGame" ? "heartsFirst" : "hearts");
const dieMax = DIE_SIDES - 1;

export const TERMS: Record<TermKey, { title: string; text: string }> = {
  surge: {
    title: "Surge",
    text: `When one creature is ${RULE.atilimT} or more Speed ahead, its first hit of the battle gets +${RULE.atilimX}.`,
  },
  crit: {
    title: "Critical hit",
    text: "Only the faster creature can crit: that hit counts one and a half times. The bigger its Speed lead, the likelier a crit.",
  },
  expected: {
    title: "Expected",
    text: `What your hits would be against a typical rival (Armor ${TYPICAL_OPPONENT_ARMOR}), before any hidden bonus. Every hit also carries a hidden die of 0–${dieMax}, so compare across battles, not one hit.`,
  },
  focus: {
    title: "Focus",
    text: "Each battle you focus one stat. If it is your hunchling's hidden affinity, that stat gets a bonus for the battle. Nobody tells you whether it matched.",
  },
  attuned: {
    title: "Attuned!",
    text: "Appears only on your screen, in about half of the battles where your focus matched the hidden affinity. It never appears when the focus missed: it is the one certain sign.",
  },
  hearts: {
    title: "Hearts",
    text: `Free play: ${FREE_PLAY_HEARTS_LINE}`,
  },
  heartsFirst: {
    title: "Hearts",
    text: FIRST_GAME_HEARTS_LINE,
  },
  protected: {
    title: "Protected battles",
    text: `The first ${free.protectedBattles} battles of a career are protected: losing them costs no heart.`,
  },
  arena: {
    title: "Arena",
    text: `Each battle is fought in one of four arenas, one per element. Only when the arena IS your element does it matter: every hit of yours lands about ${RULE.arena} above “expected”, and nothing on screen says so. The effectiveness words never refer to the arena.`,
  },
  effectiveness: {
    title: "Effectiveness",
    text: "“Very effective” or “Not very effective” compares YOUR element with the RIVAL's element. It says nothing about the arena. It shows only on your own hits.",
  },
  flee: {
    title: "Flee (free play)",
    text: "In free play, an unevolved hunchling with no hearts left flees: the career ends at once and its card is worth 0. A first game never ends that way.",
  },
};

/** Affinity signs: what to watch for each of the four stats (index = stat). */
export const AFFINITY_SIGNS: { stat: string; sign: string }[] = [
  { stat: "Power", sign: "Your hits land above “expected” when you focused Power." },
  { stat: "Armor", sign: "The hits you take are low when you focused Armor." },
  { stat: "Speed", sign: "You strike first when you did not expect to, or you get Surge or crits, when you focused Speed." },
  { stat: "HP", sign: "Your HP bar drops later than you expected when you focused HP." },
];

/**
 * Shown under the focus picker for the focus just picked (index = stat): how that affinity's trace is read. Same
 * facts as AFFINITY_SIGNS (a matched focus gives that stat its attunement bonus for the battle).
 */
export const FOCUS_FEEDBACK: string[] = [
  "If Power is your affinity, your hits land above the expected range.",
  "If Armor is your affinity, the hits you take are lower.",
  "If Speed is your affinity, you strike first when you did not expect to, and Surge or crits appear.",
  "If HP is your affinity, your HP bar drops later than you would expect.",
];

/** The constant reminder next to the focus feedback. */
export const ATTUNED_REMINDER = "“Attuned!” is the only certain sign: it shows in about half of the battles where the focus matched.";

/** Element signs: two separate rules, never one about the other. */
export const ELEMENT_SIGNS: string[] = [
  "“Very effective” / “Not very effective” compares YOUR element with the RIVAL's element. It says nothing about the arena.",
  `The arena matters only when it IS your element: then every hit of yours lands about ${RULE.arena} above “expected”, and nothing is written on screen.`,
];

/** The element wheel: each element is very effective against the next one (index = element: Fire, Grass, Earth, Water). */
export const ELEMENT_WHEEL = "Fire > Grass > Earth > Water > Fire";
export const WHEEL_HINT =
  "Against an evolved rival you can see its element: “Very effective” means you are the element just before it on the wheel, “Not very effective” the one just after it, no word means one of the other two.";

/**
 * What one effectiveness word says about your own element, given the rival's visible element (wheel order 0 Fire,
 * 1 Grass, 2 Earth, 3 Water; each beats the next): the elements you can still be.
 */
export function elementsFromEffect(rivalElement: number, effect: "superior" | "neutral" | "weak"): number[] {
  const r = ((rivalElement % 4) + 4) % 4;
  if (effect === "superior") return [(r + 3) % 4];
  if (effect === "weak") return [(r + 1) % 4];
  return [r, (r + 2) % 4];
}

/** Why one battle is not enough. */
export const READING_CAVEATS: string[] = [
  `“Attuned!” is the only certain sign for the affinity, and it shows in about half of the battles where the focus matched.`,
  `Every hit carries a hidden die of 0–${dieMax}, so one battle is never enough: compare several.`,
];
