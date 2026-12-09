// The frozen rule as a single object. Every battle number comes from the two genes files of the reference,
// through the reference's own `toRule` (never `ruleV2()`, which is an older rule). Nothing here depends on Node:
// the JSON files are imported as modules, so the same code runs in Node, in Hardhat tests and in a Vite build.
import genes from '../reference/genler/huy-kural-genler.json' with { type: 'json' };
import evolutionGenes from '../reference/genler/huy-kural-evrim.json' with { type: 'json' };
import { toRule } from '../reference/huy-genler.mjs';
import { setupsFor, armorTable } from '../reference/huy-cekirdek.mjs';

/**
 * Battle rule object, exactly `toRule(huy-kural-genler.json)`. Treat as read-only. Not frozen: the reference's
 * functions keep private caches on the rule object (`_T`, `_procs`, ...).
 */
export const RULE = toRule(genes);

/** Evolution genes (`huy-kural-evrim.json`): effects of each class and card values. */
export const EVOLUTION_GENES = Object.freeze(evolutionGenes);

/** Index names. Element 0 Fire, 1 Grass, 2 Earth, 3 Water; stat/affinity 0 Power, 1 Armor, 2 Speed, 3 Vitality. */
export const ELEMENTS = Object.freeze(['fire', 'grass', 'earth', 'water']);
export const STATS = Object.freeze(['power', 'armor', 'speed', 'vitality']);

/** The 489 valid setups [Power, Armor, Speed, Vitality], enumerated by the reference (`setupsFor()`). */
export const VALID_SETUPS = Object.freeze(setupsFor().map((s) => Object.freeze(s)));

/** Setup budget and per-stat maximum, read off the reference enumeration (16 and 8). */
export const SETUP_BUDGET = VALID_SETUPS[0].reduce((a, b) => a + b, 0);
export const STAT_MAX = Math.max(...VALID_SETUPS.flat());
/** Number of focus values (0..3). */
export const FOCUS_COUNT = STATS.length;

/** Largest effective Armor a valid setup can reach (8 + attunement 3 = 11); the table's "11+" column. */
export const MAX_EFFECTIVE_ARMOR = STAT_MAX + RULE.fB[1];

const ARMOR_TABLE = Object.freeze(armorTable(RULE.armorC));

/**
 * Armor multiplier T for an effective Armor value (rule section 2 table: 16, 13, 11, 9, 8, 7, 6, 6, 5, 5, 5, 4).
 * Values above 11 use the "11+" column, as the contract does for any (also wrapped, invalid) input.
 * @param {number} effectiveArmor
 */
export function armorMultiplier(effectiveArmor) {
  return ARMOR_TABLE[Math.min(effectiveArmor, MAX_EFFECTIVE_ARMOR)];
}

/** Number of rounds and dice per battle. */
export const ROUNDS = RULE.rounds;
export const DIE_SIDES = 1 << RULE.dieBits;

// The engine implements exactly the frozen rule's shape. Refuse to run on anything else, so a genes edit that
// switches on a mechanism the engine does not model fails loudly instead of silently diverging.
const SHAPE = {
  rounds: 3, armorMode: 'table', focusMode: true, fPpts: true, endMode: 'abs',
  ecP: 0, egP: 0, spOnce: 0, cbX: 0, speedLin: 0,
};
for (const [k, v] of Object.entries(SHAPE)) {
  if (RULE[k] !== v) throw new Error(`@imago/rules: rule field ${k} = ${RULE[k]}, engine supports only ${v}`);
}
if (RULE.affQ.some((x) => x !== 0) || RULE.affF.some((x) => x !== 0)) {
  throw new Error('@imago/rules: legacy affinity multiplier is not part of the frozen rule');
}
