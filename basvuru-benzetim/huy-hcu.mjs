// HCU sayımı: bir kural biçiminin dövüşü ve kurulumu, işlem işlem. Toplam ve sıralı derinlik ayrı.
// Birim fiyatlar brifteki tablodan (euint8, şifreli-şifreli). Tabloda olmayan her fiyat "varsayım" diye işaretlenir.
export const PRICE = {
  add: 88000, sub: 91000, mul: 150000, min: 119000, max: 121000, shr: 92000, shl: 92000,
  eq: 55000, gt: 59000, select: 55000, rand: 23000, add16: 93000, mul16: 222000, eq16: 83000, and: 25000, or: 25000,
};
// Varsayımlar: şifreli × açık sabit işlemleri şifreli-şifreli fiyatla sayıldı (üst sınır);
// euint16 kaydırma ve çıkarma için euint8 fiyatı + %5; euint8 → euint16 dönüşümü 30.000 (tabloda yok).
export const ASSUMED = { shr16: 97000, sub16: 96000, cast: 30000 };

function row(ad, ops, depthOps, note = '') {
  const tot = ops.reduce((s, [op, n]) => s + (PRICE[op] ?? ASSUMED[op]) * n, 0);
  const dep = depthOps.reduce((s, [op, n]) => s + (PRICE[op] ?? ASSUMED[op]) * n, 0);
  const vars = ops.filter(([op]) => PRICE[op] === undefined).map(([op]) => op);
  return { ad, ops: ops.map(([op, n]) => `${n} ${op}`).join(' + '), tot, dep, note: note + (vars.length ? ` [varsayım: ${vars.join(', ')}]` : '') };
}

