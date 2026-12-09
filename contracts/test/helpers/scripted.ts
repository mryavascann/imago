// Scripted battles for ImagoGameTestable: valid setups chosen with the @imago/rules engine so that a battle has
// the wanted result for the pre-selected opponent and arena, plus a fresh game with three valid seeds.
import type { GameDriver } from "./game.js";
import { deployGame, NO_EVOLVE } from "./game.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { battle as engineBattle, VALID_SETUPS } from "../../../packages/rules/src/index.js";

export type Nature = { element: number; affinity: number };
export type Seed = Nature & { setup: number[]; focus: number; seedWeakening?: { hit: number; hp: number } };

export const DICE = { hit: [1, 2, 1, 2, 1, 2], crit: [9, 9, 9], coin: [1, 0] };
/** Dice tried in order when looking for a setup with the wanted result. */
export const DICE_OPTIONS = [
  DICE,
  { hit: [3, 0, 3, 0, 3, 0], crit: [0, 0, 0], coin: [1, 1] },
  { hit: [0, 3, 0, 3, 0, 3], crit: [15, 15, 15], coin: [0, 1] },
  { hit: [0, 3, 0, 3, 0, 3], crit: [0, 0, 0], coin: [0, 0] },
];
export const SEED_SETUP = [4, 4, 4, 4];
export const SEED_NATURES: Nature[] = [
  { element: 1, affinity: 2 },
  { element: 2, affinity: 0 },
  { element: 3, affinity: 3 },
];

/** A valid setup + focus that wins (or loses) against the given defender with the given arena and dice. */
export function chooseSetup(want: boolean, me: Nature & { evo: string }, opp: Seed & { evo?: string }, arena: number) {
  for (const dice of DICE_OPTIONS) for (const setup of VALID_SETUPS as number[][]) {
    for (let focus = 0; focus < 4; focus++) {
      const r = engineBattle({
        challenger: { setup, focus, element: me.element, affinity: me.affinity, evolution: me.evo },
        defender: {
          setup: opp.setup, focus: opp.focus, element: opp.element, affinity: opp.affinity, evolution: opp.evo ?? "none",
          ...(opp.seedWeakening ? { seedWeakening: opp.seedWeakening } : {}),
        },
        arena,
        dice: { hits: dice.hit, crits: dice.crit, coins: dice.coin },
      });
      if (r.challengerWins === want) return { setup: [...setup], focus, dice };
    }
  }
  throw new Error(`no valid setup ${want ? "wins" : "loses"} here`);
}


/** Fresh game with three valid seeds (known natures) owned by `seedOwner`. */
export async function freshGame(conn: any, lib: string, seedOwner: any): Promise<{ g: GameDriver; seeds: Map<number, Seed> }> {
  const g = await deployGame(conn, { testable: true, lib });
  const seeds = new Map<number, Seed>();
  for (const [i, n] of SEED_NATURES.entries()) {
    await g.queueNature(seedOwner, n.element, n.affinity);
    const id = await g.hatchSeed(seedOwner, SEED_SETUP, i);
    seeds.set(id, { ...n, setup: SEED_SETUP, focus: i });
  }
  return { g, seeds };
}


/**
 * One scripted battle: reads the pre-selected opponent and arena, picks a valid setup (and dice) with the wanted
 * result, queues the dice and battles (settling the previous battle in the same transaction).
 * `known` maps creature ids to their nature, sealed setup and evolution class.
 */
export async function scriptedBattle(
  g: GameDriver,
  known: Map<number, Seed & { evo?: string }>,
  player: any,
  id: number,
  me: Nature & { evo: string },
  want: boolean,
  req = NO_EVOLVE,
) {
  const c = await g.creature(id);
  const opp = known.get(c.opponent);
  if (!opp) throw new Error(`opponent ${c.opponent} is not scripted`);
  const s = chooseSetup(want, me, opp, c.arena);
  await g.queueDice(player, s.dice);
  const r = await g.battle(player, id, s.setup, s.focus, req);
  if (Number((await g.game.getBattle(r.battleId)).defender) !== c.opponent) throw new Error("fought another opponent than shown");
  return { ...r, setup: s.setup, focus: s.focus, opponent: c.opponent };
}
