// M2 additions: game constants, opponent candidates (primary + 2 backups), first-game stock selection, first-game
// rival plan, and recomputing a battle from published cleartexts (the watch page's chain-only verification).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SEED_DEFENSES, INACTIVITY_TIMEOUT_SECONDS, MATCH_CANDIDATES, AUTO_EVOLVED_AT, SEED_KINDS,
  pickPoolOpponent, pickStockSeed, currentOpponent, firstGameRival, tutorialWeakening, tutorialSeedSide,
  publishedBattleInput, battle, newCareer, applyBattle, autoEvolve, careerCardX2, LIFESPAN, remainingBattles,
} from '../src/index.js';

test('game constants equal the contract (SEED_DEFENSES, INACTIVITY_TIMEOUT, candidates, auto-evolution marker)', () => {
  assert.equal(SEED_DEFENSES, 4);
  assert.equal(INACTIVITY_TIMEOUT_SECONDS, 7 * 24 * 60 * 60);
  assert.equal(MATCH_CANDIDATES, 3);
  assert.equal(AUTO_EVOLVED_AT, LIFESPAN + 1);
  assert.equal(remainingBattles(null, LIFESPAN), 0);
  assert.deepEqual({ ...SEED_KINDS }, { pool: 0, stock: 1, tutorial1: 2, tutorial2: 3, minted: 4 });
});

test('pool candidates: primary + up to two backups, contract walk order, own creatures skipped', () => {
  const ME = '0xAa00000000000000000000000000000000000001';
  const other = '0xbb00000000000000000000000000000000000002';
  const mk = (n, prefix, owner) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, owner }));
  const me = { owner: ME, evolved: false };
  const unevolved = [...mk(3, 'u', other), ...mk(2, 'mine', ME), ...mk(3, 'v', other)];
  const r = pickPoolOpponent({ me, pools: { unevolved, evolved: [] }, random: 2n });
  assert.deepEqual(r.candidates.map((c) => c.id), ['u2', 'v0', 'v1'], 'start 2, skip my two, take the next two');
  assert.equal(r.chosen, r.candidates[0]);
  // wrap-around
  assert.deepEqual(pickPoolOpponent({ me, pools: { unevolved, evolved: [] }, random: 7n }).candidates.map((c) => c.id), ['v2', 'u0', 'u1']);
  // fewer than three eligible: as many as exist, distinct
  const two = [...mk(2, 'u', other), ...mk(3, 'mine', ME)];
  assert.deepEqual(pickPoolOpponent({ me, pools: { unevolved: two, evolved: [] }, random: 4n }).candidates.map((c) => c.id), ['u0', 'u1']);
  // none
  assert.deepEqual(pickPoolOpponent({ me, pools: { unevolved: mk(2, 'mine', ME), evolved: [] }, random: 0n }).candidates, []);
});

test('current opponent: the first candidate still active; none when all three are gone', () => {
  const active = new Set(['b', 'c']);
  const isActive = (id) => active.has(id);
  assert.equal(currentOpponent(['a', 'b', 'c'], isActive), 'b');
  assert.equal(currentOpponent(['c', 'b', 0], isActive), 'c');
  assert.equal(currentOpponent(['a', 0, 0], isActive), null);
  assert.equal(currentOpponent([0, 0, 0], isActive), null);
});

test('first-game stock: random start, walk past own seeds; nothing eligible -> null', () => {
  const ME = '0xAa00000000000000000000000000000000000001';
  const other = '0xbb00000000000000000000000000000000000002';
  const stock = [{ id: 1, owner: ME }, { id: 2, owner: other }, { id: 3, owner: ME }, { id: 4, owner: other }];
  assert.deepEqual(pickStockSeed({ me: { owner: ME }, stock, random: 2n }), { chosen: stock[3], index: 3 });
  assert.deepEqual(pickStockSeed({ me: { owner: ME }, stock, random: 1n }), { chosen: stock[1], index: 1 });
  assert.deepEqual(pickStockSeed({ me: { owner: ME }, stock: [stock[0]], random: 5n }), { chosen: null, index: -1 });
  assert.deepEqual(pickStockSeed({ me: { owner: ME }, stock: [], random: 5n }), { chosen: null, index: -1 });
});

