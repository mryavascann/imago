// Öğretici tohumları: ilk oyunun ilk iki rakibi. Ortalama oyuncu hangi kurulumla gelirse gelsin (489 kurulumun hepsi,
// huyu ve odağı rastgele) ilk dövüşü en az %99, ikinciyi en az %85 kazansın.
// node huy-tohum.mjs <kariyer yapılandırması.json>
import fs from 'node:fs';
import { SETUPS, profile, winPair, bonusPairs, fmt } from './huy-cekirdek.mjs';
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
    return acc; // meydan okuyan oyuncu, savunan tohum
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
  console.log(`tohum ${fmt(seed)} · vuruş ${hit}, can ${hp} → en kötü kurulum ${r.worstSetup} %${(100 * r.min).toFixed(1)} · en kötü %5 dilimi %${(100 * r.p5).toFixed(1)} · ortalama %${(100 * r.mean).toFixed(1)}`);
}
fs.writeFileSync('gecis5/tohum.json', JSON.stringify(res, null, 1));
