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
