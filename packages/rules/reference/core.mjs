// Imago battle rule: reference simulation (core).
// No dependencies; Node 24. A rule is a parameter object; the same measurement suite applies to every rule shape.
// A battle's win probability is computed EXACTLY over the dice (no sampling): for each side, the distribution of
// "in which round it knocks the opponent out" and, if it does not, the distribution of its total damage;
// the two sides' dice are independent, so the two distributions are combined.

export const STAT = ['Power', 'Armor', 'Speed', 'Vitality'];
export const ELEM = ['Fire', 'Grass', 'Earth', 'Water'];

// ---------- seeded randomness ----------
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- setups ----------
export function setupsFor(budget = 16, max = 8) {
  const out = [];
  for (let p = 0; p <= max; p++) for (let a = 0; a <= max; a++) for (let s = 0; s <= max; s++) {
    const h = budget - p - a - s;
    if (h >= 0 && h <= max) out.push([p, a, s, h]);
  }
  return out;
}
export const SETUPS = setupsFor(16, 8); // 489
export const ALL_SETUPS = SETUPS.slice();
// For a coarse scan: only setups with even values (85). The array is changed in place; every module sees the same array.
export function useSetups(mode) { const list = mode === 'coarse' ? ALL_SETUPS.filter((x) => x.every((v) => v % 2 === 0)) : ALL_SETUPS; SETUPS.length = 0; SETUPS.push(...list); return SETUPS.length; }
export const fmt = (s) => s.join('-');

// ---------- rule ----------
// v2: the earlier "battle rule v2" of the design notes (card F32), verbatim.
export function ruleV2() {
  return {
    name: 'v2 (then current)',
    rounds: 3, dieBits: 2,           // die 0..3
    hitBase: 6,
    armorMode: 'sub', armorNum: 1, armorShift: 1, // (Armor*1)>>1 is subtracted from the hit
    armorK: 16, armorSh: 4,          // for the multiplicative mode: ((base+Power)*(K-Armor))>>sh
    hpBase: 34, hpMul: 2,
    elem: [4, 2, 0],                 // hit bonus when superior / neutral / weak
    arena: 0,                        // hit bonus when the arena element = the creature's element
    surgeT: 4, surgeX: 4,            // speed lead >= T: the faster side gets +X in round 1 (surge)
    roundT: 99, roundX: 0,           // speed lead >= T: the faster side gets +X in every round
    affQ: [2, 2, 2, 2],              // affinity stat: x + (x*q)>>2  (q=2 -> x1.5)
    affF: [0, 0, 0, 0],              // flat bonus to the affinity stat
    endMode: 'abs',                  // after 3 rounds: remaining HP (abs) or remaining HP fraction (frac)
  };
}

// ---------- element relation ----------
// Fire(0) > Grass(1) > Earth(2) > Water(3) > Fire(0)
export function rel(a, b) { // 0 superior, 1 neutral, 2 weak  (a against b)
  if (b === (a + 1) % 4) return 0;
  if (a === (b + 1) % 4) return 2;
  return 1;
}

// Distribution of the element + arena bonus pairs while both natures are unknown.
// relFilter: null or 0/1/2 (A's relation)
export function bonusPairs(rule, relFilter = null) {
  const m = new Map();
  let tot = 0;
  for (let eB = 0; eB < 4; eB++) for (let ar = 0; ar < 4; ar++) {
    const r = rel(0, eB);
    if (relFilter !== null && r !== relFilter) continue;
    const bA = rule.elem[r] + (ar === 0 ? rule.arena : 0);
    const bB = rule.elem[2 - r] + (ar === eB ? rule.arena : 0);
    const k = bA + ',' + bB + ',' + r;
    m.set(k, (m.get(k) || 0) + 1); tot++;
  }
  return [...m.entries()].map(([k, c]) => { const [a, b, r] = k.split(',').map(Number); return { bA: a, bB: b, rA: r, w: c / tot }; });
}

