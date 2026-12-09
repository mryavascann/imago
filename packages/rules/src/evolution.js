// Evolution (rule section 5): class from two public guesses, evolved form, what becomes public, card value.
import { EVOLUTION_GENES } from './rule.js';

/** Path group of a guessed affinity: Power or Speed -> attack path; Armor or Vitality -> endurance path. */
export const PATH_OF_AFFINITY = Object.freeze(['attack', 'endurance', 'attack', 'endurance']);

/** Evolved form names, element x path group (index: element 0 Fire, 1 Grass, 2 Earth, 3 Water). */
export const FORMS = Object.freeze([
  Object.freeze({ attack: 'embermoth', endurance: 'magmaback' }),
  Object.freeze({ attack: 'thornspring', endurance: 'fungolem' }),
  Object.freeze({ attack: 'quartzram', endurance: 'geodillo' }),
  Object.freeze({ attack: 'riptide', endurance: 'shellwhale' }),
]);

/** The unevolved form. */
export const HATCHLING = 'hunchling';

/**
 * Evolution result for a creature's true nature and the player's two public guesses.
 *   Radiant: element and affinity right. Plain: element right, affinity wrong. Scarred: element wrong (whatever
 *   the affinity guess). Form = TRUE element x path group of the GUESSED affinity (all three classes).
 * @param {{ element: number, affinity: number, guessElement: number, guessAffinity: number }} input
 */
export function evolve({ element, affinity, guessElement, guessAffinity }) {
  const elementRight = guessElement === element;
  const affinityRight = guessAffinity === affinity;
  /** @type {import('./battle.js').EvolutionClass} */
  const evolutionClass = !elementRight ? 'scarred' : affinityRight ? 'radiant' : 'plain';
  const path = PATH_OF_AFFINITY[guessAffinity];
  return {
    class: evolutionClass,
    form: { element, path, name: FORMS[element][path] },
    revealed: {
      element, // the true element becomes public (it is part of the form)
      class: evolutionClass,
      // affinity: public only when guessed right (Radiant); a wrong guess (Plain) only rules that option out.
      // Scarred says nothing about the affinity guess (the class does not encode it).
      affinity: evolutionClass === 'radiant' ? affinity : null,
      ruledOutAffinity: evolutionClass === 'plain' ? guessAffinity : null,
    },
  };
}

/**
 * "Remaining battles" for the Radiant card value: battles left until the end of life, COUNTING the battle the
 * evolution was attached to. Evolution attached to battle 4 of 6 -> 3. Automatic evolution at end of life -> 0.
 * @param {number} evolutionBattle 1-based battle number the evolution was attached to (or null for automatic)
 * @param {number} lifespan
 */
export function remainingBattles(evolutionBattle, lifespan) {
  if (evolutionBattle == null) return 0;
  return lifespan - evolutionBattle + 1;
}

/**
 * Card value in x2 units (all career scores are kept doubled so they stay integers):
 * Radiant 2*(3 + 0.5*remaining), Plain 2*1, Scarred 2*(-5), not evolved / fled 0.
 * @param {import('./battle.js').EvolutionClass | 'fled'} evolutionClass
 * @param {number} remaining
 */
export function cardValueX2(evolutionClass, remaining = 0) {
  const c = EVOLUTION_GENES.card;
  if (evolutionClass === 'radiant') return 2 * c.shiny + 2 * EVOLUTION_GENES.cardRem * remaining;
  if (evolutionClass === 'plain') return 2 * c.ord;
  if (evolutionClass === 'scarred') return 2 * c.wound;
  return 0;
}
