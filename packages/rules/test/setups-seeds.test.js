// Valid setups and the tutorial seed claims (rule sections 2, 9, 11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VALID_SETUPS, SETUP_BUDGET, STAT_MAX, isValidSetup, TUTORIAL_SEEDS, tutorialSeedSide, battle } from '../src/index.js';
import { SETUPS, profile, winPair, bonusPairs } from '../reference/huy-cekirdek.mjs';
import { REF_RULE } from './helpers/reference.js';

test('489 valid setups: budget 16, every stat 0..8', () => {
  assert.equal(VALID_SETUPS.length, 489);
  assert.equal(SETUP_BUDGET, 16);
  assert.equal(STAT_MAX, 8);
  let count = 0;
  for (let p = 0; p <= 16; p++) for (let a = 0; a <= 16; a++) for (let s = 0; s <= 16; s++) for (let v = 0; v <= 16; v++) {
    if (isValidSetup([p, a, s, v], 0)) count++;
  }
  assert.equal(count, 489, 'brute force over 0..16^4 agrees');
  for (const s of VALID_SETUPS) assert.ok(isValidSetup(s, 3));
  assert.equal(isValidSetup([4, 4, 4, 4], 4), false, 'focus 4 is invalid');
  assert.equal(isValidSetup([9, 7, 0, 0], 0), false, 'stat 9 is invalid');
  assert.equal(isValidSetup([200, 72, 0, 0], 0), false, '8-bit sum wraps to 16 but stats > 8');
  assert.equal(isValidSetup([8, 7, 0, 0], 0), false, 'sum 15');
});

// The reference's exact win probability (winPair, no sampling), computed like reference/huy-tohum.mjs worst():
// player = challenger with any of the 489 setups, focus matched with probability 1/4 (random focus), seed =
// defender 4-4-4-4 with random nature and focus; element and arena pairs from bonusPairs.
function seedWinRates(mod) {
  const rule = REF_RULE;
  const pairs = bonusPairs(rule);
  const out = [0, 0];
  const states = [[0, 1 / 16], [1, 1 / 16], [2, 1 / 16], [3, 1 / 16], [4, 0.75]];
  const seedStates = states.map(([st, w]) => ({ prof: profile([4, 4, 4, 4], st, rule, mod), w }));
  return SETUPS.map((s) => {
    let acc = 0;
    for (const [st, w] of states) {
      const me = profile(s, st, rule, null);
      for (const o of seedStates) for (const bp of pairs) {
        winPair(rule, me, o.prof, bp.bA, bp.bB, out, bp.rA);
        acc += w * o.w * bp.w * out[1];
      }
    }
    return acc;
  });
}

test('tutorial seeds: setup 4-4-4-4, weakenings -7/-26 and -5/-18', () => {
  assert.deepEqual(TUTORIAL_SEEDS.map((s) => [s.battle, [...s.setup], s.weakening.hit, s.weakening.hp]), [
    [1, [4, 4, 4, 4], -7, -26],
    [2, [4, 4, 4, 4], -5, -18],
  ]);
  const side = tutorialSeedSide(2, { element: 1, affinity: 3, focus: 0 });
  assert.deepEqual(side.seedWeakening, { hit: -5, hp: -18 });
  const r = battle({ challenger: { setup: [4, 4, 4, 4], focus: 0, element: 0, affinity: 1 }, defender: side, arena: 2, dice: { hits: [0, 0, 0, 0, 0, 0], crits: [15, 15, 15], coins: [0, 0] } });
  assert.equal(r.sides.defender.hp, 50 - 18, 'seed HP 38 + 12 - 18');
});

test('seed claims (exact win probability of the reference): seed 1 worst >= 99%, seed 2 worst = 89.8%', () => {
  assert.equal(SETUPS.length, 489);
  const worst = (mod) => {
    const ps = seedWinRates(mod);
    const min = Math.min(...ps);
    return { min, setup: SETUPS[ps.indexOf(min)].join('-'), mean: ps.reduce((a, b) => a + b, 0) / ps.length };
  };
  const s1 = worst(TUTORIAL_SEEDS[0].weakening);
  const s2 = worst(TUTORIAL_SEEDS[1].weakening);
  console.log(`# seed 1: worst ${(100 * s1.min).toFixed(2)}% (${s1.setup}), mean ${(100 * s1.mean).toFixed(2)}%`);
  console.log(`# seed 2: worst ${(100 * s2.min).toFixed(2)}% (${s2.setup}), mean ${(100 * s2.mean).toFixed(2)}%`);
  assert.ok(s1.min >= 0.99, 'first seed: worst setup wins at least 99%');
  assert.equal(s1.setup, '8-0-0-8', 'first seed: worst setup as in the rule');
  assert.ok(Math.abs(s2.min - 0.898) < 0.0005, 'second seed: worst setup 89.8%');
  assert.ok(s2.mean >= 0.99, 'second seed: mean above 99%');
});
