// "Expected" hit range shown before (and beside) a battle: "expected 6–11 · you hit 14–15".
//
// Definition (rule section 4 + design doc "beklenen / vurduğun" line; only information the owner has):
//   expected base = ((7 + setup Power) * T[typical opponent Armor]) >> 4
//                 + element bonus of the VISIBLE element effect (neutral when not known)
//                 + public evolution hit bonus (Radiant +1)
//   expected hits = base + die, die = 0..3  ->  [base, base + 3]
//   shown range   = the same 2-wide buckets as the private view: from 2*(low >> 1) to 2*(high >> 1) + 1.
//
// Left out on purpose, because the owner cannot know them before the battle:
//   - attunement (the owner does not know the hidden affinity; "Attuned!" tells it afterwards, half the time);
//   - the arena bonus (the owner does not know the own element);
//   - speed bonuses and crits (the opponent's setup is sealed);
//   - the opponent's real Armor: replaced by a typical value, by default the median Armor of the 489 valid
//     setups (4), overridable with `opponentArmor`.
// The gap between "expected" and "you hit" is what lets the owner read attunement, arena (= own element) and speed.
import { RULE, VALID_SETUPS, DIE_SIDES } from './rule.js';
import { coreDmg, rel } from '../reference/huy-cekirdek.mjs';
import { evolutionEffect } from './battle.js';
import { bucketLabel } from './view.js';

const armors = VALID_SETUPS.map((s) => s[1]).sort((a, b) => a - b);
/** Median Armor points of the 489 valid setups (the default "typical opponent Armor"). */
export const TYPICAL_OPPONENT_ARMOR = armors[(armors.length - 1) >> 1];

const REL_OF = { superior: 0, neutral: 1, weak: 2 };

/**
 * @param {{
 *   setup: number[],                                  // own [Power, Armor, Speed, Vitality]
 *   evolution?: import('./battle.js').EvolutionClass, // own public evolution class
 *   effectiveness?: 'superior' | 'neutral' | 'weak',  // visible own element effect, if known
 *   ownElement?: number, opponentElement?: number,    // both public (evolved creatures): effect is derived
 *   opponentArmor?: number                            // assumed opponent Armor (default: typical)
 * }} input
 */
export function expectedRange({ setup, evolution = 'none', effectiveness, ownElement, opponentElement, opponentArmor = TYPICAL_OPPONENT_ARMOR }) {
  let relation = 'neutral';
  let effectKnown = false;
  if (effectiveness) { relation = effectiveness; effectKnown = true; }
  else if (ownElement != null && opponentElement != null) {
    relation = ['superior', 'neutral', 'weak'][rel(ownElement, opponentElement)];
    effectKnown = true;
  }
  const core = coreDmg(RULE, setup[0], opponentArmor);
  const elementBonus = RULE.elem[REL_OF[relation]];
  const evolutionBonus = evolutionEffect(evolution).hit;
  const base = Math.max(0, core + elementBonus + evolutionBonus);
  const low = base;
  const high = base + DIE_SIDES - 1;
  const bucketLow = low >> 1;
  const bucketHigh = high >> 1;
  const buckets = [];
  for (let b = bucketLow; b <= bucketHigh; b++) buckets.push(b);
  return {
    base,
    low,
    high,
    buckets,
    label: `${2 * bucketLow}–${2 * bucketHigh + 1}`,
    bucketLabels: buckets.map(bucketLabel),
    parts: { core, elementBonus, evolutionBonus, opponentArmor, relation, effectKnown },
  };
}

/** Whether an observed hit bucket lies above, inside or below the expected buckets. */
export function compareToExpected(/** @type {ReturnType<typeof expectedRange>} */ expected, /** @type {number} */ hitBucket) {
  if (hitBucket > expected.buckets[expected.buckets.length - 1]) return 'above';
  if (hitBucket < expected.buckets[0]) return 'below';
  return 'inside';
}
