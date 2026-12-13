// HCU count: the battle and the setup of a rule shape, operation by operation. Total and sequential depth separately.
// Unit prices from the table in the brief (euint8, encrypted-encrypted). Every price not in the table is marked "assumed".
export const PRICE = {
  add: 88000, sub: 91000, mul: 150000, min: 119000, max: 121000, shr: 92000, shl: 92000,
  eq: 55000, gt: 59000, select: 55000, rand: 23000, add16: 93000, mul16: 222000, eq16: 83000, and: 25000, or: 25000,
};
// Assumptions: encrypted × plaintext-constant operations are counted at the encrypted-encrypted price (an upper bound);
// euint16 shift and subtraction at the euint8 price + 5%; the euint8 → euint16 cast at 30,000 (not in the table).
export const ASSUMED = { shr16: 97000, sub16: 96000, cast: 30000 };

function row(name, ops, depthOps, note = '') {
  const tot = ops.reduce((s, [op, n]) => s + (PRICE[op] ?? ASSUMED[op]) * n, 0);
  const dep = depthOps.reduce((s, [op, n]) => s + (PRICE[op] ?? ASSUMED[op]) * n, 0);
  const vars = ops.filter(([op]) => PRICE[op] === undefined).map(([op]) => op);
  return { name, ops: ops.map(([op, n]) => `${n} ${op}`).join(' + '), tot, dep, note: note + (vars.length ? ` [assumed: ${vars.join(', ')}]` : '') };
}

