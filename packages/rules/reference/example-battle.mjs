// Expected values for the contract tests: the three worked example battles, step by step (dice and crit dice given explicitly).
// node example-battle.mjs <rule-genes.json>
import fs from 'node:fs';
import { profile, roundBases, fightSample, rel, STAT, ELEM } from './core.mjs';
import { toRule } from './genes.mjs';
const rule = toRule(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const D = 1 << rule.dieBits;
// die: randEuint8(4) output 0..3; crit die: randEuint8(16) output 0..15, a crit if (output < threshold)
const CASES = [
  { name: 'Example 1: heavy hitter vs a Speed-affinity opponent, neutral element', A: [8, 2, 2, 4], aAff: 0, aE: 0, B: [4, 2, 8, 2], bAff: 2, bE: 2, arena: 1, dice: [[2, 3], [1, 0], [0, 2]], critRolls: [[null, 5], [null, 12], [null, 1]] },
  { name: "Example 2: armored tank, superior element, the challenger's arena", A: [2, 6, 0, 8], aAff: 1, aE: 3, B: [6, 0, 6, 4], bAff: 0, bE: 0, arena: 3, dice: [[3, 1], [2, 2], [1, 3]], critRolls: [[null, 0], [null, 9], [null, 15]] },
  { name: 'Example 3: equal speed (the defender strikes first), weak element', A: [5, 3, 4, 4], aAff: 3, aE: 1, B: [5, 3, 4, 4], bAff: 3, bE: 0, arena: 2, dice: [[0, 0], [3, 3], [2, 1]], critRolls: [[null, null], [null, null], [null, null]] },
];
for (const c of CASES) {
  const pa = profile(c.A, c.aAff, rule, null), pb = profile(c.B, c.bAff, rule, null);
  const rA = rel(c.aE, c.bE);
  const bonA = rule.elem[rA] + (c.arena === c.aE ? rule.arena : 0), bonB = rule.elem[2 - rA] + (c.arena === c.bE ? rule.arena : 0);
  // fake random source, in fightSample's call order (each round: A die, [A crit], B die, [B crit])
  const seq = [];
  const dS = pa.S - pb.S;
  for (let r = 0; r < rule.rounds; r++) {
    seq.push((c.dice[r][0] + 0.5) / D); if (rule.spNum && dS > 0) seq.push((c.critRolls[r][0] ?? c.critRolls[r][1] ?? 15) / 16 + 1e-9);
    seq.push((c.dice[r][1] + 0.5) / D); if (rule.spNum && dS < 0) seq.push((c.critRolls[r][1] ?? 15) / 16 + 1e-9);
  }
  let i = 0; const rnd = () => seq[i++];
  const f = fightSample(rule, pa, pb, bonA, bonB, false, rnd, rA);
  const ba = roundBases(rule, pa, pb, bonA, new Int32Array(rule.rounds)), bb = roundBases(rule, pb, pa, bonB, new Int32Array(rule.rounds));
  const thr = rule.spNum && dS !== 0 ? Math.min(16, Math.abs(dS) * rule.spNum) : 0;
  console.log(`\n#### ${c.name}`);
  console.log(`- Challenger A: setup ${c.A.join('-')}, affinity ${STAT[c.aAff]}, element ${ELEM[c.aE]} → effective Power ${pa.P}, Armor ${pa.A}, Speed ${pa.S}, Vitality ${pa.H}; HP ${pa.hp}`);
  console.log(`- Defender B: setup ${c.B.join('-')}, affinity ${STAT[c.bAff]}, element ${ELEM[c.bE]} → effective Power ${pb.P}, Armor ${pb.A}, Speed ${pb.S}, Vitality ${pb.H}; HP ${pb.hp}`);
  console.log(`- Element relation (A's): ${['superior', 'neutral', 'weak'][rA]}; arena ${ELEM[c.arena]}; A's bonus ${bonA}, B's ${bonB}`);
  console.log(`- Speed difference A − B = ${dS}; first striker ${f.aFirst ? 'A' : 'B'}${dS === 0 ? ' (equal speed: the defender)' : ''}; crit threshold ${thr}/16 (faster side only)`);
  console.log(`- Hit base per round (die excluded): A ${[...ba].join(' / ')} · B ${[...bb].join(' / ')}`);
  console.log(`- Dice (A, B): ${c.dice.map((d) => d.join(', ')).join(' | ')}${thr ? ' · crit dice (faster side): ' + c.critRolls.map((x) => (dS > 0 ? x[0] : x[1]) ?? '—').join(', ') : ''}`);
  console.log(`- Hits: A ${f.hitsA.map((h, k) => h + (f.evA[k] & 4 ? ' (crit)' : '')).join(', ')} · B ${f.hitsB.map((h, k) => h + (f.evB[k] & 4 ? ' (crit)' : '')).join(', ')}`);
  console.log(`- Final HP: A ${Math.max(0, f.hA)}, B ${Math.max(0, f.hB)}; ${f.ko ? (f.ko === 1 ? 'B fainted' : 'A fainted') : '3 rounds over'} → winner ${f.aWin ? 'A (challenger)' : 'B (defender)'}`);
}
