// Types for the part of @imago/rules (plain ESM JS with JSDoc, packages/rules) that the web app uses.
// Declared here so the web typecheck does not parse the rules package's JS sources.
declare module "@imago/rules" {
  export type EvolutionClass = "none" | "radiant" | "plain" | "scarred";
  export type Effectiveness = "superior" | "neutral" | "weak";
  export type Side = {
    /** [Power, Armor, Speed, Vitality] setup points. */
    setup: number[];
    /** 0..3 */
    focus: number;
    /** 0 Fire, 1 Grass, 2 Earth, 3 Water */
    element: number;
    /** 0 Power, 1 Armor, 2 Speed, 3 Vitality */
    affinity: number;
    evolution?: EvolutionClass;
    seedWeakening?: { hit: number; hp: number };
  };
  export type Dice = { hits: number[]; crits: number[]; coins: number[] };
  export type PrivateView = {
    hitView: number[];
    flags: number;
    barsA: number;
    barsB: number;
    extraA: number;
    attunedShownB: number;
  };
  export type BattleResult = {
    valid: { challenger: boolean; defender: boolean };
    relation: Effectiveness;
    firstStriker: "challenger" | "defender";
    surge: boolean;
    hits: { challenger: (number | null)[]; defender: (number | null)[] };
    crits: { challenger: boolean[]; defender: boolean[] };
    strikeHits: number[];
    strikeCount: number;
    hpLeft: { challenger: number; defender: number };
    fainted: { challenger: boolean; defender: boolean };
    koRound: number;
    /** Challenger's effective Speed minus the defender's. */
    speedDiff: number;
    challengerWins: boolean;
    winner: "challenger" | "defender";
    privateView: PrivateView;
    [key: string]: unknown;
  };
  export function battle(input: { challenger: Side; defender: Side; arena: number; dice: Dice }): BattleResult;
  export function isValidSetup(setup: number[], focus: number): boolean;

  /** The frozen rule object (read-only). Only the fields the web app explains on screen are declared. */
  export const RULE: {
    /** Speed lead that triggers Surge, and Surge's bonus on the faster side's first hit. */
    readonly atilimT: number;
    readonly atilimX: number;
    /** Speed lead that adds `roundX` to every hit of the faster side. */
    readonly roundT: number;
    readonly roundX: number;
    /** Bonus on every hit of a creature whose element matches the arena. */
    readonly arena: number;
    /** Attunement bonus per focus [Power, Armor, Speed, Vitality]. */
    readonly fB: readonly number[];
  };
  export const DIE_SIDES: number;
  export function evolutionEffect(evolution: EvolutionClass): { hit: number; hp: number; attunementPermanent: boolean };
  export const TUTORIAL_SEEDS: readonly { battle: number; setup: readonly number[]; weakening: { hit: number; hp: number } }[];
  export function tutorialSeedSide(battle: 1 | 2, nature: { element: number; affinity: number; focus: number }): Side;

  export const ELEMENTS: readonly string[];
  export const STATS: readonly string[];
  export const VALID_SETUPS: readonly (readonly number[])[];
  export const SETUP_BUDGET: number;
  export const STAT_MAX: number;
  export const FOCUS_COUNT: number;

  export type RoundView = {
    round: number;
    challengerStruck: boolean;
    defenderStruck: boolean;
    iStruck: boolean;
    wasStruck: boolean;
    myHit: { bucket: number; label: string; crit: boolean };
    receivedHit: { bucket: number; label: string; crit: boolean };
    bar: BarLevel;
  };
  export type BarLevel = "fainted" | "belowQuarter" | "halfToQuarter" | "aboveHalf";
  export type OwnerView = {
    role: "challenger" | "defender";
    challengerFirst: boolean;
    surge: boolean;
    strikes: number;
    rounds: RoundView[];
    bars: number[];
    attunedShown: boolean;
    effectiveness?: Effectiveness;
    effectivenessText?: string | null;
  };
  export function viewFor(view: PrivateView, role: "challenger" | "defender"): OwnerView;
  export function bucketOf(hit: number): number;
  export function bucketLabel(bucket: number): string;
  export function decodeFlags(flags: number): { challengerFirst: boolean; surge: boolean; crits: boolean[]; strikes: number };
  export function decodeBars(bars: number): { levels: number[]; names: BarLevel[] };
  export const BAR_LEVELS: readonly BarLevel[];
  export const EFFECTIVENESS_TEXT: Readonly<Record<Effectiveness, string | null>>;

  export type ExpectedRange = {
    base: number;
    low: number;
    high: number;
    buckets: number[];
    label: string;
    bucketLabels: string[];
    parts: { core: number; elementBonus: number; evolutionBonus: number; opponentArmor: number; relation: Effectiveness; effectKnown: boolean };
  };
  export function expectedRange(input: {
    setup: number[];
    evolution?: EvolutionClass;
    effectiveness?: Effectiveness;
    ownElement?: number;
    opponentElement?: number;
    opponentArmor?: number;
  }): ExpectedRange;
  export function compareToExpected(expected: ExpectedRange, hitBucket: number): "above" | "inside" | "below";
  export const TYPICAL_OPPONENT_ARMOR: number;

  export const PATH_OF_AFFINITY: readonly ("attack" | "endurance")[];
  export const FORMS: readonly Readonly<Record<"attack" | "endurance", string>>[];
  export const HATCHLING: string;
  export function evolve(input: { element: number; affinity: number; guessElement: number; guessAffinity: number }): {
    class: Exclude<EvolutionClass, "none">;
    form: { element: number; path: "attack" | "endurance"; name: string };
    revealed: { element: number; class: EvolutionClass; affinity: number | null; ruledOutAffinity: number | null };
  };
  export function cardValueX2(evolutionClass: EvolutionClass | "fled", remaining?: number): number;
  export function remainingBattles(evolutionBattle: number | null, lifespan: number): number;

  export type Mode = "firstGame" | "free" | "ranked";
  export type CareerStatus = "active" | "awaitingAutoEvolution" | "fled" | "retired" | "popped";
  export type Career = {
    mode: Mode;
    battlesPlayed: number;
    wins: number;
    hearts: number;
    evolution: null | { class: EvolutionClass; battle: number | null; remaining: number };
    status: CareerStatus;
  };
  export type GateStatus = {
    open: boolean;
    reason: "open" | "careerOver" | "alreadyEvolved" | "deadlinePassed" | "needsWins";
    winsNeeded: number;
    nextBattle: number;
    deadline: number | null;
  };
  export const LIFESPAN: number;
  export const MODES: Readonly<
    Record<Mode, { hearts: number; protectedBattles: number; gateWins: number; gateOpensAfterBattle: number | null; evolutionDeadline: number | null; autoEvolve: boolean }>
  >;
  export function newCareer(mode: Mode): Career;
  export function isProtected(mode: Mode, battle: number): boolean;
  export function gateStatus(c: Career): GateStatus;
  export function lastEvolutionBattle(mode: Mode): number;
  export function applyBattle(c: Career, battle: { won: boolean; evolution?: EvolutionClass; valid?: boolean }): Career;
  export function careerCardX2(c: Career): number;
  export function careerScoreX2(c: Career): number;
}