// Battle (both sides). R rounds, two hits per round.
export function hcuFight(rule) {
  const R = rule.rounds, H = 2 * R; // number of hits
  const rows = [];
  rows.push(row('element relation', [['eq', 2]], [['eq', 1]], 'is the opponent\'s element the one I beat; "the element I beat" is computed once at birth'));
  if (rule.elem.some((x) => x !== 0)) rows.push(row('additive element bonus', [['select', 4]], [['select', 2]]));
  if (rule.arena) rows.push(row('arena (plaintext) = my element?, bonus', [['eq', 2], ['select', 2], ['add', 2]], [['eq', 1], ['select', 1], ['add', 1]], 'the arena is a plaintext number, the comparison is encrypted-plaintext'));
  if (rule.armorMode === 'sub') rows.push(row('hit base (plain subtraction)', [['sub', 2], ['add', 2]], [['sub', 1], ['add', 1]], '"base + Power" and the Armor share are ready from the setup'));
  else if (rule.armorMode === 'mult') rows.push(row('hit base (multiplicative Armor)', [['cast', 4], ['sub16', 2], ['mul16', 2], ['shr16', 2], ['add', 2]], [['cast', 1], ['sub16', 1], ['mul16', 1], ['shr16', 1], ['add', 1]]));
  else if (rule.armorMode === 'table') rows.push(row('hit base (table Armor: (base + Power) × T[opponent Armor] >> 4)', [['cast', 4], ['mul16', 2], ['shr16', 2], ['add', 2]], [['cast', 1], ['mul16', 1], ['shr16', 1], ['add', 1]], 'T[Armor] is ready from the defender\'s setup'));
  else rows.push(row('hit base', [['add', 2]], [['add', 1]], '"base + Power" is ready from the setup'));
  // speed
  const spd = [['gt', 1]], spdD = [['gt', 1]];
  if (rule.surgeX && rule.surgeT < 20) { spd.push(['sub', 2], ['gt', 2], ['select', 2], ['add', 2]); spdD.push(['sub', 1], ['gt', 1], ['select', 1]); }
  if (rule.roundX && rule.roundT < 20) { spd.push(['gt', 2], ['select', 2], ['add', 2]); spdD.push(['gt', 1], ['select', 1], ['add', 1]); }
  rows.push(row('speed: who strikes first, surge / per-round bonus', spd, spdD));
  if (rule.speedLin) rows.push(row('speed bonus: (lead × k) >> 2 on every hit of the faster side, capped', [['sub', 2], ['gt', 1], ['select', 2], ['shl', 2], ['shr', 2], ['min', 2], ['add', 2]], [['sub', 1], ['select', 1], ['shl', 1], ['shr', 1], ['min', 1], ['add', 1]], 'computed once, added the same to all three rounds'));
  if (rule.spNum) rows.push(row('speed crit threshold (lead × k, at most 16)', [['sub', 2], ['select', 2], ['shl', 2], ['min', 2]], [['sub', 1], ['select', 1], ['shl', 1], ['min', 1]]));
  // per hit
  const hit = [['rand', 1], ['add', 1]], hitD = [['add', 1]];
  if (rule.ecP || rule.egP) { hit.push(['gt', 2], ['and', 2], ['select', 2], ['add', 1], ['sub', 1]); hitD.push(['gt', 1], ['and', 1], ['select', 2], ['add', 1]); }
  if (rule.spNum) { hit.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); hitD.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); }
  if (rule.armorMode === 'prob') { hit.push(['gt', 1], ['shr', 1], ['sub', 1], ['select', 1]); hitD.push(['gt', 1], ['shr', 1], ['sub', 1], ['select', 1]); }
  const mul = (ops, k) => ops.map(([o, n]) => [o, n * k]);
  rows.push(row(`hits (${H} hits; the die bit by bit from one random number, events from other bits of the same number)`, mul(hit, H), mul(hitD, R), 'the two hits of a round are computed in parallel; depth counts one hit per round'));
  // HP and fainting
  rows.push(row('round 1 HP (no fainting)', [['sub', 2]], [['sub', 1]]));
  const ko = [['gt', 2], ['select', 4], ['min', 2], ['sub', 2]], koD = [['gt', 1], ['select', 2], ['min', 1], ['sub', 1]];
  rows.push(row(`${R - 1} rounds of fainting and HP`, mul(ko, R - 1), mul(koD, R - 1)));
  if (R >= 3) rows.push(row('no hit in the next round once a side has fainted', mul([['eq', 2], ['or', 1], ['select', 2]], R - 2), mul([['eq', 1], ['or', 1], ['select', 1]], R - 2)));
  if (rule.cbX) rows.push(row('comeback (below a quarter, once)', mul([['gt', 1], ['and', 1], ['select', 1], ['add', 1], ['or', 1]], 2 * (R - 1)), mul([['gt', 1], ['and', 1], ['select', 1], ['add', 1]], R - 1)));
  rows.push(row('result', rule.endMode === 'frac' ? [['cast', 4], ['mul16', 2], ['gt', 1]] : [['gt', 1]], rule.endMode === 'frac' ? [['cast', 1], ['mul16', 1], ['gt', 1]] : [['gt', 1]]));
  rows.push(row('owner-only bars (quarter steps; thresholds ready from the setup)', [['gt', 4 * R], ['eq', 2]], [['gt', 1]], 'parallel'));
  const tot = rows.reduce((s, r) => s + r.tot, 0), dep = rows.reduce((s, r) => s + r.dep, 0);
  return { rows, tot, dep };
}