// Are there probabilistic steps (they need the general exact path)
export function hasProcs(rule) {
  return (rule.ecP || 0) > 0 || (rule.egP || 0) > 0 || rule.armorMode === 'prob' || (rule.spNum || 0) > 0 || (rule.spOnce || 0) > 0;
}

// Armor table (c): hit × T[Armor] >> 4, T = 16·c/(c+Armor) rounded (plaintext constants; picked with a select chain)
export function armorTable(c) { const T = []; for (let a = 0; a <= 24; a++) T.push(Math.round(16 * c / (c + a))); return T; }

// ---------- effective stats ----------
// mod: evolution effect { pts:[4] raw points, hit: hit bonus, hp: HP bonus }
export function profile(setup, aff, rule, mod) {
  const e = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    let x = setup[i] + (mod && mod.pts ? mod.pts[i] : 0);
    if (x < 0) x = 0;
    if (i === aff && !rule.focusMode) {
      let boost = ((x * rule.affQ[i]) >> 2) + rule.affF[i];
      // affinity fit: the affinity bonus is full only if that stat is the setup's highest (or tied highest), else half
      if (rule.affFit && setup[i] < Math.max(setup[0], setup[1], setup[2], setup[3])) boost >>= 1;
      x = x + boost;
    }
    e[i] = x;
  }
  // focus mechanism: if the focus equals the hidden affinity (aff = that stat), that stat's attunement bonus; else (aff = 4) no bonus
  let fHit = 0, fHp = 0;
  if (rule.focusMode && aff >= 0 && aff < 4) {
    const fb = rule.fB;
    // Power: effective points (fPpts) or a direct hit bonus
    if (aff === 0) { if (rule.fPpts) e[0] += fb[0]; else fHit = fb[0]; } else if (aff === 1) e[1] += fb[1]; else if (aff === 2) e[2] += fb[2]; else fHp = fb[3];
  }
  return {
    P: e[0], A: e[1], S: e[2], H: e[3],
    hp: rule.hpBase + (rule.hpKnee ? rule.hpMul * Math.min(e[3], rule.hpKnee) + (rule.hpMul2 || 0) * Math.max(e[3] - rule.hpKnee, 0) : rule.hpMul * e[3]) + (mod && mod.hp ? mod.hp : 0) + fHp,
    hit: (mod && mod.hit ? mod.hit : 0) + fHit,
  };
}

export function coreDmg(rule, P, Aopp) {
  if (rule.armorMode === 'sub') return rule.hitBase + P - ((Aopp * rule.armorNum) >> rule.armorShift);
  if (rule.armorMode === 'prob') return rule.hitBase + P; // Armor glances with a probability (in the hit distribution)
  if (rule.armorMode === 'pw') { const T = Math.max(16 - 2 * Aopp, (rule.pwB ?? 10) - (Aopp >> 1), rule.pwF ?? 4); return ((rule.hitBase + P) * T) >> 4; } // piecewise linear: max(16 − 2·Armor, 10 − Armor/2, 4)
  if (rule.armorMode === 'table') { if (!rule._T) rule._T = armorTable(rule.armorC); return ((rule.hitBase + P) * rule._T[Aopp]) >> 4; }
  // multiplicative
  return ((rule.hitBase + P) * (rule.armorK - Aopp)) >> rule.armorSh;
}

