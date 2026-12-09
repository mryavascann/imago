// Career rules: hearts, protection, gate, deadline, flee, auto-evolution, card and career score (x2 units),
// ranked score table, cross-state table and matchmaking (rule sections 5, 6, 11, 12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODES, LIFESPAN, newCareer, isProtected, gateStatus, lastEvolutionBattle, applyBattle, autoEvolve,
  careerCardX2, careerScoreX2, rankedDelta, RANKED_TABLE, pickOpponent, pickPoolOpponent,
} from '../src/index.js';

const play = (c, results) => results.reduce((s, r) => applyBattle(s, typeof r === 'boolean' ? { won: r } : r), c);
const W = true;
const L = false;

test('mode table (section 11)', () => {
  assert.equal(LIFESPAN, 6);
  assert.deepEqual(
    Object.fromEntries(Object.entries(MODES).map(([k, m]) => [k, [m.hearts, m.protectedBattles, m.gateWins, m.gateOpensAfterBattle, m.evolutionDeadline, m.autoEvolve]])),
    {
      firstGame: [4, 2, 2, 3, null, true],
      free: [3, 2, 2, null, 6, false],
      ranked: [4, 0, 2, null, 5, false],
    },
  );
});

test('hearts and protected first battles', () => {
  for (const mode of ['firstGame', 'free']) {
    assert.equal(isProtected(mode, 1), true);
    assert.equal(isProtected(mode, 2), true);
    assert.equal(isProtected(mode, 3), false);
    const c = play(newCareer(mode), [L, L, L]);
    assert.equal(c.hearts, MODES[mode].hearts - 1, `${mode}: only battle 3 costs a heart`);
  }
  assert.equal(isProtected('ranked', 1), false);
  assert.equal(play(newCareer('ranked'), [L]).hearts, 3);
  assert.equal(play(newCareer('ranked'), [W]).hearts, 4, 'a win costs nothing');
});

test('flee: unevolved creature whose hearts run out; card 0', () => {
  const free = play(newCareer('free'), [L, L, L, L, L]);
  assert.equal(free.status, 'fled', 'free: battles 3, 4, 5 cost the 3 hearts');
  assert.equal(free.battlesPlayed, 5);
  assert.equal(careerCardX2(free), 0);
  assert.throws(() => applyBattle(free, { won: true }), /fled/);

  const ranked = play(newCareer('ranked'), [L, L, L, L]);
  assert.equal(ranked.status, 'fled', 'ranked: 4 unprotected losses');

  const first = play(newCareer('firstGame'), [L, L, L, L, L]);
  assert.equal(first.status, 'active', 'first game: 4 hearts, battles 3-5 cost 3');
  assert.equal(play(first, [L]).status, 'awaitingAutoEvolution', 'first game: hearts run out in battle 6, it still evolves at the end of its life');
});

test('an evolved creature never flees', () => {
  let c = play(newCareer('ranked'), [W, W]);
  c = applyBattle(c, { won: false, evolution: 'scarred' });
  c = play(c, [L, L, L]);
  assert.equal(c.hearts, 0);
  assert.equal(c.status, 'retired');
  assert.equal(c.battlesPlayed, 6);
});

test('gate per mode: 2 wins; first game also after battle 3', () => {
  for (const mode of ['firstGame', 'free', 'ranked']) {
    const c0 = newCareer(mode);
    assert.deepEqual([gateStatus(c0).open, gateStatus(c0).reason, gateStatus(c0).winsNeeded], [false, 'needsWins', 2]);
    assert.equal(gateStatus(play(c0, [W])).reason, 'needsWins');
    assert.equal(gateStatus(play(c0, [W, W])).open, true, `${mode}: 2 wins open the gate`);
    assert.equal(gateStatus(play(c0, [L, W, W])).open, true);
  }
  // without 2 wins: open after battle 3 only in the first game
  assert.equal(gateStatus(play(newCareer('firstGame'), [L, L])).open, false);
  assert.equal(gateStatus(play(newCareer('firstGame'), [L, L, L])).open, true);
  assert.equal(gateStatus(play(newCareer('free'), [L, L, W])).open, false);
  assert.equal(gateStatus(play(newCareer('ranked'), [W, L, L])).open, false);
  // gate closes once evolved
  const ev = applyBattle(play(newCareer('free'), [W, W]), { won: true, evolution: 'plain' });
  assert.equal(gateStatus(ev).reason, 'alreadyEvolved');
  assert.throws(() => applyBattle(newCareer('free'), { won: true, evolution: 'radiant' }), /gate closed: needsWins/);
});

