// Types for the part of @imago/rules (plain ESM JS with JSDoc, packages/rules) that the web app uses.
// Declared here so the web typecheck does not parse the rules package's JS sources.
declare module "@imago/rules" {
  export type EvolutionClass = "none" | "radiant" | "plain" | "scarred";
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
  export type BattleResult = {
    valid: { challenger: boolean; defender: boolean };
    relation: "superior" | "neutral" | "weak";
    hpLeft: { challenger: number; defender: number };
    fainted: { challenger: boolean; defender: boolean };
    koRound: number;
    challengerWins: boolean;
    winner: "challenger" | "defender";
    privateView: unknown;
    [key: string]: unknown;
  };
  export function battle(input: { challenger: Side; defender: Side; arena: number; dice: Dice }): BattleResult;
  export function isValidSetup(setup: number[], focus: number): boolean;
}
