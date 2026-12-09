// First-game plumbing for ImagoGameTestable: a game with a first-game stock (and optionally pool seeds) of known
// natures and setups, a first-game hatch with known natures for the creature and its two tutorial seeds, and a
// scripted first-game career that follows the @imago/rules career model battle by battle.
import assert from "node:assert/strict";
import { deployGame, guessesFor, MODE, NO_EVOLVE, parseEvents, SEED_KIND, type GameDriver } from "./game.js";
import { chooseSetup, type Nature, type Seed } from "./scripted.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { newCareer, applyBattle, autoEvolve, TUTORIAL_SEEDS } from "../../../packages/rules/src/index.js";

export type Cls = "radiant" | "plain" | "scarred";
/** One own battle: wanted result; `evolve` attaches an evolution; `auto` (battle 6 only) the end-of-life guesses. */
export type Step = { won: boolean; evolve?: Cls; auto?: Cls };

/** Stock seeds: middling setups, so that a scripted win and a scripted loss both exist for every arena. */
export const STOCK: Seed[] = [
  { element: 0, affinity: 0, setup: [6, 2, 6, 2], focus: 0 },
  { element: 1, affinity: 2, setup: [5, 3, 5, 3], focus: 2 },
  { element: 2, affinity: 1, setup: [4, 6, 2, 4], focus: 1 },
  { element: 3, affinity: 3, setup: [4, 4, 2, 6], focus: 3 },
  { element: 0, affinity: 2, setup: [6, 2, 6, 2], focus: 2 },
  { element: 1, affinity: 0, setup: [5, 3, 5, 3], focus: 0 },
];

export const TUTORIAL_NATURES: [Seed, Seed] = [
  { element: 1, affinity: 3, setup: [4, 4, 4, 4], focus: 2, seedWeakening: { ...TUTORIAL_SEEDS[0].weakening } },
  { element: 3, affinity: 2, setup: [4, 4, 4, 4], focus: 2, seedWeakening: { ...TUTORIAL_SEEDS[1].weakening } },
];

/** Test-only game with `stock` first-game stock seeds and `pool` pool seeds (known natures), all owned by `seedOwner`. */
export async function firstGameWorld(conn: any, lib: string, seedOwner: any, opts: { stock?: number; pool?: number } = {}) {
  const g = await deployGame(conn, { testable: true, lib });
  const known = new Map<number, Seed>();
  for (let i = 0; i < (opts.stock ?? 4); i++) {
    const s = STOCK[i % STOCK.length];
    await g.queueNature(seedOwner, s.element, s.affinity);
    known.set(await g.hatchSeed(seedOwner, s.setup, s.focus, SEED_KIND.stock), s);
  }
  for (let i = 0; i < (opts.pool ?? 0); i++) {
    const s: Seed = { element: (i + 2) % 4, affinity: (i + 1) % 4, setup: [4, 4, 4, 4], focus: i % 4 };
    await g.queueNature(seedOwner, s.element, s.affinity);
    known.set(await g.hatchSeed(seedOwner, s.setup, s.focus), s);
  }
  return { g, known };
}

/** First-game hatch with known natures (creature, tutorial seed 1, tutorial seed 2) and tutorial focuses. */
export async function hatchFirst(g: GameDriver, player: any, nature: Nature, known: Map<number, Seed>, tutorials = TUTORIAL_NATURES) {
  await g.queueNature(player, nature.element, nature.affinity);
  await g.queueNature(player, tutorials[0].element, tutorials[0].affinity);
  await g.queueFocus(player, tutorials[0].focus);
  await g.queueNature(player, tutorials[1].element, tutorials[1].affinity);
  await g.queueFocus(player, tutorials[1].focus);
  const { id, receipt } = await g.hatch(player, MODE.firstGame);
  known.set(id + 1, tutorials[0]);
  known.set(id + 2, tutorials[1]);
  const kinds = parseEvents(g.game, receipt, "SeedKind").map((e: any) => [Number(e.args.id), Number(e.args.kind), Number(e.args.player)]);
  assert.deepEqual(kinds, [[id + 1, SEED_KIND.tutorial1, id], [id + 2, SEED_KIND.tutorial2, id]], "two tutorial seeds minted for it");
  return { id, receipt };
}

/**
 * Plays a first-game script battle by battle (settlement attached to the next battle, as the browser does) and
 * checks the on-chain career against the @imago/rules model after each settlement. The last battle stays unsettled.
 */
export async function playFirst(
  g: GameDriver,
  known: Map<number, Seed>,
  player: any,
  id: number,
  nature: Nature,
  script: Step[],
  from?: { model: any; cls: string },
) {
  let model = from?.model ?? newCareer("firstGame");
  let cls = from?.cls ?? "none";
  const first = model.battlesPlayed;
  const battles: number[] = [];
  const receipts: any[] = [];
  for (const [k, step] of script.entries()) {
    const c = await g.creature(id);
    const opp = known.get(c.opponent);
    if (!opp) throw new Error(`opponent ${c.opponent} unknown`);
    const s = chooseSetup(step.won, { ...nature, evo: step.evolve ?? cls }, opp, c.arena);
    await g.queueDice(player, s.dice);
    let req = NO_EVOLVE;
    if (step.evolve) req = guessesFor(nature.element, nature.affinity, step.evolve);
    if (step.auto) req = { ...guessesFor(nature.element, nature.affinity, step.auto), evolve: false };
    const { battleId, receipt } = await g.battle(player, id, s.setup, s.focus, req);
    battles.push(battleId);
    receipts.push(receipt);
    if (first + k > 0) {
      const on = await g.creature(id);
      assert.deepEqual([on.wins, on.hearts], [model.wins, model.hearts], `after battle ${first + k}: wins, hearts`);
    }
    model = applyBattle(model, { won: step.won, evolution: step.evolve });
    if (step.evolve) cls = step.evolve;
    const auto = script[script.length - 1].auto;
    if (model.status === "awaitingAutoEvolution" && auto) model = autoEvolve(model, auto);
  }
  return { model, cls, battles, receipts };
}
