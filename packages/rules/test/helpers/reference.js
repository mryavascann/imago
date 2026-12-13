// Runs the frozen reference (`reference/core.mjs`, its logic never edited) on one battle with explicit dice, using
// the same dice injection as `reference/example-battle.mjs`. The rule object is built here independently of src/.
import { profile, fightSample, rel, rng } from '../../reference/core.mjs';
import { toRule } from '../../reference/genes.mjs';
import genes from '../../reference/genes/rule-genes.json' with { type: 'json' };
import evo from '../../reference/genes/evolution-genes.json' with { type: 'json' };

export const REF_RULE = toRule(genes);
export const REF_EVO = evo;
export const seededRng = rng;

/** Reference `mod` for a side: evolution effect plus tutorial-seed weakening. */
export function modOf(side) {
  const e = side.evolution ?? 'none';
  const fx = e === 'radiant' ? evo.shiny : e === 'plain' ? evo.ord : e === 'scarred' ? evo.wound : null;
  const w = side.seedWeakening;
  if (!fx && !w) return null;
  return { hit: (fx?.hit ?? 0) + (w?.hit ?? 0), hp: (fx?.hp ?? 0) + (w?.hp ?? 0) };
}

/** Reference profile: `aff` = affinity when attuned (focus matched, or Radiant), else 4. */
export function refProfile(side) {
  const attuned = side.focus === side.affinity || ((side.evolution ?? 'none') === 'radiant' && evo.shinyFocusPermanent);
  return profile(side.setup, attuned ? side.affinity : 4, REF_RULE, modOf(side));
}

/**
 * @param {{ challenger: any, defender: any, arena: number, dice: { hits: number[], crits: number[] } }} x
 */
export function referenceFight({ challenger, defender, arena, dice }) {
  const R = REF_RULE;
  const pa = refProfile(challenger);
  const pb = refProfile(defender);
  const rA = rel(challenger.element, defender.element);
  const bonA = R.elem[rA] + (arena === challenger.element ? R.arena : 0);
  const bonB = R.elem[2 - rA] + (arena === defender.element ? R.arena : 0);
  const D = 1 << R.dieBits;
  const dS = pa.S - pb.S;
  // fightSample draw order per round: A die, [A crit if A faster], B die, [B crit if B faster]
  const seq = [];
  for (let r = 0; r < R.rounds; r++) {
    seq.push((dice.hits[2 * r] + 0.5) / D);
    if (R.spNum && dS > 0) seq.push(dice.crits[r] / 16 + 1e-9);
    seq.push((dice.hits[2 * r + 1] + 0.5) / D);
    if (R.spNum && dS < 0) seq.push(dice.crits[r] / 16 + 1e-9);
  }
  let i = 0;
  const f = fightSample(R, pa, pb, bonA, bonB, false, () => seq[i++], rA);
  return { ...f, pa, pb, rA, bonA, bonB };
}