export function hcuSetup(rule) {
  const rows = [];
  rows.push(row('input check (sum 16, each ≤ 8; otherwise a zero setup)', [['add', 3], ['eq', 1], ['gt', 4], ['or', 4], ['select', 4]], [['add', 2], ['eq', 1], ['or', 2], ['select', 1]]));
  // affinity: per stat, shift and add by q, flat bonus, select
  const per = (q, f) => { const o = []; if (q === 1 || q === 2) o.push(['shr', 1], ['add', 1]); else if (q === 3) o.push(['shr', 2], ['add', 2]); else if (q === 4) o.push(['add', 1]); if (f) o.push(['add', 1]); o.push(['select', 1]); return o; };
  const affOps = [], affD = [];
  for (let i = 0; i < 4; i++) { affOps.push(...per(rule.affQ[i], rule.affF[i])); }
  affD.push(['shr', 1], ['add', 2], ['select', 1]);
  rows.push(row('affinity (per stat; the "is this the affinity" bits at birth)', affOps, affD));
  const prep = [['add', 2], ['shl', 1], ['add', 1], ['gt', 0]];
  if (rule.armorMode === 'sub') prep.push(['shr', 1]);
  if (rule.armorMode === 'prob') prep.push(['shl', 1]);
  rows.push(row('preparation (base + Power, HP, Armor share or glance threshold, bar thresholds)', [...prep, ['shr', 2], ['add', 1]], [['add', 1], ['shl', 1], ['add', 1]]));
  if (rule.armorMode === 'table') rows.push(row('Armor table T[Armor] (plaintext constants; eq + select, as a tree)', [['eq', 15], ['select', 15]], [['eq', 1], ['select', 4]]));
  rows.push(row('evolution bonus (if any: select by evolution class)', [['select', 2], ['add', 2]], [['select', 1], ['add', 1]]));
  const tot = rows.reduce((s, r) => s + r.tot, 0), dep = rows.reduce((s, r) => s + r.dep, 0);
  return { rows, tot, dep };
}

export function hcuEvolve(rule, single) {
  return row(single ? 'evolution (one guess)' : 'evolution (two guesses: element and affinity)', single ? [['eq', 1], ['select', 2]] : [['eq', 2], ['and', 1], ['or', 1], ['select', 4]], single ? [['eq', 1], ['select', 1]] : [['eq', 1], ['and', 1], ['select', 2]], 'the guesses are plaintext numbers; the result class (Radiant / Plain / Scarred) and the element are revealed');
}

export function hcuReport(rule, single) {
  const f = hcuFight(rule), s = hcuSetup(rule), e = hcuEvolve(rule, single);
  const M = (x) => (x / 1e6).toFixed(2) + 'M';
  const lines = ['| step | operations | total | sequential depth | note |', '|---|---|---|---|---|'];
  for (const r of f.rows) lines.push(`| ${r.name} | ${r.ops} | ${M(r.tot)} | ${M(r.dep)} | ${r.note} |`);
  lines.push(`| **battle total** | | **${M(f.tot)}** | **${M(f.dep)}** | limit 5M / 3M |`);
  for (const r of s.rows) lines.push(`| ${r.name} | ${r.ops} | ${M(r.tot)} | ${M(r.dep)} | ${r.note} |`);
  lines.push(`| ${e.name} | ${e.ops} | ${M(e.tot)} | ${M(e.dep)} | ${e.note} |`);
  lines.push(`| **setup + battle + evolution in one transaction** | | **${M(f.tot + s.tot + e.tot)}** | **${M(f.dep + s.dep + e.dep)}** | limit 8M / 3.5M |`);
  return { md: lines.join('\n'), fight: f, setup: s, evo: e, total: f.tot + s.tot + e.tot, depth: f.dep + s.dep + e.dep };
}