// ---------- general exact computation for probabilistic steps ----------
// Distribution of a single hit: die, element event ("super effective" / "glanced"), speed crit, Armor glance.
const MAXV = 128;
const dense = new Float64Array(MAXV);
function hitDistCompact(rule, base, relMe, scN, agN) {
  const D = 1 << rule.dieBits;
  dense.fill(0);
  const ecP = relMe === 0 ? (rule.ecP || 0) / 16 : 0;
  const egP = relMe === 2 ? (rule.egP || 0) / 16 : 0;
  const scP = scN / 16, agP = agN / 32;
  const apSh = rule.apSh || 1;
  const add = (v, p) => { dense[v < 0 ? 0 : v > MAXV - 1 ? MAXV - 1 : v] += p; };
  for (let d = 0; d < D; d++) {
    const v0 = base + d;
    const evs = [[v0, 1 - ecP - egP]];
    if (ecP > 0) evs.push([v0 + rule.ecX, ecP]);
    if (egP > 0) evs.push([Math.max(0, v0 - rule.egX), egP]);
    for (const [v1, p1] of evs) {
      const cr = scP > 0 ? [[v1, 1 - scP], [v1 + (v1 >> 1), scP]] : [[v1, 1]];
      for (const [v2, p2] of cr) {
        if (agP > 0) { add(v2, p1 * p2 * (1 - agP) / D); add(v2 - (v2 >> apSh), p1 * p2 * agP / D); }
        else add(v2, p1 * p2 / D);
      }
    }
  }
  const vals = [], probs = [];
  for (let v = 0; v < MAXV; v++) if (dense[v] > 0) { vals.push(v); probs.push(dense[v]); }
  return { vals: Int32Array.from(vals), probs: Float64Array.from(probs) };
}
function getDist(rule, base, relMe, scN, agN) {
  if (!rule._dc) rule._dc = new Map();
  const k = ((base * 3 + relMe) * 17 + scN) * 33 + agN;
  let d = rule._dc.get(k);
  if (!d) { d = hitDistCompact(rule, base, relMe, scN, agN); rule._dc.set(k, d); }
  return d;
}