test('first-game rival plan and tutorial weakenings', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(firstGameRival), ['tutorial1', 'tutorial2', 'stock', 'stock', 'stock', 'stock']);
  assert.deepEqual(tutorialWeakening(SEED_KINDS.tutorial1), { hit: -7, hp: -26 });
  assert.deepEqual(tutorialWeakening(SEED_KINDS.tutorial2), { hit: -5, hp: -18 });
  assert.equal(tutorialWeakening(SEED_KINDS.pool), null);
  assert.equal(tutorialWeakening(SEED_KINDS.stock), null);
});

test('first game ends with the automatic evolution', () => {
  const play = (c, rs) => rs.reduce((s, won) => applyBattle(s, { won }), c);
  const c = play(newCareer('firstGame'), [false, false, false, false, false, true]);
  assert.equal(c.status, 'awaitingAutoEvolution');
  assert.equal(careerCardX2(autoEvolve(c, 'plain')), 2);
});

test('first game: battles 3-6 lost unevolved -> hearts 0 -> still evolves by its end-of-life guesses (each class), never flees', () => {
  const play = (c, rs) => rs.reduce((s, won) => applyBattle(s, { won }), c);
  // hearts cannot run out before battle 6: 4 hearts, battles 1-2 protected; every result of battles 1-5 keeps >= 1
  for (let mask = 0; mask < 32; mask++) {
    const five = play(newCareer('firstGame'), [0, 1, 2, 3, 4].map((k) => ((mask >> k) & 1) === 1));
    assert.equal(five.status, 'active', `results ${mask.toString(2)}: still active after 5 battles`);
    assert.ok(five.hearts >= 1, `results ${mask.toString(2)}: at least one heart before battle 6`);
  }
  for (const start of [[true, true], [false, false]]) {
    const end = play(newCareer('firstGame'), [...start, false, false, false, false]);
    assert.deepEqual([end.hearts, end.status, end.evolution], [0, 'awaitingAutoEvolution', null], 'hearts 0 at battle 6: no flee');
    assert.equal(careerCardX2(end), 0, 'no card before the automatic evolution');
    for (const [cls, card] of [['radiant', 6], ['plain', 2], ['scarred', -10]]) {
      const done = autoEvolve(end, cls);
      assert.deepEqual([done.status, done.hearts, done.evolution], ['retired', 0, { class: cls, battle: null, remaining: 0 }]);
      assert.equal(careerCardX2(done), card, `${cls}: card with remaining 0`);
    }
  }
  // free play and ranked are unchanged: an unevolved creature that runs out of hearts flees
  assert.equal(play(newCareer('free'), [false, false, false, false, false]).status, 'fled');
  assert.equal(play(newCareer('ranked'), [false, false, false, false]).status, 'fled');
});

test('publishedBattleInput: the engine input from published cleartexts equals the direct input', () => {
  const challenger = { element: 2, affinity: 1, setup: [8, 0, 7, 1], focus: 1 };
  const defender = { element: 0, affinity: 3, setup: [4, 4, 4, 4], focus: 3 };
  const dice = [3, 0, 2, 1, 0, 3, 4, 15, 0, 1, 1];
  const input = publishedBattleInput({
    arena: 0,
    challenger: { nature: challenger, setup: [...challenger.setup, challenger.focus], evolution: 'none' },
    defender: { nature: defender, setup: [...defender.setup, defender.focus], evolution: 'none', seedKind: SEED_KINDS.tutorial1 },
    dice,
  });
  const direct = {
    challenger: { setup: challenger.setup, focus: 1, element: 2, affinity: 1, evolution: 'none' },
    defender: tutorialSeedSide(1, { element: 0, affinity: 3, focus: 3 }),
    arena: 0,
    dice: { hits: dice.slice(0, 6), crits: dice.slice(6, 9), coins: dice.slice(9, 11) },
  };
  assert.deepEqual(battle(input).privateView, battle(direct).privateView);
  assert.equal(battle(input).challengerWins, battle(direct).challengerWins);
  assert.deepEqual(input.defender.seedWeakening, { hit: -7, hp: -26 });
});