// Dövüş (iki taraf). R tur, her tur iki vuruş.
export function hcuFight(rule) {
  const R = rule.rounds, H = 2 * R; // vuruş sayısı
  const rows = [];
  rows.push(row('element ilişkisi', [['eq', 2]], [['eq', 1]], 'rakibin elementi = benim üstün olduğum mu; "üstün olduğum element" doğumda bir kez'));
  if (rule.elem.some((x) => x !== 0)) rows.push(row('toplamalı element artısı', [['select', 4]], [['select', 2]]));
  if (rule.arena) rows.push(row('arena (açık) = benim elementim mi, artı', [['eq', 2], ['select', 2], ['add', 2]], [['eq', 1], ['select', 1], ['add', 1]], 'arena açık sayı, karşılaştırma şifreli-açık'));
  if (rule.armorMode === 'sub') rows.push(row('vuruş tabanı (düz çıkarma)', [['sub', 2], ['add', 2]], [['sub', 1], ['add', 1]], '"taban + Güç" ve Zırh payı kurulumda hazır'));
  else if (rule.armorMode === 'mult') rows.push(row('vuruş tabanı (çarpanlı Zırh)', [['cast', 4], ['sub16', 2], ['mul16', 2], ['shr16', 2], ['add', 2]], [['cast', 1], ['sub16', 1], ['mul16', 1], ['shr16', 1], ['add', 1]]));
  else if (rule.armorMode === 'table') rows.push(row('vuruş tabanı (tablolu Zırh: (taban + Güç) × T[rakibin Zırh] >> 4)', [['cast', 4], ['mul16', 2], ['shr16', 2], ['add', 2]], [['cast', 1], ['mul16', 1], ['shr16', 1], ['add', 1]], 'T[Zırh] savunanın kurulumunda hazır'));
  else rows.push(row('vuruş tabanı', [['add', 2]], [['add', 1]], '"taban + Güç" kurulumda hazır'));
  // hız
  const spd = [['gt', 1]], spdD = [['gt', 1]];
  if (rule.atilimX && rule.atilimT < 20) { spd.push(['sub', 2], ['gt', 2], ['select', 2], ['add', 2]); spdD.push(['sub', 1], ['gt', 1], ['select', 1]); }
  if (rule.roundX && rule.roundT < 20) { spd.push(['gt', 2], ['select', 2], ['add', 2]); spdD.push(['gt', 1], ['select', 1], ['add', 1]); }
  rows.push(row('hız: kim önce vurur, atılım / tur artısı', spd, spdD));
  if (rule.speedLin) rows.push(row('hız artısı: hızlıya her vuruşta (fark × k) >> 2, en çok sınır', [['sub', 2], ['gt', 1], ['select', 2], ['shl', 2], ['shr', 2], ['min', 2], ['add', 2]], [['sub', 1], ['select', 1], ['shl', 1], ['shr', 1], ['min', 1], ['add', 1]], 'bir kez hesaplanır, üç tura aynı eklenir'));
  if (rule.spNum) rows.push(row('hız kritiği eşiği (fark × k, en çok 16)', [['sub', 2], ['select', 2], ['shl', 2], ['min', 2]], [['sub', 1], ['select', 1], ['shl', 1], ['min', 1]]));
  // vuruş başı
  const hit = [['rand', 1], ['add', 1]], hitD = [['add', 1]];
  if (rule.ecP || rule.egP) { hit.push(['gt', 2], ['and', 2], ['select', 2], ['add', 1], ['sub', 1]); hitD.push(['gt', 1], ['and', 1], ['select', 2], ['add', 1]); }
  if (rule.spNum) { hit.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); hitD.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); }
  if (rule.armorMode === 'prob') { hit.push(['gt', 1], ['shr', 1], ['sub', 1], ['select', 1]); hitD.push(['gt', 1], ['shr', 1], ['sub', 1], ['select', 1]); }
  const mul = (ops, k) => ops.map(([o, n]) => [o, n * k]);
  rows.push(row(`vuruşlar (${H} vuruş; zar tek rastgele sayıdan bit bit, olaylar aynı sayının başka bitlerinden)`, mul(hit, H), mul(hitD, R), 'her tur iki vuruş paralel hesaplanır; derinlik tur başına bir vuruş'));
  // can ve bayılma
  rows.push(row('1. tur can (bayılma yok)', [['sub', 2]], [['sub', 1]]));
  const ko = [['gt', 2], ['select', 4], ['min', 2], ['sub', 2]], koD = [['gt', 1], ['select', 2], ['min', 1], ['sub', 1]];
  rows.push(row(`${R - 1} tur bayılma ve can`, mul(ko, R - 1), mul(koD, R - 1)));
  if (R >= 3) rows.push(row('baygın varsa sonraki turda vuruş yok', mul([['eq', 2], ['or', 1], ['select', 2]], R - 2), mul([['eq', 1], ['or', 1], ['select', 1]], R - 2)));
  if (rule.cbX) rows.push(row('geri dönüş (çeyreğin altında, bir kez)', mul([['gt', 1], ['and', 1], ['select', 1], ['add', 1], ['or', 1]], 2 * (R - 1)), mul([['gt', 1], ['and', 1], ['select', 1], ['add', 1]], R - 1)));
  rows.push(row('sonuç', rule.endMode === 'frac' ? [['cast', 4], ['mul16', 2], ['gt', 1]] : [['gt', 1]], rule.endMode === 'frac' ? [['cast', 1], ['mul16', 1], ['gt', 1]] : [['gt', 1]]));
  rows.push(row('sahibine özel çubuklar (çeyrek adım; eşikler kurulumda hazır)', [['gt', 4 * R], ['eq', 2]], [['gt', 1]], 'paralel'));
  const tot = rows.reduce((s, r) => s + r.tot, 0), dep = rows.reduce((s, r) => s + r.dep, 0);
  return { rows, tot, dep };
}