const gc1 = new Float64Array(256), gc2 = new Float64Array(256);
// One side's result: cross[r] = probability of a knockout in round r; res[c] = probability of total c without a knockout; cdf.
function sideGen(rule, bases, me, opp, relMe, oppHP, scForce) {
  const dS = me.S - opp.S;
  if (rule.spOnce && scForce === undefined && dS > 0) {
    // one roll at the start of the battle: all hits of the faster side are x1.5 together, or none of them
    const p = Math.min(16, dS * rule.spOnce) / 16;
    // spOnceBase: the crit applies to the hit base only (base × 1.5, before the die is added); computed once
    const a = rule.spOnceBase ? sideGen(rule, Int32Array.from(bases, (x) => x + (x >> 1)), me, opp, relMe, oppHP, 0) : sideGen(rule, bases, me, opp, relMe, oppHP, 16);
    const b = sideGen(rule, bases, me, opp, relMe, oppHP, 0);
    const res = a.res.map((x, i) => p * x + (1 - p) * b.res[i]);
    const cdf = a.cdf.map((x, i) => p * x + (1 - p) * b.cdf[i]);
    return { cross: a.cross.map((x, i) => p * x + (1 - p) * b.cross[i]), res, cdf };
  }
  const scN = scForce !== undefined ? scForce : (rule.spNum || 0) > 0 && dS > 0 ? Math.min(16, dS * rule.spNum) : 0;
  const agN = rule.armorMode === 'prob' ? Math.min(32, opp.A * rule.apNum) : 0;
  const R = rule.rounds;
  let key = relMe * 17 + scN; key = key * 33 + agN; key = key * 256 + oppHP;
  for (let r = 0; r < R; r++) key = key * 130 + bases[r];
  if (!rule._sc) rule._sc = new Map();
  let s = rule._sc.get(key);
  if (s) return s;
  let cur = gc1, nxt = gc2;
  cur.fill(0, 0, oppHP); cur[0] = 1;
  const cross = new Float64Array(R);
  for (let r = 0; r < R; r++) {
    const { vals, probs } = getDist(rule, bases[r], relMe, scN, agN);
    nxt.fill(0, 0, oppHP);
    let cr = 0;
    for (let c = 0; c < oppHP; c++) {
      const p = cur[c]; if (p === 0) continue;
      for (let i = 0; i < vals.length; i++) {
        const n = c + vals[i];
        if (n >= oppHP) cr += p * probs[i]; else nxt[n] += p * probs[i];
      }
    }
    cross[r] = cr;
    const t = cur; cur = nxt; nxt = t;
  }
  const res = Float64Array.from(cur.subarray(0, oppHP));
  const cdf = new Float64Array(oppHP + 1); // cdf[j] = P(res < j)
  for (let j = 0; j < oppHP; j++) cdf[j + 1] = cdf[j] + res[j];
  s = { cross, res, cdf };
  if (rule._sc.size > 400000) rule._sc.clear();
  rule._sc.set(key, s);
  return s;
}
function combineGen(R, A, B, aFirst, aDef, hpA, hpB, frac) {
  const cA = A.cross, cB = B.cross;
  let pA = 0, cumB = 0;
  if (aFirst) { for (let r = 0; r < R; r++) { pA += cA[r] * (1 - cumB); cumB += cB[r]; } }
  else { for (let r = 0; r < R; r++) { cumB += cB[r]; pA += cA[r] * (1 - cumB); } }
  let pr = 0;
  const lenA = A.res.length, lenB = B.res.length;
  if (!frac) {
    // A wins: hpA − j > hpB − i  ⇔  j < i + hpA − hpB ; a tie goes to the defender
    const k = hpA - hpB;
    for (let i = 0; i < lenA; i++) {
      const pi = A.res[i]; if (pi === 0) continue;
      let lim = i + k; // j < lim wins, j == lim is a tie
      let pw;
      if (lim <= 0) pw = 0; else if (lim >= lenB) pw = B.cdf[lenB]; else pw = B.cdf[lim];
      if (aDef && lim >= 0 && lim < lenB) pw += B.res[lim];
      pr += pi * pw;
    }
  } else {
    for (let i = 0; i < lenA; i++) {
      const pi = A.res[i]; if (pi === 0) continue;
      const remB = hpB - i;
      for (let j = 0; j < lenB; j++) {
        const pj = B.res[j]; if (pj === 0) continue;
        const l = (hpA - j) * hpB, rr = remB * hpA;
        if (l > rr || (l === rr && aDef)) pr += pi * pj;
      }
    }
  }
  return pA + pr;
}
function winPairGen(rule, pa, pb, bA, bB, rA, out) {
  const R = rule.rounds;
  roundBases(rule, pa, pb, bA, basesA);
  roundBases(rule, pb, pa, bB, basesB);
  const A = sideGen(rule, basesA, pa, pb, rA, pb.hp);
  const B = sideGen(rule, basesB, pb, pa, 2 - rA, pa.hp);
  const frac = rule.endMode === 'frac';
  const dS = pa.S - pb.S;
  if (dS > 0) { out[0] = combineGen(R, A, B, true, true, pa.hp, pb.hp, frac); out[1] = combineGen(R, A, B, true, false, pa.hp, pb.hp, frac); }
  else if (dS < 0) { out[0] = combineGen(R, A, B, false, true, pa.hp, pb.hp, frac); out[1] = combineGen(R, A, B, false, false, pa.hp, pb.hp, frac); }
  else { out[0] = combineGen(R, A, B, true, true, pa.hp, pb.hp, frac); out[1] = combineGen(R, A, B, false, false, pa.hp, pb.hp, frac); } // equal speed: the defender first
  return out;
}

// One side's hit bases, round by round (die excluded)
export function roundBases(rule, me, opp, bonus, out) {
  const d = coreDmg(rule, me.P, opp.A) + bonus + me.hit;
  const dS = me.S - opp.S;
  for (let r = 0; r < rule.rounds; r++) {
    let b = d;
    if (dS >= rule.surgeT && r === 0) b += rule.surgeX;
    if (dS >= rule.roundT) b += rule.roundX;
    if (rule.speedLin && dS > 0) b += Math.min(rule.speedCap || 99, (dS * rule.speedLin) >> 2); // the faster side gets a bonus proportional to the lead on every hit
    out[r] = b < 0 ? 0 : b;
  }
  return out;
}

