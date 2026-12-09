// "Expected" range and evolution (rule sections 4 and 5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  expectedRange, compareToExpected, TYPICAL_OPPONENT_ARMOR, battle, evolve, remainingBattles, cardValueX2,
  VALID_SETUPS,
} from '../src/index.js';

test('typical opponent Armor = median Armor of the 489 setups = 4', () => {
  assert.equal(TYPICAL_OPPONENT_ARMOR, 4);
});

test('expected range: core at typical Armor + neutral element + die 0..3, aligned to 2-wide buckets', () => {
  // Power 5: (7 + 5) * T[4] = 12 * 8 >> 4 = 6; + neutral 1 = 7; hits 7..10 -> buckets 3..5 -> "6–11"
  const e = expectedRange({ setup: [5, 5, 2, 4] });
  assert.equal(e.base, 7);
  assert.deepEqual([e.low, e.high], [7, 10]);
  assert.deepEqual(e.buckets, [3, 4, 5]);
  assert.equal(e.label, '6–11');
  assert.deepEqual(e.bucketLabels, ['6–7', '8–9', '10–11']);
  // weak element effect visible (challenger after the battle): element bonus 0
  assert.equal(expectedRange({ setup: [5, 5, 2, 4], effectiveness: 'weak' }).base, 6);
  // both elements public (evolved creatures): derived
  assert.equal(expectedRange({ setup: [5, 5, 2, 4], ownElement: 1, opponentElement: 0 }).parts.relation, 'weak');
  // Radiant: +1 on every hit is public
  assert.equal(expectedRange({ setup: [5, 5, 2, 4], evolution: 'radiant' }).base, 8);
  // explicit opponent Armor
  assert.equal(expectedRange({ setup: [8, 0, 0, 8], opponentArmor: 0 }).parts.core, 15);
});

test('expected range equals the engine hit range when the hidden parts are absent', () => {
  // no attunement (focus misses), arena elsewhere, equal speed, opponent Armor 4 without attunement, neutral
  for (const setup of VALID_SETUPS.filter((s) => s[2] === 4).slice(0, 40)) {
    const exp = expectedRange({ setup });
    for (let die = 0; die < 4; die++) {
      const r = battle({
        challenger: { setup, focus: 0, element: 0, affinity: 1 },
        defender: { setup: [4, 4, 4, 4], focus: 0, element: 2, affinity: 1 },
        arena: 3,
        dice: { hits: [die, 0, die, 0, die, 0], crits: [0, 0, 0], coins: [0, 0] },
      });
      assert.equal(r.bases.challenger[0], exp.base, `${setup}`);
      assert.equal(compareToExpected(exp, r.privateView.hitView[r.firstStriker === 'challenger' ? 0 : 1]), 'inside');
    }
  }
});

test('evolve: classes, form from TRUE element x GUESSED affinity path, what is revealed', () => {
  const radiant = evolve({ element: 0, affinity: 2, guessElement: 0, guessAffinity: 2 });
  assert.equal(radiant.class, 'radiant');
  assert.deepEqual(radiant.form, { element: 0, path: 'attack', name: 'embermoth' });
  assert.deepEqual(radiant.revealed, { element: 0, class: 'radiant', affinity: 2, ruledOutAffinity: null });

  const plain = evolve({ element: 3, affinity: 0, guessElement: 3, guessAffinity: 1 });
  assert.equal(plain.class, 'plain');
  assert.deepEqual(plain.form, { element: 3, path: 'endurance', name: 'shellwhale' }, 'path from the guess (Armor), not the true Power');
  assert.deepEqual(plain.revealed, { element: 3, class: 'plain', affinity: null, ruledOutAffinity: 1 });

  const scarred = evolve({ element: 1, affinity: 3, guessElement: 2, guessAffinity: 3 });
  assert.equal(scarred.class, 'scarred', 'element wrong even with affinity right');
  assert.deepEqual(scarred.form, { element: 1, path: 'endurance', name: 'fungolem' }, 'true element, not the guessed one');
  assert.deepEqual(scarred.revealed, { element: 1, class: 'scarred', affinity: null, ruledOutAffinity: null });

  assert.equal(evolve({ element: 2, affinity: 1, guessElement: 0, guessAffinity: 0 }).form.name, 'quartzram');
  assert.equal(evolve({ element: 1, affinity: 1, guessElement: 1, guessAffinity: 2 }).form.name, 'thornspring');
  assert.equal(evolve({ element: 0, affinity: 1, guessElement: 0, guessAffinity: 3 }).form.name, 'magmaback');
  assert.equal(evolve({ element: 3, affinity: 1, guessElement: 3, guessAffinity: 0 }).form.name, 'riptide');
  assert.equal(evolve({ element: 2, affinity: 1, guessElement: 2, guessAffinity: 1 }).form.name, 'geodillo');
});

test('evolution effects in battle: Radiant +1 hit and permanent attunement, Plain +1 HP, Scarred -4 HP', () => {
  const base = { setup: [4, 4, 4, 4], focus: 0, element: 0, affinity: 3 };
  const opp = { setup: [4, 4, 4, 4], focus: 0, element: 2, affinity: 1 };
  const dice = { hits: [0, 0, 0, 0, 0, 0], crits: [0, 0, 0], coins: [0, 0] };
  const hp = (evolution) => battle({ challenger: { ...base, evolution }, defender: opp, arena: 1, dice }).sides.challenger.hp;
  assert.equal(hp('none'), 50);
  assert.equal(hp('plain'), 51);
  assert.equal(hp('scarred'), 46);
  assert.equal(hp('radiant'), 54, 'Vitality attunement +4 without a matching focus');
  const none = battle({ challenger: base, defender: opp, arena: 1, dice });
  const rad = battle({ challenger: { ...base, evolution: 'radiant' }, defender: opp, arena: 1, dice });
  assert.equal(rad.bases.challenger[0], none.bases.challenger[0] + 1);
});

test('remaining battles and card value (x2 units)', () => {
  assert.equal(remainingBattles(4, 6), 3, 'battle 4 of 6 counts battles 4, 5, 6');
  assert.equal(cardValueX2('radiant', 3), 9, '3 + 0.5 x 3 = 4.5 -> 9');
  assert.equal(remainingBattles(null, 6), 0, 'automatic evolution at end of life');
  assert.equal(cardValueX2('radiant', 0), 6);
  assert.equal(cardValueX2('radiant', 6), 12);
  assert.equal(cardValueX2('plain', 5), 2);
  assert.equal(cardValueX2('scarred', 5), -10);
  assert.equal(cardValueX2('none'), 0);
  assert.equal(cardValueX2('fled'), 0);
});
