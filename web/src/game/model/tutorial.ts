// First-game tutorial: content only. Six lessons, one per battle, each opens ONE new element of the game; plus the
// three-frame intro shown while the encryption library loads, and the nature step right after the hatch (one press
// of the real “Decrypt my nature”). The first-game flow attaches these to its screens
// later (the `highlight` id names the control the lesson rings); /dev/tutorial plays them with engine battles.
// Rule numbers come from @imago/rules (first-game mode).
import { evolutionEffect, lastEvolutionBattle, LIFESPAN, MODES, RULE } from "@imago/rules";
import { ELEMENT_WHEEL } from "./terms";
import type { Scenario } from "./sim";

const FIRST = MODES.firstGame;

/** Controls a lesson can point at. Screens wrap the matching control in a highlight. */
export type TutorialControl = "stats" | "focus" | "expected" | "arena" | "gate" | "evolve" | "nature" | "signs" | "retire";

/** One or two sentences. */
export type Lines = [string] | [string, string];

export type Lesson = {
  battle: number;
  title: string;
  before: Lines;
  highlight: TutorialControl;
  after: Lines;
  /** A control to point at after the battle (battle 1: "Decrypt my nature"). */
  afterHighlight?: TutorialControl;
  /** Battle 1: the tutorial picks the focus and hides the focus picker. */
  focusHidden?: boolean;
  /** A suggested setup [Power, Armor, Speed, HP]; the player may change it. */
  suggestedSetup?: [number, number, number, number];
  /** How /dev/tutorial generates this lesson's battle. */
  devScenario: Partial<Scenario>;
};

const radiant = evolutionEffect("radiant");
const plain = evolutionEffect("plain");
const scarred = evolutionEffect("scarred");
const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);

export const LESSONS: Lesson[] = [
  {
    battle: 1,
    title: "Your first battle",
    before: [
      "This rival is a weakened training creature: you will not lose this one.",
      "Spread 16 points over the four stats (we suggest a start) and seal them; this time the tutorial picks your focus.",
    ],
    highlight: "stats",
    focusHidden: true,
    suggestedSetup: [6, 3, 4, 3],
    after: [
      "Now press “Decrypt my nature”: the refusal you get is a real permission error.",
      "Nobody can decrypt your hunchling's nature, not even you; you will read it from the signs of your battles.",
    ],
    afterHighlight: "nature",
    devScenario: { rival: "tutorial1", end: "koRival3" },
  },
  {
    battle: 2,
    title: "Focus and “Attuned!”",
    before: [
      "Your hunchling leans toward one hidden stat, its affinity.",
      "Pick a focus: if it matches, that stat gets stronger, and about half the time your screen says “Attuned!”.",
    ],
    highlight: "focus",
    after: [
      "“Attuned!” only ever appears when the focus matched, so note it down.",
      "No “Attuned!” proves nothing yet: it shows in about half of the matching battles.",
    ],
    devScenario: { rival: "tutorial2", attuned: "yes" },
  },
  {
    battle: 3,
    title: "Expected vs. what you hit",
    before: [
      "Each of your hits now shows next to “expected”: what it would be against a typical rival.",
      "Hits above expected point to something hidden working for you.",
    ],
    highlight: "expected",
    after: [
      `“Very effective” or “Not very effective” compares YOUR element with the RIVAL's (${ELEMENT_WHEEL}). It says nothing about the arena.`,
      "Your career notes keep every battle's signs side by side, so you can compare.",
    ],
    afterHighlight: "signs",
    devScenario: { relation: "superior", end: "winPoints" },
  },
  {
    battle: 4,
    title: "Arenas and the evolution gate",
    before: [
      `Each battle is fought in one of four arenas, one per element. The arena matters only when it IS your element: then every hit of yours lands about ${RULE.arena} above expected, and nothing on screen says so.`,
      `Evolution opens after ${FIRST.gateWins} wins, or after battle ${FIRST.gateOpensAfterBattle ?? FIRST.gateWins} in your first game.`,
    ],
    highlight: "arena",
    after: [
      `Hits about ${RULE.arena} above expected in one arena, battle after battle, mean that arena is your element. “Very effective” is a different sign: it is about the rival, never the arena.`,
      "The gate is open now: evolve in any battle once you are confident.",
    ],
    afterHighlight: "gate",
    devScenario: { arenaMine: "yes", end: "winPoints" },
  },
  {
    battle: 5,
    title: "Evolve with two guesses",
    before: [
      "Visit the Lab: read your signs and arm evolution with two guesses, the element and the affinity. They are sealed with this battle.",
      "Both right: Radiant. Element right, affinity wrong: Plain. Element wrong: Scarred.",
    ],
    highlight: "evolve",
    after: [
      `Radiant keeps the focus bonus for good and adds ${signed(radiant.hit)} to every hit; Plain adds ${signed(plain.hp)} HP; Scarred takes ${signed(scarred.hp)} HP.`,
      "Once a creature evolves, its element and class are public; the affinity stays sealed unless the guess was right.",
    ],
    devScenario: { evolution: "radiant", end: "winPoints" },
  },
  {
    battle: LIFESPAN,
    title: "Last battle, retirement and “6/6 verified”",
    before: [
      "This is your last battle. Afterwards your creature retires: its nature and every sealed setup become public.",
    ],
    highlight: "retire",
    after: [
      `Your browser then recomputes all ${LIFESPAN} battles from the public values: “${LIFESPAN}/${LIFESPAN} verified” means every result follows the rules.`,
      "No game server decided anything: the encrypted contract did, and you can check it.",
    ],
    devScenario: { end: "koRival3" },
  },
];