test('evolution deadline per mode', () => {
  assert.equal(lastEvolutionBattle('firstGame'), 6);
  assert.equal(lastEvolutionBattle('free'), 5, 'free: at the latest before battle 6');
  assert.equal(lastEvolutionBattle('ranked'), 4, 'ranked: at the latest before battle 5');
  const at = (mode, played) => gateStatus(play(newCareer(mode), [W, W, W, W, W, W].slice(0, played)));
  assert.equal(at('free', 4).open, true, 'free: battle 5 can carry the evolution');
  assert.deepEqual([at('free', 5).open, at('free', 5).reason], [false, 'deadlinePassed']);
  assert.equal(at('ranked', 3).open, true, 'ranked: battle 4 can carry the evolution');
  assert.deepEqual([at('ranked', 4).open, at('ranked', 4).reason], [false, 'deadlinePassed']);
  assert.equal(at('firstGame', 5).open, true, 'first game: battle 6 can carry the evolution');
});

test('end of life: automatic evolution only in the first game, remaining 0', () => {
  const first = play(newCareer('firstGame'), [W, L, W, L, W, W]);
  assert.equal(first.status, 'awaitingAutoEvolution');
  const done = autoEvolve(first, 'radiant');
  assert.equal(done.status, 'retired');
  assert.equal(done.evolution.remaining, 0);
  assert.equal(careerCardX2(done), 6, 'Radiant 3 + 0.5 x 0 = 3 -> 6');
  assert.equal(careerScoreX2(done), 2 * 4 + 6);

  for (const mode of ['free', 'ranked']) {
    const c = play(newCareer(mode), [W, L, W, L, W, W]);
    assert.equal(c.status, 'retired', `${mode}: no automatic evolution`);
    assert.equal(careerCardX2(c), 0, 'retired without evolving: card 0');
    assert.equal(careerScoreX2(c), 8);
    assert.throws(() => autoEvolve(c, 'radiant'));
  }
});

test('"remaining battles": Radiant attached to battle 4 of 6 -> 3 + 0.5 x 3 = 4.5 -> 9 (x2)', () => {
  let c = play(newCareer('firstGame'), [W, W, L]);
  c = applyBattle(c, { won: true, evolution: 'radiant' });
  assert.deepEqual(c.evolution, { class: 'radiant', battle: 4, remaining: 3 });
  c = play(c, [W, L]);
  assert.equal(c.status, 'retired');
  assert.equal(careerCardX2(c), 9);
  assert.equal(careerScoreX2(c), 2 * 4 + 9, 'career score = wins + card, x2');
  // Plain and Scarred cards
  const plain = play(applyBattle(play(newCareer('free'), [W, W]), { won: W, evolution: 'plain' }), [W, W, W]);
  assert.equal(careerCardX2(plain), 2);
  const scarred = play(applyBattle(play(newCareer('free'), [W, W]), { won: L, evolution: 'scarred' }), [L, L, L]);
  assert.equal(careerCardX2(scarred), -10);
  assert.equal(careerScoreX2(scarred), 2 * 2 - 10);
});

test('ranked score table (same evolution state), every row and its edges', () => {
  const rows = [
    // [diff, win, loss]
    [200, 40, -10], [500, 40, -10],
    [100, 35, -20], [199, 35, -20],
    [-99, 30, -30], [0, 30, -30], [99, 30, -30],
    [-199, 20, -35], [-100, 20, -35],
    [-200, 10, -40], [-700, 10, -40],
  ];
  for (const [diff, win, loss] of rows) {
    for (const evolved of [false, true]) {
      const x = { myScore: 1000, opponentScore: 1000 + diff, myEvolved: evolved, opponentEvolved: evolved };
      assert.equal(rankedDelta({ ...x, won: true }), win, `diff ${diff} win`);
      assert.equal(rankedDelta({ ...x, won: false }), loss, `diff ${diff} loss`);
    }
  }
  assert.equal(RANKED_TABLE.length, 5);
});

test('ranked cross-state table', () => {
  const x = { myScore: 1000, opponentScore: 1500 };
  assert.equal(rankedDelta({ ...x, myEvolved: true, opponentEvolved: false, won: true }), 5);
  assert.equal(rankedDelta({ ...x, myEvolved: true, opponentEvolved: false, won: false }), -40);
  assert.equal(rankedDelta({ ...x, myEvolved: false, opponentEvolved: true, won: true }), 40);
  assert.equal(rankedDelta({ ...x, myEvolved: false, opponentEvolved: true, won: false }), -5);
});

