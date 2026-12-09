// Engine == reference `fightSample` on random valid battles with injected dice. Seeded; set RULES_SEED to
// reproduce another run. Covers every evolution class on both sides and both tutorial-seed weakenings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { battle, VALID_SETUPS, TUTORIAL_SEEDS } from '../src/index.js';
import { referenceFight, seededRng } from './helpers/reference.js';

const SEED = Number(process.env.RULES_SEED ?? 20261209);
const N = Number(process.env.RULES_BATTLES ?? 6000);

test(`engine equals reference fightSample on ${N} random battles (seed ${SEED})`, () => {
  console.log(`# equality seed = ${SEED} (set RULES_SEED to reproduce), battles = ${N}`);
  const rnd = seededRng(SEED);
  const int = (n) => Math.floor(rnd() * n);
  const CLASSES = ['none', 'radiant', 'plain', 'scarred'];
  const side = (evolution) => {
    const affinity = int(4);
    return {
      setup: [...VALID_SETUPS[int(VALID_SETUPS.length)]],
      focus: rnd() < 0.5 ? affinity : int(4),
      element: int(4),
      affinity,
      evolution,
    };
  };
  const cover = { evo: new Set(), seed: new Set(), ko: 0, ko1: 0, crit: 0, equal: 0, surge: 0, quick: 0, aWins: 0, bWins: 0, clamp: 0 };
  for (let t = 0; t < N; t++) {
    const challenger = side(CLASSES[int(4)]);
    const defender = side(CLASSES[int(4)]);
    if (t % 5 === 0) { // tutorial seed as defender
      const s = TUTORIAL_SEEDS[int(2)];
      defender.setup = [...s.setup];
      defender.evolution = 'none';
      defender.seedWeakening = { ...s.weakening };
      cover.seed.add(s.weakening.hit);
    }
    const dice = {
      hits: Array.from({ length: 6 }, () => int(4)),
      crits: Array.from({ length: 3 }, () => int(16)),
      coins: [int(2), int(2)],
    };
    const arena = int(4);
    const e = battle({ challenger, defender, arena, dice });
    const ref = referenceFight({ challenger, defender, arena, dice });
    const label = `#${t} ${JSON.stringify({ challenger, defender, arena, dice })}`;

    // effective stats and HP
    assert.deepEqual([e.sides.challenger.effective.P, e.sides.challenger.effective.A, e.sides.challenger.effective.S, e.sides.challenger.hp], [ref.pa.P, ref.pa.A, ref.pa.S, ref.pa.hp], `${label}: challenger profile`);
    assert.deepEqual([e.sides.defender.effective.P, e.sides.defender.effective.A, e.sides.defender.effective.S, e.sides.defender.hp], [ref.pb.P, ref.pb.A, ref.pb.S, ref.pb.hp], `${label}: defender profile`);
    // round bases, hits, crit marks, remaining HP, winner
    assert.deepEqual(e.bases.challenger, [...ref.basesA], `${label}: challenger bases`);
    assert.deepEqual(e.bases.defender, [...ref.basesB], `${label}: defender bases`);
    assert.deepEqual(e.hits.challenger.filter((h) => h !== null), ref.hitsA, `${label}: challenger hits`);
    assert.deepEqual(e.hits.defender.filter((h) => h !== null), ref.hitsB, `${label}: defender hits`);
    assert.deepEqual(e.crits.challenger.slice(0, ref.evA.length), ref.evA.map((f) => (f & 4) !== 0), `${label}: challenger crits`);
    assert.deepEqual(e.crits.defender.slice(0, ref.evB.length), ref.evB.map((f) => (f & 4) !== 0), `${label}: defender crits`);
    assert.equal(e.hpLeft.challenger, ref.hA, `${label}: challenger HP left`);
    assert.equal(e.hpLeft.defender, ref.hB, `${label}: defender HP left`);
    assert.equal(e.firstStriker === 'challenger', ref.aFirst, `${label}: first striker`);
    assert.equal(e.koRound !== 0, ref.ko !== 0, `${label}: faint`);
    assert.equal(e.fightWinner === 'challenger', ref.aWin, `${label}: winner`);
    assert.equal(e.challengerWins, ref.aWin, `${label}: valid inputs: winner = fight winner`);

    cover.evo.add(`${challenger.evolution}/${defender.evolution}`);
    if (e.koRound) cover.ko++;
    if (e.koRound === 1) cover.ko1++;
    if (Object.values(e.crits).flat().some(Boolean)) cover.crit++;
    if (e.speedDiff === 0) cover.equal++;
    if (e.surge) cover.surge++;
    if (e.quick) cover.quick++;
    if (e.bases.defender.includes(0)) cover.clamp++;
    if (e.challengerWins) cover.aWins++; else cover.bWins++;
  }
  console.log(`# coverage ${JSON.stringify({ ...cover, evo: cover.evo.size, seed: [...cover.seed] })}`);
  assert.equal(cover.evo.size, 16, 'every evolution class pair');
  assert.equal(cover.seed.size, 2, 'both seed weakenings');
  for (const k of ['ko', 'ko1', 'crit', 'equal', 'surge', 'quick', 'aWins', 'bWins']) assert.ok(cover[k] > 0, `coverage: ${k}`);
});
