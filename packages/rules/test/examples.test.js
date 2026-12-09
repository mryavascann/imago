// The three worked battles of the frozen rule (section 10), reproduced field by field by the engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { battle, viewFor, decodeFlags, decodeBars } from '../src/index.js';

// Values copied from the rule text, section 10. Elements: 0 Fire, 1 Grass, 2 Earth, 3 Water.
// Affinities: 0 Power, 1 Armor, 2 Speed, 3 Vitality. In all three, both focuses matched the affinity.
const EXAMPLES = [
  {
    name: 'Example 1: heavy hitter vs Speed-affine, neutral element',
    challenger: { setup: [8, 2, 2, 4], focus: 0, element: 0, affinity: 0 },
    defender: { setup: [4, 2, 8, 2], focus: 2, element: 2, affinity: 2 },
    arena: 1,
    dice: { hits: [2, 3, 1, 0, 0, 2], crits: [5, 12, 1], coins: [1, 0] },
    eff: { challenger: [11, 2, 2, 4, 50], defender: [4, 2, 11, 2, 44] },
    relation: 'neutral',
    bonus: { challenger: 1, defender: 1 },
    speedDiff: -9,
    firstStriker: 'defender',
    critThreshold: 9,
    bases: { challenger: [13, 13, 13], defender: [13, 9, 9] },
    hits: { challenger: [15, 14, 13], defender: [24, 9, 16] },
    crits: { challenger: [false, false, false], defender: [true, false, true] },
    hpLeft: { challenger: 1, defender: 2 },
    koRound: 0,
    winner: 'defender',
  },
  {
    name: "Example 2: armored tank, superior element, challenger's arena",
    challenger: { setup: [2, 6, 0, 8], focus: 1, element: 3, affinity: 1 },
    defender: { setup: [6, 0, 6, 4], focus: 0, element: 0, affinity: 0 },
    arena: 3,
    dice: { hits: [3, 1, 2, 2, 1, 3], crits: [0, 9, 15], coins: [0, 1] },
    eff: { challenger: [2, 9, 0, 8, 58], defender: [9, 0, 6, 4, 50] },
    relation: 'superior',
    bonus: { challenger: 6, defender: 0 },
    speedDiff: -6,
    firstStriker: 'defender',
    critThreshold: 6,
    bases: { challenger: [15, 15, 15], defender: [10, 6, 6] },
    hits: { challenger: [18, 17, 16], defender: [16, 8, 9] },
    crits: { challenger: [false, false, false], defender: [true, false, false] },
    hpLeft: { challenger: 25, defender: 0 },
    koRound: 3,
    winner: 'challenger',
  },
  {
    name: 'Example 3: equal speed (defender strikes first), weak element',
    challenger: { setup: [5, 3, 4, 4], focus: 3, element: 1, affinity: 3 },
    defender: { setup: [5, 3, 4, 4], focus: 3, element: 0, affinity: 3 },
    arena: 2,
    dice: { hits: [0, 0, 3, 3, 2, 1], crits: [0, 0, 0], coins: [1, 1] },
    eff: { challenger: [5, 3, 4, 4, 54], defender: [5, 3, 4, 4, 54] },
    relation: 'weak',
    bonus: { challenger: 0, defender: 1 },
    speedDiff: 0,
    firstStriker: 'defender',
    critThreshold: 0,
    bases: { challenger: [6, 6, 6], defender: [7, 7, 7] },
    hits: { challenger: [6, 9, 8], defender: [7, 10, 8] },
    crits: { challenger: [false, false, false], defender: [false, false, false] },
    hpLeft: { challenger: 29, defender: 31 },
    koRound: 0,
    winner: 'defender',
  },
];

for (const ex of EXAMPLES) {
  test(ex.name, () => {
    const r = battle({ challenger: ex.challenger, defender: ex.defender, arena: ex.arena, dice: ex.dice });
    for (const who of ['challenger', 'defender']) {
      const s = r.sides[who];
      const [P, A, S, H, hp] = ex.eff[who];
      assert.deepEqual(s.effective, { P, A, S, H }, `${who} effective stats`);
      assert.equal(s.hp, hp, `${who} HP`);
      assert.equal(s.valid, true);
      assert.equal(s.attuned, true, `${who} focus matched`);
      assert.equal(r.elementBonus[who] + r.arenaBonus[who], ex.bonus[who], `${who} element + arena bonus`);
      assert.deepEqual(r.bases[who], ex.bases[who], `${who} round bases`);
      assert.deepEqual(r.hits[who], ex.hits[who], `${who} hits`);
      assert.deepEqual(r.crits[who], ex.crits[who], `${who} crits`);
      assert.equal(Math.max(0, r.hpLeft[who]), ex.hpLeft[who], `${who} final HP`);
    }
    assert.equal(r.relation, ex.relation);
    assert.equal(r.speedDiff, ex.speedDiff);
    assert.equal(r.firstStriker, ex.firstStriker);
    assert.equal(r.critThreshold, ex.critThreshold);
    assert.equal(r.koRound, ex.koRound);
    assert.equal(r.fainted.defender, ex.koRound !== 0);
    assert.equal(r.winner, ex.winner);
    assert.equal(r.challengerWins, ex.winner === 'challenger');

    // private view: consistent with the full-resolution result
    const v = r.privateView;
    assert.deepEqual(v.hitView, r.strikeHits.map((h) => h >> 1));
    const f = decodeFlags(v.flags);
    assert.equal(f.challengerFirst, ex.firstStriker === 'challenger');
    assert.equal(f.surge, Math.abs(ex.speedDiff) >= 4);
    assert.deepEqual(f.crits, ex.crits[ex.firstStriker]);
    assert.equal(decodeBars(v.barsB).levels[2] === 0, ex.koRound !== 0);
    const cv = viewFor(v, 'challenger');
    assert.deepEqual(cv.rounds.map((x) => x.myHit.bucket), ex.hits.challenger.map((h) => h >> 1));
    assert.equal(cv.effectiveness, ex.relation);
    assert.equal(cv.attunedShown, ex.dice.coins[0] === 1);
    assert.equal(viewFor(v, 'defender').attunedShown, ex.dice.coins[1] === 1);
  });
}

test('Example 1 private view bytes', () => {
  const ex = EXAMPLES[0];
  const r = battle({ challenger: ex.challenger, defender: ex.defender, arena: ex.arena, dice: ex.dice });
  // strike order (defender first): 24, 15, 9, 14, 16, 13 -> buckets 12, 7, 4, 7, 8, 6
  assert.deepEqual(r.privateView.hitView, [12, 7, 4, 7, 8, 6]);
  // flags: defender first (bit0 = 0), surge (diff 9), crit r1 and r3 -> 2 + 4 + 16; nobody fainted: 6 strikes << 5
  assert.equal(r.privateView.flags, 22 | (6 << 5));
  // challenger hp 50: damage 24 / 33 / 49 -> remaining 26 (>25) 3, 17 (<=25, >12) 2, 1 (<=12) 1 -> 3 | 2<<2 | 1<<4
  assert.equal(r.privateView.barsA, 3 | (2 << 2) | (1 << 4));
  // defender hp 44: damage 15 / 29 / 42 -> remaining 29 3, 15 2, 2 1
  assert.equal(r.privateView.barsB, 3 | (2 << 2) | (1 << 4));
  assert.equal(r.privateView.extraA, 0 | (1 << 2)); // neutral, Attuned! shown (attuned and coin 1)
  assert.equal(r.privateView.attunedShownB, 0); // coin 0
});