// ---------- second pass: the reorganized transaction (one transaction: the challenger's setup + battle + evolution) ----------
// (a) the input check runs in parallel; at the end a single select "if invalid, the challenger loses". (c) the defender's
// preparation is stored by its own last transaction. (d) the owner-only bars are outside the depth chain. Depth: independent
// branches run in parallel, the longest branch counts.
const P = (ops) => ops.reduce((s, [op, n]) => s + (PRICE[op] ?? ASSUMED[op]) * n, 0);
export function hcuTx(rule, single = false) {
  const R = rule.rounds, H = 2 * R, rows = [];
  const add = (name, ops, dep, branch, note = '') => rows.push({ name, ops: ops.map(([o, n]) => `${n} ${o}`).join(' + '), tot: P(ops), dep: P(dep), branch, note });
  // setup (challenger only)
  add('input check (parallel branch; the result is one select at the end)', [['add', 3], ['eq', 1], ['gt', 4], ['or', 4], ['select', 4]], [], 'parallel');
  const aff = []; for (let i = 0; i < 4; i++) { const q = rule.affQ[i]; if (q === 1 || q === 2) aff.push(['shr', 1], ['add', 1]); else if (q === 3) aff.push(['shr', 2], ['add', 2]); else if (q >= 4) aff.push(['add', 1]); if (rule.affF[i]) aff.push(['add', 1]); aff.push(['select', 1]); }
  if (rule.focusMode) add('focus: focus = affinity? (1 eq), attunement bonus to the stat (4 add + 4 select), focus input check (1 gt)', [['eq', 1], ['add', 4], ['select', 4], ['gt', 1]], [['eq', 1], ['add', 1], ['select', 1]], 'setup');
  else add('affinity (affinity bits at birth)', aff, [['shr', 1], ['add', 2], ['select', 1]], 'setup');
  if (rule.affFit) add('affinity fit: is the stat the highest (3 max + 4 eq), else half the bonus (4 shr + 4 select)', [['max', 3], ['eq', 4], ['shr', 4], ['select', 4]], [['max', 2], ['eq', 1], ['select', 1]], 'setup');
  if (rule.hpKnee) add('HP (diminishing returns): base + k·min(Vitality,d) + k2·max(Vitality−d,0)', [['min', 1], ['sub', 1], ['max', 1], ['shl', 2], ['add', 2]], [['min', 1], ['shl', 1], ['add', 2]], 'setup');
  else add('HP = base + k·Vitality', [['shl', 1], ['add', 2]], [['shl', 1], ['add', 1]], 'setup');
  add('bar thresholds (half, quarter)', [['shr', 2]], [], 'parallel');
  if (rule.armorMode === 'pw') add('Armor curve T = max(16 − 2·Armor, 10 − Armor>>1, 4)', [['shl', 1], ['sub', 2], ['shr', 1], ['max', 2]], [['shl', 1], ['sub', 1], ['max', 2]], 'setup');
  else if (rule.armorMode === 'table') add('Armor table (15 eq + 15 select)', [['eq', 15], ['select', 15]], [['eq', 1], ['select', 4]], 'setup');
  else if (rule.armorMode === 'sub') add('Armor share', [['shr', 1]], [['shr', 1]], 'setup');
  add('base + Power', [['add', 1]], [], 'setup-parallel');
  if (!single) add('evolution (two guesses) and evolution bonus (only in the evolution battle)', [['eq', 2], ['select', 6], ['add', 2]], [['eq', 1], ['select', 2], ['add', 1]], 'setup');
  else add('evolution (one guess) and its bonus', [['eq', 1], ['select', 4], ['add', 2]], [['eq', 1], ['select', 2], ['add', 1]], 'setup');
  // battle: the hit-base branch, the element branch and the speed branch run in parallel
  const coreOps = rule.armorMode === 'pw' || rule.armorMode === 'table' || rule.armorMode === 'mult' ? [['cast', 4], ['mul16', 2], ['shr16', 2]] : [['sub', 2]];
  add('hit base (both sides)', coreOps, coreOps.map(([o]) => [o, 1]), 'fight-branch');
  add('element relation and bonus', [['eq', 2], ['select', 4]], [['eq', 1], ['select', 2]], 'fight-branch2');
  if (rule.arena) add('arena = my element? (plaintext arena)', [['eq', 2], ['select', 2]], [['eq', 1], ['select', 1]], 'fight-branch2');
  const sp = [['gt', 1], ['sub', 2]], spD = [['sub', 1], ['gt', 1]];
  if (rule.surgeX && rule.surgeT < 20) { sp.push(['gt', 2], ['select', 2]); spD.push(['gt', 1], ['select', 1]); }
  if (rule.roundX && rule.roundT < 20) { sp.push(['gt', 2], ['select', 2]); spD.push(['select', 1]); }
  if (rule.speedLin) { sp.push(['shl', 2], ['shr', 2], ['min', 2], ['select', 2]); spD.push(['shl', 1], ['shr', 1], ['min', 1], ['select', 1]); }
  if (rule.spNum || rule.spOnce) { sp.push(['select', 2], ['shl', 2], ['min', 2]); spD.push(['select', 1], ['shl', 1], ['min', 1]); }
  if (rule.spOnce) { sp.push(['rand', 2], ['gt', 2]); spD.push(['gt', 1]); }
  if (rule.spOnce && rule.spOnceBase) { sp.push(['shr', 2], ['add', 2], ['select', 2]); spD.push(['shr', 1], ['add', 1], ['select', 1]); }
  add('speed: order, surge, bonuses, crit threshold', sp, spD, 'fight-branch3');
  add('add the bonuses to the base (element, arena, speed, evolution)', [['add', 8]], [['add', 3]], 'fight');
  const hit = [['rand', 1], ['add', 1]], hitD = [['add', 1]];
  if (rule.spNum) { hit.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); hitD.push(['gt', 1], ['shr', 1], ['add', 1], ['select', 1]); }
  if (rule.spOnce && !rule.spOnceBase) { hit.push(['shr', 1], ['add', 1], ['select', 1]); hitD.push(['shr', 1], ['add', 1], ['select', 1]); }
  add(`${H} hits (die${rule.spNum ? ', crit per hit' : rule.spOnce ? (rule.spOnceBase ? ', one crit per battle (on the base, in advance)' : ', one crit per battle') : ''})`, hit.map(([o, n]) => [o, n * H]), hitD.map(([o, n]) => [o, n * R]), 'fight');
  // fainting can happen in round 1 too (with crits and table Armor the largest hit exceeds the smallest HP): check every round
  add(`${R} rounds of fainting and HP`, [['gt', 2 * R], ['select', 4 * R], ['min', 2 * R], ['sub', 2 * R]], [['gt', R], ['select', 2 * R], ['min', R], ['sub', R]], 'fight');
  add('no hit in the next round once a side has fainted', [['eq', 2], ['or', 1], ['select', 2]], [['eq', 1], ['or', 1], ['select', 1]], 'fight');
  add('result + invalid-input select', [['gt', 1], ['select', 1]], [['gt', 1], ['select', 1]], 'fight');
  add('owner-only bars (12 gt) and the relation/arena text', [['gt', 12], ['eq', 2]], [], 'parallel');
  const tot = rows.reduce((s, r) => s + r.tot, 0);
  // depth: setup chain → max(hit-base branch, element branch, speed branch) → battle chain
  const sum = (k) => rows.filter((r) => r.branch === k).reduce((s, r) => s + r.dep, 0);
  const dep = sum('setup') + Math.max(sum('fight-branch'), sum('fight-branch2'), sum('fight-branch3')) + sum('fight');
  const fightTot = rows.filter((r) => r.branch.startsWith('fight') || r.name.startsWith('owner-only')).reduce((s, r) => s + r.tot, 0);
  return { rows, tot, dep, fightTot };
}
export function hcuTxMd(rule, single = false) {
  const h = hcuTx(rule, single), M = (x) => (x / 1e6).toFixed(2) + 'M';
  const L = ['| step | operations | total | depth contribution | branch |', '|---|---|---|---|---|'];
  for (const r of h.rows) L.push(`| ${r.name} | ${r.ops} | ${M(r.tot)} | ${r.dep ? M(r.dep) : 'parallel'} | ${r.branch} |`);
  L.push(`| **one-transaction total** | | **${M(h.tot)}** | **${M(h.dep)}** (longest chain) | limit 12M / 4M |`);
  return { md: L.join('\n'), ...h };
}
