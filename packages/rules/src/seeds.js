// Tutorial seed opponents of the first game (rule sections 9 and 11). Both use setup 4-4-4-4; their nature and
// focus are random. Weakening is applied like an evolution effect (reference `profile(..., mod)`): `hit` on every
// hit (the per-round hit base is clamped at 0), `hp` on HP.
//   battle 1: every hit -7, HP -26
//   battle 2: every hit -5, HP -18 (decision; the section 11 table row "-3 / -10" is the rejected proposal)

export const TUTORIAL_SEEDS = Object.freeze([
  Object.freeze({ battle: 1, setup: Object.freeze([4, 4, 4, 4]), weakening: Object.freeze({ hit: -7, hp: -26 }) }),
  Object.freeze({ battle: 2, setup: Object.freeze([4, 4, 4, 4]), weakening: Object.freeze({ hit: -5, hp: -18 }) }),
]);

/**
 * Seed kinds as the contract stores them (`getCreature(id).seedKind`, `SeedKind` event):
 * pool seed, first-game stock seed, tutorial seed of first-game battle 1 / battle 2, rival minted by the contract
 * for a first-game battle 3-6 when the stock had no eligible seed.
 */
export const SEED_KINDS = Object.freeze({ pool: 0, stock: 1, tutorial1: 2, tutorial2: 3, minted: 4 });

/**
 * Setups of a contract-minted first-game rival (contract `BattleLib.mintedSetup`): the entry is chosen under
 * encryption, index = b0 + 2 b1 + 4 b2 from three random bits; nature and focus are random. All valid, no weakening.
 * [Power, Armor, Speed, Vitality].
 */
export const MINTED_RIVAL_SETUPS = Object.freeze([
  Object.freeze([1, 6, 1, 8]), Object.freeze([2, 6, 0, 8]), Object.freeze([4, 4, 4, 4]), Object.freeze([5, 3, 4, 4]),
  Object.freeze([6, 0, 6, 4]), Object.freeze([3, 5, 2, 6]), Object.freeze([2, 4, 2, 8]), Object.freeze([4, 6, 2, 4]),
]);

/**
 * Battle side of a contract-minted rival (as defender) for a table index.
 * @param {{ index: number, element: number, affinity: number, focus: number }} x
 * @returns {import('./battle.js').Side}
 */
export function mintedRivalSide({ index, element, affinity, focus }) {
  const setup = MINTED_RIVAL_SETUPS[index];
  if (!setup) throw new Error(`no minted rival setup ${index}`);
  return { setup: [...setup], focus, element, affinity, evolution: 'none' };
}

/**
 * Weakening of a seed kind: the tutorial seeds' `{ hit, hp }`, `null` for pool and stock seeds.
 * @param {number} seedKind
 * @returns {{ hit: number, hp: number } | null}
 */
export function tutorialWeakening(seedKind) {
  if (seedKind === SEED_KINDS.tutorial1) return { ...TUTORIAL_SEEDS[0].weakening };
  if (seedKind === SEED_KINDS.tutorial2) return { ...TUTORIAL_SEEDS[1].weakening };
  return null;
}

/**
 * Battle side of a tutorial seed (as defender) for first-game battle 1 or 2.
 * @param {1 | 2} battle
 * @param {{ element: number, affinity: number, focus: number }} nature random nature and focus of the seed
 * @returns {import('./battle.js').Side}
 */
export function tutorialSeedSide(battle, { element, affinity, focus }) {
  const s = TUTORIAL_SEEDS.find((x) => x.battle === battle);
  if (!s) throw new Error(`no tutorial seed for battle ${battle}`);
  return { setup: [...s.setup], focus, element, affinity, evolution: 'none', seedWeakening: { ...s.weakening } };
}

/**
 * Engine input of one battle from published cleartexts (the contract's `CreaturePublished` / `BattlePublished`
 * events) and public battle data (`BattleFought`: arena; evolution class per side from `EvolutionSettled` and the
 * battle's `evolved` / `defenderEvolved` flags; the defender's seed kind). The watch page recomputes a battle with
 * `battle(publishedBattleInput(...))` and compares the winner and views.
 * @param {{
 *   arena: number,
 *   challenger: { nature: { element: number, affinity: number }, setup: number[], evolution: import('./battle.js').EvolutionClass },
 *   defender: { nature: { element: number, affinity: number }, setup: number[], evolution: import('./battle.js').EvolutionClass, seedKind?: number },
 *   dice: number[]
 * }} x setup = [Power, Armor, Speed, Vitality, focus]; dice = hit x6, crit x3, coin x2
 */
export function publishedBattleInput({ arena, challenger, defender, dice }) {
  const side = (/** @type {any} */ x) => ({
    setup: x.setup.slice(0, 4),
    focus: x.setup[4],
    element: x.nature.element,
    affinity: x.nature.affinity,
    evolution: x.evolution,
  });
  const weak = tutorialWeakening(defender.seedKind ?? SEED_KINDS.pool);
  return {
    challenger: side(challenger),
    defender: weak ? { ...side(defender), seedWeakening: weak } : side(defender),
    arena,
    dice: { hits: dice.slice(0, 6), crits: dice.slice(6, 9), coins: dice.slice(9, 11) },
  };
}
