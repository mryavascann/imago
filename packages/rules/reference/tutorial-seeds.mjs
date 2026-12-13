// Tutorial seeds: the first two opponents of the first game. Whatever setup an average player brings (any of the
// 489 setups, nature and focus random), the player should win the first battle at least 99% and the second at least
// 85% of the time.
// node tutorial-seeds.mjs <career-config.json>   (the config's `rule` is the rule object; writes pass5/tutorial-seeds.json)
import fs from 'node:fs';
import { SETUPS, profile, winPair, bonusPairs, fmt } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const rule = cfg.rule;
const pairs = bonusPairs(rule);
const out = [0, 0];
const myStates = rule.focusMode ? [[0, 1 / 16], [1, 1 / 16], [2, 1 / 16], [3, 1 / 16], [4, 0.75]] : [[0, 0.25], [1, 0.25], [2, 0.25], [3, 0.25]];
function worst(seedSetup, mod) {
  const seedStates = myStates.map(([st, w]) => ({ prof: profile(seedSetup, st, rule, mod), w }));
  const ps = SETUPS.map((s) => {
    let acc = 0;
    for (const [st, w] of myStates) { const me = profile(s, st, rule, null); for (const o of seedStates) for (const bp of pairs) { winPair(rule, me, o.prof, bp.bA, bp.bB, out, bp.rA); acc += w * o.w * bp.w * out[1]; } }
    return acc; // the player challenges, the seed defends
  });
  const sorted = [...ps].sort((a, b) => a - b);
  const wi = ps.indexOf(sorted[0]);
  return { min: sorted[0], p5: sorted[Math.floor(ps.length * 0.05)], mean: ps.reduce((s, x) => s + x, 0) / ps.length, worstSetup: fmt(SETUPS[wi]) };
}
const seeds = [[4, 4, 4, 4], [2, 2, 2, 10], [8, 0, 0, 8], [3, 3, 3, 7]];
const res = [];
for (const seed of seeds) for (const [hit, hp] of [[-2, -6], [-3, -10], [-4, -14], [-5, -18], [-6, -22], [-7, -26], [-8, -30]]) {
  const r = worst(seed, { hit, hp });
  res.push({ seed: fmt(seed), hit, hp, ...r });
  console.log(`seed ${fmt(seed)} · hit ${hit}, HP ${hp} → worst setup ${r.worstSetup} ${(100 * r.min).toFixed(1)}% · worst 5% slice ${(100 * r.p5).toFixed(1)}% · mean ${(100 * r.mean).toFixed(1)}%`);
}
fs.writeFileSync('pass5/tutorial-seeds.json', JSON.stringify(res, null, 1));