export function hcuSetup(rule) {
  const rows = [];
  rows.push(row('girdi denetimi (toplam 16, her biri ≤ 8; değilse sıfır kurulum)', [['add', 3], ['eq', 1], ['gt', 4], ['or', 4], ['select', 4]], [['add', 2], ['eq', 1], ['or', 2], ['select', 1]]));
  // yatkınlık: özellik başına q'ya göre kaydırma ve toplama, sabit artı, select
  const per = (q, f) => { const o = []; if (q === 1 || q === 2) o.push(['shr', 1], ['add', 1]); else if (q === 3) o.push(['shr', 2], ['add', 2]); else if (q === 4) o.push(['add', 1]); if (f) o.push(['add', 1]); o.push(['select', 1]); return o; };
  const affOps = [], affD = [];
  for (let i = 0; i < 4; i++) { affOps.push(...per(rule.affQ[i], rule.affF[i])); }
  affD.push(['shr', 1], ['add', 2], ['select', 1]);
  rows.push(row('yatkınlık (özellik başına; "yatkınlık bu mu" bitleri doğumda)', affOps, affD));
  const prep = [['add', 2], ['shl', 1], ['add', 1], ['gt', 0]];
  if (rule.armorMode === 'sub') prep.push(['shr', 1]);
  if (rule.armorMode === 'prob') prep.push(['shl', 1]);
  rows.push(row('hazırlık (taban + Güç, can, Zırh payı ya da sıyırma eşiği, çubuk eşikleri)', [...prep, ['shr', 2], ['add', 1]], [['add', 1], ['shl', 1], ['add', 1]]));
  if (rule.armorMode === 'table') rows.push(row('Zırh tablosu T[Zırh] (açık sabitler; eq + select, ağaç biçiminde)', [['eq', 15], ['select', 15]], [['eq', 1], ['select', 4]]));
  rows.push(row('evrim artısı (varsa: biçim sınıfına göre select)', [['select', 2], ['add', 2]], [['select', 1], ['add', 1]]));
  const tot = rows.reduce((s, r) => s + r.tot, 0), dep = rows.reduce((s, r) => s + r.dep, 0);
  return { rows, tot, dep };
}

export function hcuEvolve(rule, single) {
  return row(single ? 'evrim (tek tahmin)' : 'evrim (iki tahmin: element ve yatkınlık)', single ? [['eq', 1], ['select', 2]] : [['eq', 2], ['and', 1], ['or', 1], ['select', 4]], single ? [['eq', 1], ['select', 1]] : [['eq', 1], ['and', 1], ['select', 2]], 'tahminler açık sayı; sonuç sınıfı (parlak / olağan / yaralı) ve element açılır');
}

export function hcuReport(rule, single) {
  const f = hcuFight(rule), s = hcuSetup(rule), e = hcuEvolve(rule, single);
  const M = (x) => (x / 1e6).toFixed(2) + 'M';
  const lines = ['| adım | işlemler | toplam | sıralı derinlik | not |', '|---|---|---|---|---|'];
  for (const r of f.rows) lines.push(`| ${r.ad} | ${r.ops} | ${M(r.tot)} | ${M(r.dep)} | ${r.note} |`);
  lines.push(`| **dövüş toplamı** | | **${M(f.tot)}** | **${M(f.dep)}** | sınır 5M / 3M |`);
  for (const r of s.rows) lines.push(`| ${r.ad} | ${r.ops} | ${M(r.tot)} | ${M(r.dep)} | ${r.note} |`);
  lines.push(`| ${e.ad} | ${e.ops} | ${M(e.tot)} | ${M(e.dep)} | ${e.note} |`);
  lines.push(`| **kurulum + dövüş + evrim tek işlemde** | | **${M(f.tot + s.tot + e.tot)}** | **${M(f.dep + s.dep + e.dep)}** | sınır 8M / 3,5M |`);
  return { md: lines.join('\n'), fight: f, setup: s, evo: e, total: f.tot + s.tot + e.tot, depth: f.dep + s.dep + e.dep };
}

