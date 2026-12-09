// Private-view encoding helpers and the contract's invalid-input semantics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { battle, bucketLabel, bucketOf, decodeFlags, decodeBars, decodeExtraA, viewFor, strikeHappened } from '../src/index.js';

const DICE = { hits: [1, 2, 3, 0, 1, 2], crits: [3, 7, 11], coins: [1, 1] };
const side = (setup, focus = 0, extra = {}) => ({ setup, focus, element: 0, affinity: 1, ...extra });

test('bucket labels are 2k–2k+1 (hit >> 1)', () => {
  assert.equal(bucketOf(14), 7);
  assert.equal(bucketOf(15), 7);
  assert.equal(bucketLabel(7), '14–15');
  assert.equal(bucketLabel(0), '0–1');
});

test('flags, bars and extra byte decode', () => {
  assert.deepEqual(decodeFlags(1 | 2 | 16 | (6 << 5)), { challengerFirst: true, surge: true, crits: [false, false, true], strikes: 6 });
  assert.equal(decodeFlags(1 | (3 << 5)).strikes, 3);
  assert.deepEqual(decodeBars(3 | (2 << 2) | (0 << 4)).names, ['aboveHalf', 'halfToQuarter', 'fainted']);
  assert.deepEqual(decodeExtraA(1 | 4), { effectiveness: 'superior', text: 'Very effective', attunedShown: true });
  assert.deepEqual(decodeExtraA(2), { effectiveness: 'weak', text: 'Not very effective', attunedShown: false });
  assert.deepEqual(decodeExtraA(0), { effectiveness: 'neutral', text: null, attunedShown: false });
});

test('bar boundaries: 3 > hp/2, 2 > hp/4, 1 > 0, 0 fainted (floor halves)', () => {
  // challenger hp 50 (4-4-4-4, no Vitality attunement): floor(50/2) = 25, floor(50/4) = 12
  const A = side([4, 4, 4, 4], 0, { affinity: 1 });
  const r = battle({ challenger: A, defender: side([8, 0, 8, 0], 2, { affinity: 2, element: 2 }), arena: 3, dice: DICE });
  const hp = r.sides.challenger.hp;
  assert.equal(hp, 50);
  for (const rd of r.rounds) {
    const left = hp - rd.damageTo.challenger;
    const want = left <= 0 ? 0 : left <= 12 ? 1 : left <= 25 ? 2 : 3;
    assert.equal(rd.bars.challenger, want, `round ${rd.round}: left ${left}`);
  }
});

test('"Attuned!" only when attuned AND coin', () => {
  const D = (coins) => ({ ...DICE, coins });
  const A = side([4, 4, 4, 4], 1, { affinity: 1 }); // attuned
  const B = side([4, 4, 4, 4], 0, { affinity: 1 }); // not attuned
  assert.equal(battle({ challenger: A, defender: B, arena: 0, dice: D([1, 1]) }).privateView.extraA & 4, 4);
  assert.equal(battle({ challenger: A, defender: B, arena: 0, dice: D([0, 1]) }).privateView.extraA & 4, 0);
  assert.equal(battle({ challenger: A, defender: B, arena: 0, dice: D([1, 1]) }).privateView.attunedShownB, 0);
  assert.equal(battle({ challenger: B, defender: A, arena: 0, dice: D([1, 1]) }).privateView.attunedShownB, 1);
  // Radiant: attunement is permanent, focus does not matter
  const R = side([4, 4, 4, 4], 0, { affinity: 1, evolution: 'radiant' });
  assert.equal(battle({ challenger: R, defender: B, arena: 0, dice: D([1, 0]) }).privateView.extraA & 4, 4);
});

test('invalid inputs: challenger loses; invalid defender with valid challenger: challenger wins', () => {
  const good = side([8, 0, 8, 0], 2, { affinity: 2 });
  const weak = side([0, 8, 0, 8], 0, { affinity: 2 });
  for (const bad of [[8, 8, 8, 8], [9, 7, 0, 0], [200, 72, 0, 0], [8, 7, 0, 0]]) {
    const r = battle({ challenger: side(bad), defender: weak, arena: 0, dice: DICE });
    assert.equal(r.valid.challenger, false);
    assert.equal(r.challengerWins, false, `invalid challenger ${bad} loses`);
  }
  const focus4 = battle({ challenger: { ...good, focus: 4 }, defender: weak, arena: 0, dice: DICE });
  assert.equal(focus4.challengerWins, false, 'focus 4 is invalid');
  // a weak valid challenger beats an invalid defender even when losing the fight
  const r = battle({ challenger: weak, defender: side([9, 7, 0, 0]), arena: 0, dice: DICE });
  assert.equal(r.valid.defender, false);
  assert.equal(r.challengerWins, true);
  // both invalid: challenger loses
  assert.equal(battle({ challenger: side([9, 7, 0, 0]), defender: side([9, 7, 0, 0]), arena: 0, dice: DICE }).challengerWins, false);
});

