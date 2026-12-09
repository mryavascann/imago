// Sözleşme testleri için beklenen değerler: üç örnek dövüş, adım adım (zarlar ve kritik zarları açıkça verilir).
// node huy-ornek-dovus.mjs <genler.json>
import fs from 'node:fs';
import { profile, roundBases, fightSample, rel, STAT, ELEM } from './huy-cekirdek.mjs';
import { toRule } from './huy-genler.mjs';
const rule = toRule(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const D = 1 << rule.dieBits;
// zar: randEuint8(4) çıktısı 0..3; kritik zarı: randEuint8(16) çıktısı 0..15, (çıktı < eşik) ise kritik
const CASES = [
  { ad: 'Örnek 1: Güçlü vurucu Hız yatkın rakibe karşı, nötr element', A: [8, 2, 2, 4], aAff: 0, aE: 0, B: [4, 2, 8, 2], bAff: 2, bE: 2, arena: 1, dice: [[2, 3], [1, 0], [0, 2]], critRolls: [[null, 5], [null, 12], [null, 1]] },
  { ad: 'Örnek 2: Zırhlı dayanıklı, üstün element, arena meydan okuyanın', A: [2, 6, 0, 8], aAff: 1, aE: 3, B: [6, 0, 6, 4], bAff: 0, bE: 0, arena: 3, dice: [[3, 1], [2, 2], [1, 3]], critRolls: [[null, 0], [null, 9], [null, 15]] },
  { ad: 'Örnek 3: Eşit hız (savunan önce vurur), zayıf element', A: [5, 3, 4, 4], aAff: 3, aE: 1, B: [5, 3, 4, 4], bAff: 3, bE: 0, arena: 2, dice: [[0, 0], [3, 3], [2, 1]], critRolls: [[null, null], [null, null], [null, null]] },
];
for (const c of CASES) {
  const pa = profile(c.A, c.aAff, rule, null), pb = profile(c.B, c.bAff, rule, null);
  const rA = rel(c.aE, c.bE);
  const bonA = rule.elem[rA] + (c.arena === c.aE ? rule.arena : 0), bonB = rule.elem[2 - rA] + (c.arena === c.bE ? rule.arena : 0);
  // sahte rastgele kaynak: fightSample'ın çağırma sırasıyla (her tur: A zarı, [A kritik], B zarı, [B kritik])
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
  console.log(`\n#### ${c.ad}`);
  console.log(`- Meydan okuyan A: kurulum ${c.A.join('-')}, yatkınlık ${STAT[c.aAff]}, element ${ELEM[c.aE]} → etkin Güç ${pa.P}, Zırh ${pa.A}, Hız ${pa.S}, Can ${pa.H}; can ${pa.hp}`);
  console.log(`- Savunan B: kurulum ${c.B.join('-')}, yatkınlık ${STAT[c.bAff]}, element ${ELEM[c.bE]} → etkin Güç ${pb.P}, Zırh ${pb.A}, Hız ${pb.S}, Can ${pb.H}; can ${pb.hp}`);
  console.log(`- Element ilişkisi (A'nın): ${['üstün', 'nötr', 'zayıf'][rA]}; arena ${ELEM[c.arena]}; A'nın artısı ${bonA}, B'nin ${bonB}`);
  console.log(`- Hız farkı A − B = ${dS}; önce vuran ${f.aFirst ? 'A' : 'B'}${dS === 0 ? ' (eşit hız: savunan)' : ''}; kritik eşiği ${thr}/16 (yalnız hızlı taraf)`);
  console.log(`- Tur tur vuruş tabanı (zar hariç): A ${[...ba].join(' / ')} · B ${[...bb].join(' / ')}`);
  console.log(`- Zarlar (A, B): ${c.dice.map((d) => d.join(', ')).join(' | ')}${thr ? ' · kritik zarları (hızlı taraf): ' + c.critRolls.map((x) => (dS > 0 ? x[0] : x[1]) ?? '—').join(', ') : ''}`);
  console.log(`- Vuruşlar: A ${f.hitsA.map((h, k) => h + (f.evA[k] & 4 ? ' (kritik)' : '')).join(', ')} · B ${f.hitsB.map((h, k) => h + (f.evB[k] & 4 ? ' (kritik)' : '')).join(', ')}`);
  console.log(`- Son can: A ${Math.max(0, f.hA)}, B ${Math.max(0, f.hB)}; ${f.ko ? (f.ko === 1 ? 'B bayıldı' : 'A bayıldı') : '3 tur bitti'} → kazanan ${f.aWin ? 'A (meydan okuyan)' : 'B (savunan)'}`);
}
