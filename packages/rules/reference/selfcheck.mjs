// Correctness check of the core: does the exact computation give the same result as sampling with drawn dice?
// Run: node selfcheck.mjs
import { ruleV2, SETUPS, profile, winPair, fightSample, rng } from './core.mjs';

function check(rule, label) {
  const r = rng(7);
  let maxErr = 0;
  for (let t = 0; t < 40; t++) {
    const sa = SETUPS[Math.floor(r() * SETUPS.length)], sb = SETUPS[Math.floor(r() * SETUPS.length)];
    const pa = profile(sa, Math.floor(r() * 4), rule, t % 3 ? null : { hit: 2, hp: 3, pts: [1, 0, 0, 1] });
    const pb = profile(sb, Math.floor(r() * 4), rule, null);
    const bA = Math.floor(r() * 5), bB = Math.floor(r() * 5), rA = Math.floor(r() * 3);
    const ex = winPair(rule, pa, pb, bA, bB, [0, 0], rA);
    for (const aDef of [true, false]) {
      let w = 0; const N = 40000;
      for (let i = 0; i < N; i++) if (fightSample(rule, pa, pb, bA, bB, aDef, r, rA).aWin) w++;
      const err = Math.abs(w / N - (aDef ? ex[0] : ex[1]));
      if (err > maxErr) maxErr = err;
    }
  }
  const ok = maxErr < 0.012;
  console.log(`${label}: largest gap between the exact computation and sampling ${maxErr.toFixed(4)} ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) process.exitCode = 1;
}

const v2 = ruleV2();
check(v2, 'v2');
check({ ...v2, armorMode: 'prob', apNum: 3, apSh: 1, ecP: 6, ecX: 5, egP: 8, egX: 4, spNum: 2, elem: [0, 0, 0] }, 'probabilistic element, Armor glance, speed crit');
check({ ...v2, armorMode: 'table', armorC: 8, endMode: 'frac', ecP: 6, ecX: 4 }, 'table Armor, fraction end');
check({ ...v2, armorMode: 'mult', armorK: 16, armorSh: 4, rounds: 4, dieBits: 3, endMode: 'frac', roundT: 2, roundX: 1, arena: 2, elem: [2, 0, -1] }, 'multiplicative Armor, 4 rounds, fraction end');
check({ ...v2, armorMode: 'pw', spOnce: 1, hpKnee: 4, hpMul: 4, hpMul2: 2, affFit: true, arena: 3, elem: [1, 1, 0] }, 'piecewise Armor, one crit per battle, Vitality knee, affinity fit');
check({ ...v2, armorMode: 'pw', spOnce: 1, spOnceBase: true, arena: 3, elem: [1, 1, 0] }, 'one crit per battle (on the base)');
check({ ...v2, armorMode: 'table', armorC: 4, spNum: 1, arena: 5, elem: [1, 1, 0], focusMode: true, fB: [3, 3, 3, 4], fPpts: true, affQ: [0, 0, 0, 0], affF: [0, 0, 0, 0], hpKnee: 4, hpMul: 3, hpMul2: 2 }, 'focus mechanism (final rule shape)');