// ---------- exact win probability ----------
const MAXR = 6, MAXS = 200;
const bufA = { cross: new Float64Array(MAXR), res: new Float64Array(MAXS), cum: 0, rt: 0 };
const bufB = { cross: new Float64Array(MAXR), res: new Float64Array(MAXS), cum: 0, rt: 0 };
const tmp1 = new Float64Array(MAXS), tmp2 = new Float64Array(MAXS);
const basesA = new Int32Array(MAXR), basesB = new Int32Array(MAXR);

function sideDP(bases, R, D, oppHP, buf) {
  let cur = tmp1, nxt = tmp2;
  let len = 1; cur[0] = 1;
  let cum = 0; const inv = 1 / D;
  for (let r = 0; r < R; r++) {
    const nl = len + D - 1;
    for (let i = 0; i < nl; i++) nxt[i] = 0;
    for (let i = 0; i < len; i++) { const p = cur[i] * inv; if (p === 0) continue; for (let d = 0; d < D; d++) nxt[i + d] += p; }
    cum += bases[r];
    // mass that crosses the line (knocks out)
    let c = 0;
    const thr = oppHP - cum; // knocks out if s >= thr
    for (let i = (thr < 0 ? 0 : thr); i < nl; i++) { c += nxt[i]; nxt[i] = 0; }
    buf.cross[r] = c;
    const t = cur; cur = nxt; nxt = t; len = nl;
  }
  let rt = 0;
  for (let i = 0; i < len; i++) { buf.res[i] = cur[i]; rt += cur[i]; }
  buf.len = len; buf.cum = cum; buf.rt = rt;
}

// A's win probability. aFirst: does A strike first. aDef: does A win a tie (A is the defender).
function combine(R, aFirst, aDef, hpA, hpB, frac) {
  const cA = bufA.cross, cB = bufB.cross;
  let pA = 0, cumA = 0, cumB = 0;
  if (aFirst) {
    // A knocks out in round r: B must not have knocked out in an earlier round
    for (let r = 0; r < R; r++) { pA += cA[r] * (1 - cumB); cumB += cB[r]; }
  } else {
    for (let r = 0; r < R; r++) { cumB += cB[r]; pA += cA[r] * (1 - cumB); }
  }
  // remainders
  const rA = bufA.res, rB = bufB.res;
  const baseRemA = hpA - bufB.cum, baseRemB = hpB - bufA.cum;
  let pr = 0;
  for (let i = 0; i < bufA.len; i++) {
    const pi = rA[i]; if (pi === 0) continue;
    const remB = baseRemB - i;
    for (let j = 0; j < bufB.len; j++) {
      const pj = rB[j]; if (pj === 0) continue;
      const remA = baseRemA - j;
      let win;
      if (frac) { const l = remA * hpB, rr = remB * hpA; win = l > rr || (l === rr && aDef); }
      else win = remA > remB || (remA === remB && aDef);
      if (win) pr += pi * pj;
    }
  }
  return pA + pr;
}

// A's win probability: [when A defends, when B defends]
export function winPair(rule, pa, pb, bA, bB, out, rA = 1) {
  if (rule._procs === undefined) rule._procs = hasProcs(rule);
  if (rule._procs) return winPairGen(rule, pa, pb, bA, bB, rA, out);
  const R = rule.rounds, D = 1 << rule.dieBits;
  roundBases(rule, pa, pb, bA, basesA);
  roundBases(rule, pb, pa, bB, basesB);
  sideDP(basesA, R, D, pb.hp, bufA);
  sideDP(basesB, R, D, pa.hp, bufB);
  const frac = rule.endMode === 'frac';
  const dS = pa.S - pb.S;
  if (dS > 0) { out[0] = combine(R, true, true, pa.hp, pb.hp, frac); out[1] = combine(R, true, false, pa.hp, pb.hp, frac); }
  else if (dS < 0) { out[0] = combine(R, false, true, pa.hp, pb.hp, frac); out[1] = combine(R, false, false, pa.hp, pb.hp, frac); }
  else { out[0] = combine(R, true, true, pa.hp, pb.hp, frac); out[1] = combine(R, false, false, pa.hp, pb.hp, frac); } // equal speed: the defender strikes first (card rule)
  return out;
}