test('matchmaking: same state first, 10 closest by score, public random picks', () => {
  const mk = (n, evolved, from) => Array.from({ length: n }, (_, i) => ({ id: `${evolved ? 'e' : 'u'}${i}`, score: from + 10 * i, evolved }));
  const candidates = [...mk(14, false, 900), ...mk(8, true, 1000)];
  const me = { score: 1000, evolved: false };
  const r = pickOpponent({ me, candidates, random: 3n });
  assert.equal(r.pool, 'same');
  assert.equal(r.shortlist.length, 10);
  assert.ok(r.shortlist.every((c) => !c.evolved));
  // closest to 1000 among 900..1030: 1000, then 990/1010 (list order), ...
  assert.deepEqual(r.shortlist.slice(0, 3).map((c) => c.score), [1000, 990, 1010]);
  assert.equal(r.chosen, r.shortlist[3]);
  assert.equal(pickOpponent({ me, candidates, random: 13 }).index, 3, 'random mod 10');
  assert.equal(pickOpponent({ me, candidates, random: 2n ** 255n + 7n }).index, Number((2n ** 255n + 7n) % 10n), 'uint256 word');
  // fewer than 5 same-state candidates -> the other state
  const few = [...mk(4, false, 1000), ...mk(6, true, 1000)];
  const r2 = pickOpponent({ me, candidates: few, random: 0 });
  assert.equal(r2.pool, 'other');
  assert.ok(r2.shortlist.every((c) => c.evolved));
  assert.equal(r2.shortlist.length, 6);
  // exactly 5 same-state candidates is enough
  assert.equal(pickOpponent({ me, candidates: [...mk(5, false, 1000), ...mk(6, true, 1000)], random: 0 }).pool, 'same');
  // evolved player
  assert.equal(pickOpponent({ me: { score: 1000, evolved: true }, candidates, random: 0 }).pool, 'same');
  assert.equal(pickOpponent({ me, candidates: [], random: 0 }).chosen, null);
});

test('pool matchmaking (contract order): own creatures skipped, state fallback, start index, arena', () => {
  const ME = '0xAa00000000000000000000000000000000000001';
  const mk = (n, prefix, owner) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, owner }));
  const other = '0xbb00000000000000000000000000000000000002';
  const me = { owner: ME, evolved: false };
  // 6 eligible unevolved + 2 of my own in between
  const unevolved = [...mk(3, 'u', other), ...mk(2, 'mine', ME.toLowerCase()), ...mk(3, 'v', other)];
  const evolved = mk(4, 'e', other);
  const r1 = pickPoolOpponent({ me, pools: { unevolved, evolved }, random: 3n });
  assert.equal(r1.pool, 'same');
  assert.equal(r1.chosen.id, 'v0', 'indexes 3 and 4 are mine: walk to the next eligible');
  assert.equal(r1.index, 5);
  assert.equal(pickPoolOpponent({ me, pools: { unevolved, evolved }, random: 9n }).index, 1, '9 mod 8 = 1');
  assert.equal(pickPoolOpponent({ me, pools: { unevolved, evolved }, random: 7n }).index, 7);
  // wrap-around: start on my creature at the end of the list
  const wrap = [...mk(5, 'u', other), ...mk(1, 'mine', ME)];
  assert.equal(pickPoolOpponent({ me, pools: { unevolved: wrap, evolved }, random: 5n }).index, 0);
  // fewer than 5 eligible in my state -> the other state; my own creatures do not count
  const few = [...mk(4, 'u', other), ...mk(3, 'mine', ME)];
  const r2 = pickPoolOpponent({ me, pools: { unevolved: few, evolved }, random: 2n });
  assert.equal(r2.pool, 'other');
  assert.equal(r2.chosen.id, 'e2');
  // other state empty -> same state even with fewer than 5
  assert.equal(pickPoolOpponent({ me, pools: { unevolved: few, evolved: [] }, random: 0n }).pool, 'same');
  // nothing eligible anywhere
  const none = pickPoolOpponent({ me, pools: { unevolved: mk(2, 'mine', ME), evolved: [] }, random: 1n });
  assert.deepEqual([none.pool, none.chosen, none.index], ['none', null, -1]);
  // evolved challenger looks at the evolved pool first
  const evolvedMe = { owner: ME, evolved: true };
  assert.equal(pickPoolOpponent({ me: evolvedMe, pools: { unevolved, evolved: mk(5, 'e', other) }, random: 0n }).pool, 'same');
  assert.equal(pickPoolOpponent({ me: evolvedMe, pools: { unevolved, evolved }, random: 0n }).pool, 'other');
  // arena from bits 128.. of the random word
  const word = (5n << 128n) + 123n;
  assert.equal(pickPoolOpponent({ me, pools: { unevolved, evolved }, random: word }).arena, 1);
  assert.equal(pickPoolOpponent({ me, pools: { unevolved, evolved }, random: 2n ** 255n }).arena, 0);
});

test('popped: an invalid sealed setup ends the career at once, score 0, terminal', () => {
  let c = applyBattle(play(newCareer('free'), [W, W]), { won: true, evolution: 'radiant' });
  assert.equal(careerScoreX2(c), 2 * 3 + 6 + 4);
  c = applyBattle(c, { won: false, valid: false });
  assert.equal(c.status, 'popped');
  assert.equal(c.battlesPlayed, 4);
  assert.equal(careerCardX2(c), 0);
  assert.equal(careerScoreX2(c), 0);
  assert.equal(gateStatus(c).reason, 'careerOver');
  assert.throws(() => applyBattle(c, { won: true }), /popped/);
  // valid: true (the default) never pops
  assert.equal(applyBattle(newCareer('free'), { won: false, valid: true }).status, 'active');
  assert.equal(applyBattle(newCareer('free'), { won: false, valid: false }).status, 'popped', 'even a protected battle');
});
