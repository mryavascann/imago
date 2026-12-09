// Short explanations of the game's terms, shown where the term appears (hover, focus or tap). Rule numbers come from
// @imago/rules, never from this file. One or two sentences each: these are hints, not the rulebook.
//
// The arena is explained without ever saying it helped: the player reads that from "expected" vs what they hit.
import { DIE_SIDES, MODES, RULE, TYPICAL_OPPONENT_ARMOR } from "@imago/rules";

export type TermKey = "surge" | "crit" | "expected" | "focus" | "attuned" | "hearts" | "protected" | "arena" | "effectiveness" | "flee";

const free = MODES.free;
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
    text: `A lost battle costs a heart. A hunchling that runs out of hearts before it evolves flees: its career ends with an empty card. An evolved creature never flees.`,
  },
  protected: {
    title: "Protected battles",
    text: `Battles 1–${free.protectedBattles} are protected: losing them costs no heart.`,
  },
  arena: {
    title: "Arena",
    text: "Each battle is fought in one of four arenas, one per element. A creature fighting in its own element's arena hits harder there. Nothing on screen says so.",
  },
  effectiveness: {
    title: "Effectiveness",
    text: "“Very effective” or “Not very effective” describes your element against the rival's. It shows only on your own hits, so it is a clue to your element.",
  },
  flee: {
    title: "Flee",
    text: "An unevolved hunchling with no hearts left flees: the career ends at once and its card is worth 0.",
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

/** Element signs. */
export const ELEMENT_SIGNS: string[] = [
  "“Very effective” or “Not very effective” on your own hits tells you how your element fares against the rival's.",
  "Hits far above “expected” in one arena, battle after battle, mean that arena is your element.",
];

/** Why one battle is not enough. */
export const READING_CAVEATS: string[] = [
  `“Attuned!” is the only certain sign for the affinity, and it shows in about half of the battles where the focus matched.`,
  `Every hit carries a hidden die of 0–${dieMax}, so one battle is never enough: compare several.`,
];