// One random battle (dice drawn), with a detailed log for inspection.
// draw a single hit (probabilistic steps included); ev: event log
let lastFlag = 0; // 1 super effective, 2 element glance, 4 crit, 8 Armor glance
function drawHit(rule, base, me, opp, relMe, rnd) {
  lastFlag = 0;
  const D = 1 << rule.dieBits;
  let v = base + Math.floor(rnd() * D);
  if (relMe === 0 && (rule.ecP || 0) > 0 && rnd() < rule.ecP / 16) { v += rule.ecX; lastFlag |= 1; }
  if (relMe === 2 && (rule.egP || 0) > 0 && rnd() < rule.egP / 16) { v = Math.max(0, v - rule.egX); lastFlag |= 2; }
  const dS = me.S - opp.S;
  if ((rule.spNum || 0) > 0 && dS > 0 && rnd() < Math.min(16, dS * rule.spNum) / 16) { v += v >> 1; lastFlag |= 4; }
  if (rule.armorMode === 'prob' && rnd() < Math.min(32, opp.A * rule.apNum) / 32) { v -= v >> (rule.apSh || 1); lastFlag |= 8; }
  return Math.min(MAXV - 1, v);
}

export function fightSample(rule, pa, pb, bA, bB, aDef, rnd, rA = 1) {
  const R = rule.rounds, D = 1 << rule.dieBits;
  const ba = roundBases(rule, pa, pb, bA, new Int32Array(R));
  const bb = roundBases(rule, pb, pa, bB, new Int32Array(R));
  const dS = pa.S - pb.S;
  const aFirst = dS > 0 ? true : dS < 0 ? false : aDef; // equal speed: the defender strikes first
  let hA = pa.hp, hB = pb.hp;
  const hitsA = [], hitsB = [], diceA = [], diceB = [], evA = [], evB = [];
  let ko = 0; // 1: A knocked B out, 2: B knocked A out
  let cbA = false, cbB = false; // comeback already used
  const procs = rule._procs === undefined ? (rule._procs = hasProcs(rule)) : rule._procs;
  // one crit roll per battle (spOnce): all hits of the faster side together
  const onceA = rule.spOnce && dS > 0 && rnd() < Math.min(16, dS * rule.spOnce) / 16;
  const onceB = rule.spOnce && dS < 0 && rnd() < Math.min(16, -dS * rule.spOnce) / 16;
  for (let r = 0; r < R && !ko; r++) {
    let xA, xB, fA = 0, fB = 0;
    if (procs) { xA = drawHit(rule, ba[r], pa, pb, rA, rnd); fA = lastFlag; xB = drawHit(rule, bb[r], pb, pa, 2 - rA, rnd); fB = lastFlag; if (onceA) { xA += rule.spOnceBase ? ba[r] >> 1 : xA >> 1; fA |= 4; } if (onceB) { xB += rule.spOnceBase ? bb[r] >> 1 : xB >> 1; fB |= 4; } }
    else { const dA = Math.floor(rnd() * D), dB = Math.floor(rnd() * D); diceA.push(dA); diceB.push(dB); xA = ba[r] + dA; xB = bb[r] + dB; }
    // comeback: the side whose HP is below a quarter when it strikes, once per battle
    const cbAhit = () => { if (rule.cbX && !cbA && hA * 4 < pa.hp) { xA += rule.cbX; cbA = true; } };
    const cbBhit = () => { if (rule.cbX && !cbB && hB * 4 < pb.hp) { xB += rule.cbX; cbB = true; } };
    if (aFirst) {
      cbAhit(); hitsA.push(xA); evA.push(fA); hB -= xA; if (hB <= 0) { ko = 1; break; }
      cbBhit(); hitsB.push(xB); evB.push(fB); hA -= xB; if (hA <= 0) { ko = 2; break; }
    } else {
      cbBhit(); hitsB.push(xB); evB.push(fB); hA -= xB; if (hA <= 0) { ko = 2; break; }
      cbAhit(); hitsA.push(xA); evA.push(fA); hB -= xA; if (hB <= 0) { ko = 1; break; }
    }
  }
  let aWin;
  if (ko) aWin = ko === 1;
  else if (rule.endMode === 'frac') { const l = hA * pb.hp, r = hB * pa.hp; aWin = l > r || (l === r && aDef); }
  else aWin = hA > hB || (hA === hB && aDef);
  return { aWin, aFirst, hitsA, hitsB, hA, hB, ko, basesA: ba, basesB: bb, evA, evB };
}