// ---------- ikinci geçiş: yeniden düzenlenmiş işlem (tek işlem: meydan okuyanın kurulumu + dövüş + evrim) ----------
// (a) girdi denetimi paralel; sonda "geçersizse meydan okuyan kaybeder" tek select. (c) savunanın hazırlığı kendi son
// işleminde saklı. (d) sahibine özel çubuklar derinlik zincirinin dışında. Derinlik: bağımsız kollar paralel, en uzun kol sayılır.
const P = (ops) => ops.reduce((s, [op, n]) => s + (PRICE[op] ?? ASSUMED[op]) * n, 0);
export function hcuTx(rule, single = false) {
  const R = rule.rounds, H = 2 * R, rows = [];
  const add = (ad, ops, dep, kol, note = '') => rows.push({ ad, ops: ops.map(([o, n]) => `${n} ${o}`).join(' + '), tot: P(ops), dep: P(dep), kol, note });
  // kurulum (yalnız meydan okuyan)
  add('girdi denetimi (paralel kol; sonuç en sonda tek select)', [['add', 3], ['eq', 1], ['gt', 4], ['or', 4], ['select', 4]], [], 'paralel');
  const aff = []; for (let i = 0; i < 4; i++) { const q = rule.affQ[i]; if (q === 1 || q === 2) aff.push(['shr', 1], ['add', 1]); else if (q === 3) aff.push(['shr', 2], ['add', 2]); else if (q >= 4) aff.push(['add', 1]); if (rule.affF[i]) aff.push(['add', 1]); aff.push(['select', 1]); }
  if (rule.focusMode) add('odak: odak = yatkınlık mı (1 eq), uyum artısı özelliğe (4 add + 4 select), odak girdisi denetimi (1 gt)', [['eq', 1], ['add', 4], ['select', 4], ['gt', 1]], [['eq', 1], ['add', 1], ['select', 1]], 'kurulum');
  else add('yatkınlık (yatkınlık bitleri doğumda)', aff, [['shr', 1], ['add', 2], ['select', 1]], 'kurulum');
  if (rule.affFit) add('uyum: özellik en yüksek mi (3 max + 4 eq), değilse artı yarım (4 shr + 4 select)', [['max', 3], ['eq', 4], ['shr', 4], ['select', 4]], [['max', 2], ['eq', 1], ['select', 1]], 'kurulum');
  if (rule.hpKnee) add('can (azalan getiri): taban + k·min(Can,d) + k2·max(Can−d,0)', [['min', 1], ['sub', 1], ['max', 1], ['shl', 2], ['add', 2]], [['min', 1], ['shl', 1], ['add', 2]], 'kurulum');
  else add('can = taban + k·Can', [['shl', 1], ['add', 2]], [['shl', 1], ['add', 1]], 'kurulum');
  add('çubuk eşikleri (yarı, çeyrek)', [['shr', 2]], [], 'paralel');
  if (rule.armorMode === 'pw') add('Zırh eğrisi T = max(16 − 2·Zırh, 10 − Zırh>>1, 4)', [['shl', 1], ['sub', 2], ['shr', 1], ['max', 2]], [['shl', 1], ['sub', 1], ['max', 2]], 'kurulum');
  else if (rule.armorMode === 'table') add('Zırh tablosu (15 eq + 15 select)', [['eq', 15], ['select', 15]], [['eq', 1], ['select', 4]], 'kurulum');
  else if (rule.armorMode === 'sub') add('Zırh payı', [['shr', 1]], [['shr', 1]], 'kurulum');
  add('taban + Güç', [['add', 1]], [], 'kurulum-paralel');
  if (!single) add('evrim (iki tahmin) ve evrim artısı (yalnız evrim dövüşünde)', [['eq', 2], ['select', 6], ['add', 2]], [['eq', 1], ['select', 2], ['add', 1]], 'kurulum');
  else add('evrim (tek tahmin) ve artısı', [['eq', 1], ['select', 4], ['add', 2]], [['eq', 1], ['select', 2], ['add', 1]], 'kurulum');
  // dövüş: vuruş tabanı kolu, element kolu, hız kolu paralel
  const coreOps = rule.armorMode === 'pw' || rule.armorMode === 'table' || rule.armorMode === 'mult' ? [['cast', 4], ['mul16', 2], ['shr16', 2]] : [['sub', 2]];
  add('vuruş tabanı (iki taraf)', coreOps, coreOps.map(([o]) => [o, 1]), 'dövüş-kol');
  add('element ilişkisi ve artısı', [['eq', 2], ['select', 4]], [['eq', 1], ['select', 2]], 'dövüş-kol2');
  if (rule.arena) add('arena = benim elementim mi (açık arena)', [['eq', 2], ['select', 2]], [['eq', 1], ['select', 1]], 'dövüş-kol2');
  const sp = [['gt', 1], ['sub', 2]], spD = [['sub', 1], ['gt', 1]];
  if (rule.atilimX && rule.atilimT < 20) { sp.push(['gt', 2], ['select', 2]); spD.push(['gt', 1], ['select', 1]); }
  if (rule.roundX && rule.roundT < 20) { sp.push(['gt', 2], ['select', 2]); spD.push(['select', 1]); }
  if (rule.speedLin) { sp.push(['shl', 2], ['shr', 2], ['min', 2], ['select', 2]); spD.push(['shl', 1], ['shr', 1], ['min', 1], ['select', 1]); }
  if (rule.spNum || rule.spOnce) { sp.push(['select', 2], ['shl', 2], ['min', 2]); spD.push(['select', 1], ['shl', 1], ['min', 1]); }
  if (rule.spOnce) { sp.push(['rand', 2], ['gt', 2]); spD.push(['gt', 1]); }
  if (rule.spOnce && rule.spOnceBase) { sp.push(['shr', 2], ['add', 2], ['select', 2]); spD.push(['shr', 1], ['add', 1], ['select', 1]); }
  add('hız: sıra, atılım, artılar, kritik eşiği', sp, spD, 'dövüş-kol3');
  add('artıları tabana ekle (element, arena, hız, evrim)', [['add', 8]], [['add', 3]], 'dövüş');
  const hit = [['rand', 1], ['add', 1]], hitD = [['add', 1]];
  if (rule.spNum) { hit.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); hitD.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); }
  if (rule.spOnce && !rule.spOnceBase) { hit.push(['shr', 1], ['add', 1], ['select', 1]); hitD.push(['shr', 1], ['add', 1], ['select', 1]); }
  add(`${H} vuruş (zar${rule.spNum ? ', vuruş başına kritik' : rule.spOnce ? (rule.spOnceBase ? ', dövüşte tek kritik (tabanda, önceden)' : ', dövüşte tek kritik') : ''})`, hit.map(([o, n]) => [o, n * H]), hitD.map(([o, n]) => [o, n * R]), 'dövüş');
  // 1. turda da bayılma olabilir (kritik ve tablolu Zırhla en büyük vuruş en küçük canı aşar): bütün turlarda denetim
  add(`${R} tur bayılma ve can`, [['gt', 2 * R], ['select', 4 * R], ['min', 2 * R], ['sub', 2 * R]], [['gt', R], ['select', 2 * R], ['min', R], ['sub', R]], 'dövüş');
  add('baygın varsa sonraki turda vuruş yok', [['eq', 2], ['or', 1], ['select', 2]], [['eq', 1], ['or', 1], ['select', 1]], 'dövüş');
  add('sonuç + geçersiz girdi seçimi', [['gt', 1], ['select', 1]], [['gt', 1], ['select', 1]], 'dövüş');
  add('sahibine özel çubuklar (12 gt) ve ilişki/arena yazısı', [['gt', 12], ['eq', 2]], [], 'paralel');
  const tot = rows.reduce((s, r) => s + r.tot, 0);
  // derinlik: kurulum zinciri → max(vuruş tabanı kolu, element kolu, hız kolu) → dövüş zinciri
  const sum = (k) => rows.filter((r) => r.kol === k).reduce((s, r) => s + r.dep, 0);
  const dep = sum('kurulum') + Math.max(sum('dövüş-kol'), sum('dövüş-kol2'), sum('dövüş-kol3')) + sum('dövüş');
  const fightTot = rows.filter((r) => r.kol.startsWith('dövüş') || r.ad.startsWith('sahibine')).reduce((s, r) => s + r.tot, 0);
  return { rows, tot, dep, fightTot };
}
export function hcuTxMd(rule, single = false) {
  const h = hcuTx(rule, single), M = (x) => (x / 1e6).toFixed(2) + 'M';
  const L = ['| adım | işlemler | toplam | derinliğe katkı | kol |', '|---|---|---|---|---|'];
  for (const r of h.rows) L.push(`| ${r.ad} | ${r.ops} | ${M(r.tot)} | ${r.dep ? M(r.dep) : 'paralel'} | ${r.kol} |`);
  L.push(`| **tek işlem toplamı** | | **${M(h.tot)}** | **${M(h.dep)}** (en uzun zincir) | sınır 12M / 4M |`);
  return { md: L.join('\n'), ...h };
}