test('invalid inputs are still computed with 8-bit wrapping (contract arithmetic)', () => {
  const r = battle({ challenger: side([200, 72, 0, 0], 0, { affinity: 1 }), defender: side([4, 4, 4, 4]), arena: 0, dice: DICE });
  assert.equal(r.sides.challenger.power7, (200 + 7) & 255);
  assert.equal(r.sides.challenger.armorT, 4, 'Armor 72 uses the 11+ column');
  for (const h of r.strikeHits) assert.ok(h >= 0 && h <= 255);
  for (const b of [...r.privateView.hitView, r.privateView.flags, r.privateView.barsA, r.privateView.barsB]) assert.ok(b >= 0 && b <= 255);
});

test('viewFor maps strike order to own / received hits', () => {
  const r = battle({ challenger: side([4, 4, 8, 0], 2, { affinity: 2 }), defender: side([8, 4, 0, 4], 0, { affinity: 1 }), arena: 1, dice: DICE });
  assert.equal(r.firstStriker, 'challenger');
  const c = viewFor(r.privateView, 'challenger');
  const d = viewFor(r.privateView, 'defender');
  for (let k = 0; k < 3; k++) {
    assert.equal(c.rounds[k].myHit.bucket, (r.hits.challenger[k] ?? 0) >> 1);
    assert.equal(d.rounds[k].myHit.bucket, (r.hits.defender[k] ?? 0) >> 1);
    assert.equal(c.rounds[k].receivedHit.bucket, d.rounds[k].myHit.bucket);
  }
  assert.equal(c.surge, true);
  assert.equal('effectiveness' in d, false, 'the defender never sees the effectiveness byte');
});

test('strike count (flags bits 5-7) tells a 0-1 hit from a strike that did not happen', () => {
  // knockout in round 1: the first striker's hit faints the second striker -> 1 strike
  const ko = battle({
    challenger: side([8, 0, 8, 0], 2, { affinity: 2, element: 0 }),
    defender: side([8, 0, 0, 8], 0, { affinity: 1, element: 1 }),
    arena: 0,
    dice: { hits: [3, 0, 3, 0, 3, 0], crits: [0, 0, 0], coins: [0, 0] },
  });
  const flags = decodeFlags(ko.privateView.flags);
  assert.equal(flags.strikes, ko.strikeCount);
  assert.equal(ko.strikeCount, ko.strikeHits.filter((_, i) => i < ko.strikeCount).length);
  // the count equals the strikes that happened in the engine's round log
  const happened = ko.rounds.flatMap((rd) => [rd.first.struck, rd.second.struck]);
  assert.equal(ko.strikeCount, happened.filter(Boolean).length);
  assert.deepEqual(happened, happened.map((_, i) => strikeHappened(flags.strikes, i)), 'strikes stop at the first faint');
  assert.ok(ko.koRound > 0 && ko.strikeCount < 6);
  const c = viewFor(ko.privateView, 'challenger');
  for (const rd of ko.rounds) {
    const view = c.rounds[rd.round - 1];
    const chal = rd.first.side === 'challenger' ? rd.first.struck : rd.second.struck;
    const def = rd.first.side === 'defender' ? rd.first.struck : rd.second.struck;
    assert.equal(view.challengerStruck, chal);
    assert.equal(view.defenderStruck, def);
    assert.equal(view.iStruck, chal);
    assert.equal(view.wasStruck, def);
  }
  // full fight: 6 strikes
  const full = battle({ challenger: side([4, 4, 4, 4]), defender: side([4, 4, 4, 4]), arena: 3, dice: DICE });
  assert.equal(full.koRound, 0);
  assert.equal(decodeFlags(full.privateView.flags).strikes, 6);
  assert.ok(viewFor(full.privateView, 'defender').rounds.every((r) => r.challengerStruck && r.defenderStruck));
});