// ---------- fields ----------
// Setup score: against a field (a weighted list of setups), with both natures unknown,
// averaged over the two roles (challenger / defender).
export function profilesAll(rule, setups, mod) {
  const pr = new Array(setups.length * 4);
  for (let i = 0; i < setups.length; i++) for (let a = 0; a < 4; a++) pr[i * 4 + a] = profile(setups[i], a, rule, mod);
  return pr;
}

// W[s][aff] table: setup s with own affinity aff, against the opponent field (field: [{idx, w}]), opponent affinity unknown.
// Opponent profiles oppProf (indexed by the field's setup list). pairs: bonus pairs.
export function tableVsField(rule, myProf, nMy, oppProf, field, pairs) {
  const W = new Float64Array(nMy * 4);
  const out = [0, 0];
  for (let i = 0; i < nMy; i++) for (let a = 0; a < 4; a++) {
    const pa = myProf[i * 4 + a];
    let acc = 0;
    for (const f of field) for (let b = 0; b < 4; b++) {
      const pb = oppProf[f.idx * 4 + b];
      for (const bp of pairs) {
        winPair(rule, pa, pb, bp.bA, bp.bB, out, bp.rA);
        acc += f.w * 0.25 * bp.w * 0.5 * (out[0] + out[1]);
      }
    }
    W[i * 4 + a] = acc;
  }
  return W;
}

export function scoresFromTable(W, n) {
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) s[i] = 0.25 * (W[i * 4] + W[i * 4 + 1] + W[i * 4 + 2] + W[i * 4 + 3]);
  return s;
}

export function topK(scores, k) {
  const idx = [...scores.keys()].sort((a, b) => scores[b] - scores[a]);
  return idx.slice(0, k);
}

// Self-iterating strong field
export function strongField(rule, opts = {}) {
  const K = opts.K || 60, iters = opts.iters || 6, seed = opts.seed || 1, startN = opts.startN || 489;
  const prof = profilesAll(rule, SETUPS);
  const pairs = bonusPairs(rule);
  const r = rng(seed);
  let start = [...SETUPS.keys()];
  if (startN < SETUPS.length) { // seeded subsample
    for (let i = start.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [start[i], start[j]] = [start[j], start[i]]; }
    start = start.slice(0, startN);
  }
  let field = start.map((idx) => ({ idx, w: 1 / start.length }));
  const hist = [];
  let W = null, sc = null;
  for (let it = 0; it < iters; it++) {
    W = tableVsField(rule, prof, SETUPS.length, prof, field, pairs);
    sc = scoresFromTable(W, SETUPS.length);
    const top = topK(sc, K);
    hist.push({ it, best: top[0], bestScore: sc[top[0]], set: new Set(top) });
    field = top.map((idx) => ({ idx, w: 1 / K }));
  }
  // oscillation: overlap of the last field with the earlier ones
  const last = hist[hist.length - 1].set;
  const overlap = hist.map((h) => [...h.set].filter((x) => last.has(x)).length);
  return { field, W, sc, hist, overlap, prof, pairs };
}