export function lessonFor(battleNo: number): Lesson | null {
  return LESSONS.find((l) => l.battle === battleNo) ?? null;
}

/**
 * Whether the "before the battle" lesson opens as a sheet on Setup: once per creature and battle (`seen` is the
 * persisted dismissal), for the owner, and never over a transaction in progress (`busy`: a battle or permit being
 * signed or sent).
 */
export function lessonSheetOpen(o: { lesson: Lesson | null; careerOver: boolean; isOwner: boolean; seen: boolean; busy: boolean }): boolean {
  return !!o.lesson && !o.careerOver && o.isOwner && !o.seen && !o.busy;
}

/**
 * The step right after the hatch, before the first lesson: the player presses the real “Decrypt my nature” once and
 * reads the relayer's real refusal (NatureButton's own answer). One sheet; it never blocks the first battle: Skip at
 * once, Next as soon as the relayer answered, the attempt failed, or the answer takes longer than NATURE_STEP_SLOW_MS.
 */
export const NATURE_STEP = {
  eyebrow: "It hatched",
  title: "Try to read its nature",
  line: "Its element and affinity are sealed. Press “Decrypt my nature” once and see who may read them.",
  slow: "The relayer is slow right now. Go on: the button stays on your creature's plate in the Nest.",
  next: "Next",
  skip: "Skip",
  more: "Show the relayer's full answer",
  less: "Hide the relayer's full answer",
} as const;

/** The step's proof line under the refusal: the relayer's error code, its full answer folded away behind NATURE_STEP.more. */
export function relayerProof(message: string | undefined): string {
  return `Relayer answer: ${message && /\bNOT_ENTITLED\b/.test(message) ? "NOT_ENTITLED" : "not entitled"}`;
}

/** Lesson 1 after the battle, for a player whose nature step showed the real refusal: it refers back instead of asking again. */
export const NATURE_SEEN_AFTER = "You saw it before this battle: the relayer's refusal is a real permission error.";

/**
 * The lesson card shown after its battle. Lesson 1 asks for a press of “Decrypt my nature”; when the nature step
 * already showed the refusal (`refusalSeen`, kept per creature), its first line refers back to it and the button is
 * not ringed. Every other case: the lesson as it is.
 */
export function lessonAfter(lesson: Lesson, refusalSeen: boolean): Lesson {
  if (lesson.battle !== 1 || !refusalSeen) return lesson;
  const [, rest] = lesson.after;
  return { ...lesson, after: rest === undefined ? [NATURE_SEEN_AFTER] : [NATURE_SEEN_AFTER, rest], afterHighlight: undefined };
}

/** How long the step waits for the relayer's answer before it offers Next anyway. */
export const NATURE_STEP_SLOW_MS = 15_000;

/** What the nature step offers: Skip until something happened, then Next (with a line when the relayer is slow). */
export function natureStepActions(s: { asked: boolean; answer: "not-entitled" | "error" | "decrypted" | null; waitedMs: number }): { next: boolean; skip: boolean; slow: boolean } {
  const slow = s.asked && s.answer === null && s.waitedMs >= NATURE_STEP_SLOW_MS;
  const next = s.answer !== null || slow;
  return { next, skip: !next, slow };
}

/**
 * Which sheet opens on Setup: in a first game's battle 1 the nature step first (right after the hatch), then the
 * lesson; later battles their lesson only. Once each per creature (`natureSeen`, `lessonSeen`), with the lesson
 * sheet's guards; a player who already closed the first lesson never gets the step afterwards.
 */
export function setupSheet(o: { lesson: Lesson | null; careerOver: boolean; isOwner: boolean; busy: boolean; lessonSeen: boolean; natureSeen: boolean }): "nature" | "lesson" | null {
  if (!lessonSheetOpen({ lesson: o.lesson, careerOver: o.careerOver, isOwner: o.isOwner, seen: o.lessonSeen, busy: o.busy })) return null;
  return o.lesson?.battle === 1 && !o.natureSeen ? "nature" : "lesson";
}

/**
 * Whether a control on Setup is ringed: the lesson's own control, and the one the previous lesson pointed at after its
 * battle. Independent of the sheet: the ring stays after the sheet is closed, so the player finds what it talked about.
 */
export function lessonRings(lesson: Lesson | null, prev: Lesson | null, k: TutorialControl): boolean {
  return lesson?.highlight === k || prev?.afterHighlight === k;
}

/** The intro: three frames, skippable, shown while the encryption library loads. */
export const INTRO_FRAMES: { title: string; text: string; art: "silhouette" | "hatchling" | "sealed" }[] = [
  { title: "You found an egg", text: "Something inside is moving.", art: "silhouette" },
  { title: "It hatches", text: "A hunchling: no color yet, no hint of what it will become.", art: "hatchling" },
  { title: "Nobody knows its nature", text: "Not even you. Its element and affinity are sealed by encryption from the moment it hatches.", art: "sealed" },
];

/** Exposed for the first-game flow: the last battle that can carry evolution in the first game. */
export const FIRST_GAME_LAST_EVOLUTION_BATTLE = lastEvolutionBattle("firstGame");
