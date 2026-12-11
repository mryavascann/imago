// Monte Carlo simulation of Imago's ranked-season economy.
//
//   node tools/sim/season-economy.mjs [--seed 1] [--scale 1] [--quick]
//
// Two layers:
// 1. Careers. Free-mode careers are played on the real engine (`packages/rules`): battle(), applyBattle(),
//    gateStatus(), evolve(), careerScoreX2(). Three player policies (sharp / average / novice) choose setups,
//    focus and evolution from what a player sees (the private view: hit buckets, crit marks, first strike,
//    surge, element effect, "Attuned!", the public arena). Each policy fills a bank of careers.
// 2. Seasons. A ticket = the sum of 3 careers drawn from the bank of its owner's policy. Tickets are ranked
//    (score, then more Radiant, then fewer Scarred, then earlier ticket) and the pool is paid by a payout
//    structure prize(rank, N, pool). Everything is seeded; same seed -> same numbers.
//
// Raw results go to tools/sim/out/season-economy-<seed>.json. Nothing else is written.
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RULE, VALID_SETUPS, MINTED_RIVAL_SETUPS, battle, sealSide, decodeFlags, decodeExtraA, expectedRange,
  evolve, newCareer, applyBattle, gateStatus, careerScoreX2, armorMultiplier,
} from '../../packages/rules/src/index.js';
import { profile, winPair, rel } from '../../packages/rules/reference/huy-cekirdek.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');

// ------------------------------------------------------------------------------------------------ CLI, RNG
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const SEED = Number(arg('seed', 1));
const QUICK = argv.includes('--quick');
const SCALE = Number(arg('scale', QUICK ? 0.15 : 1));

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Independent stream per label, derived from the global seed (reproducible, order-independent). */
function stream(label) {
  let h = 2166136261 ^ SEED;
  for (const ch of label) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return mulberry(h >>> 0);
}
const ri = (rnd, n) => Math.floor(rnd() * n);

// ------------------------------------------------------------------------------------------------ rule constants
const ARENA_BONUS = RULE.arena; // 5
const ELEM = RULE.elem; // [superior, neutral, weak] hit bonus
const LIFESPAN = 6;
const REL_IDX = { superior: 0, neutral: 1, weak: 2 };
const core = (P, A) => ((RULE.hitBase + P) * armorMultiplier(A)) >> 4;

// ------------------------------------------------------------------------------------------------ rival pool
// Free mode: the rival is another player's sealed creature from the pool (pickPoolOpponent), same evolution
// state. The pool is modelled as setups with weights; each rival has a uniform random nature and a uniform
// random focus (so it is attuned with probability 1/4). Base pool: the contract's own minted-rival table
// (MINTED_RIVAL_SETUPS, 8 setups) plus 4-4-4-4; then extended once with the setups the sharp and average
// policies themselves seal (one step of fictitious play), so rivals look like the population.
const key = (s) => s.join('-');
const SETUP_INDEX = new Map(VALID_SETUPS.map((s, i) => [key(s), i]));

/** Win probability table W[setup][myAttunedStat 0..4 (4 = none)][arenaMatch 0/1] versus a pool, exact (winPair). */
function winTable(pool) {
  const cacheFile = join(OUT, `wintable-${hash(JSON.stringify(pool))}.json`);
  if (existsSync(cacheFile)) return Float64Array.from(JSON.parse(readFileSync(cacheFile, 'utf8')));
  const n = VALID_SETUPS.length;
  const W = new Float64Array(n * 10);
  const out = [0, 0];
  const oppProf = pool.map((p) => [0, 1, 2, 3, 4].map((v) => profile(p.setup, v, RULE)));
  const vW = [1 / 16, 1 / 16, 1 / 16, 1 / 16, 3 / 4];
  for (let i = 0; i < n; i++) {
    for (let att = 0; att < 5; att++) {
      const pa = profile(VALID_SETUPS[i], att, RULE);
      for (let match = 0; match < 2; match++) {
        const arenas = match ? [0] : [1, 2, 3]; // own element 0 without loss of generality
        let acc = 0;
        for (const arena of arenas) for (let oe = 0; oe < 4; oe++) {
          const rA = rel(0, oe);
          const bA = ELEM[rA] + (arena === 0 ? ARENA_BONUS : 0);
          const bB = ELEM[2 - rA] + (arena === oe ? ARENA_BONUS : 0);
          for (let j = 0; j < pool.length; j++) for (let v = 0; v < 5; v++) {
            winPair(RULE, pa, oppProf[j][v], bA, bB, out, rA);
            acc += pool[j].w * vW[v] * out[1] / (arenas.length * 4); // out[1]: A wins when B defends
          }
        }
        W[i * 10 + att * 2 + match] = acc;
      }
    }
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(cacheFile, JSON.stringify([...W]));
  return W;
}
function hash(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (h >>> 0).toString(16); }
const Wget = (W, s, att, match) => W[s * 10 + att * 2 + match];

function buildPool() {
  const base = [...MINTED_RIVAL_SETUPS.map((s) => [...s]), [4, 4, 4, 4]];
  const uniq = (list) => [...new Map(list.map((s) => [key(s), s])).values()];
  let setups = uniq(base);
  let pool = setups.map((s) => ({ setup: s, w: 1 / setups.length }));
  let W = winTable(pool);
  const menu = (W) => {
    const avg = VALID_SETUPS.map((_, i) => ({ i, v: avgWin(W, i) }));
    avg.sort((a, b) => b.v - a.v);
    return avg.map((x) => x.i);
  };
  const ranked1 = menu(W);
  setups = uniq([...base, ...ranked1.slice(0, 10).map((i) => VALID_SETUPS[i])]);
  pool = setups.map((s) => ({ setup: [...s], w: 1 / setups.length }));
  W = winTable(pool);
  const ranked = menu(W);
  return { pool, W, ranked };
}
/** Average win rate of a setup when nothing is known: attuned 1/4 (on a random stat), arena match 1/4. */
function avgWin(W, i) {
  let v = 0;
  for (let m = 0; m < 2; m++) {
    const pm = m ? 0.25 : 0.75;
    v += pm * (0.75 * Wget(W, i, 4, m) + 0.0625 * (Wget(W, i, 0, m) + Wget(W, i, 1, m) + Wget(W, i, 2, m) + Wget(W, i, 3, m)));
  }
  return v;
}

// ------------------------------------------------------------------------------------------------ inference
// Effective stats of a side for an attuned stat (0..3) or none (4), through the engine's sealSide.
const effCache = new Map();
function eff(setup, att) {
  const k = key(setup) + '/' + att;
  let e = effCache.get(k);
  if (!e) {
    const s = sealSide({ setup, focus: att === 4 ? 0 : att, element: 0, affinity: att === 4 ? 1 : att, evolution: 'none' });
    e = { P: s.effective.P, A: s.effective.A, S: s.effective.S, hp: s.hp };
    effCache.set(k, e);
  }
  return e;
}
// count of dice d in 0..3 with bucket((b + d) [crit]) == o
const MAXB = 80;
const CNT = [new Uint8Array(MAXB * MAXB), new Uint8Array(MAXB * MAXB)];
for (let b = 0; b < MAXB; b++) for (let d = 0; d < 4; d++) {
  const h = b + d;
  if ((h >> 1) < MAXB) CNT[0][b * MAXB + (h >> 1)]++;
  const hc = h + (h >> 1);
  if ((hc >> 1) < MAXB) CNT[1][b * MAXB + (hc >> 1)]++;
}

/**
 * What the challenger sees after a battle, from the engine's private view (BattleLib encoding) and public data.
 */
function observe(b, setup, focus, arena) {
  const v = b.privateView;
  const f = decodeFlags(v.flags);
  const x = decodeExtraA(v.extraA);
  return { setup, focus, arena, relIdx: REL_IDX[x.effectiveness], first: f.challengerFirst, surge: f.surge, crits: f.crits, strikes: f.strikes, hv: v.hitView, attShown: x.attunedShown };
}

/**
 * Exact likelihood of the observed strikes for each (own element e, own focus attuned yes/no), marginalised over
 * the rival: pool setup (weights), rival attunement (none 3/4, each stat 1/16), rival element consistent with the
 * observed element effect, dice. Uses hit buckets, crit marks, first strike, surge, "Attuned!". Ignores bars.
 * Returns L[e*2 + att].
 */
function likelihoodSharp(o, pool) {
  const L = new Float64Array(8);
  const vW = [1 / 16, 1 / 16, 1 / 16, 1 / 16, 3 / 4];
  for (let att = 0; att < 2; att++) {
    const me = eff(o.setup, att ? o.focus : 4);
    for (let j = 0; j < pool.length; j++) for (let v = 0; v < 5; v++) {
      const op = eff(pool[j].setup, v);
      const cf = me.S > op.S;
      if (cf !== o.first) continue;
      const diff = Math.abs(me.S - op.S);
      const surge = diff >= RULE.atilimT;
      if (surge !== o.surge) continue;
      const quick = diff >= RULE.roundT;
      const q = Math.min(16, diff * RULE.spNum) / 16;
      const myCore = core(me.P, Math.min(op.A, 11));
      const opCore = core(op.P, Math.min(me.A, 11));
      const w0 = pool[j].w * vW[v];
      for (let e = 0; e < 4; e++) {
        const oes = o.relIdx === 0 ? [(e + 1) % 4] : o.relIdx === 2 ? [(e + 3) % 4] : [e, (e + 2) % 4];
        for (const oe of oes) {
          const myFlat = myCore + ELEM[o.relIdx] + (o.arena === e ? ARENA_BONUS : 0);
          const opFlat = opCore + ELEM[2 - o.relIdx] + (o.arena === oe ? ARENA_BONUS : 0);
          const fFlat = cf ? myFlat : opFlat;
          const sFlat = cf ? opFlat : myFlat;
          const fast = diff > 0;
          let l = w0 / oes.length;
          for (let r = 0; r < 3 && l > 0; r++) {
            const k1 = 2 * r, k2 = 2 * r + 1;
            if (k1 < o.strikes) {
              let bF = fFlat + (fast && surge && r === 0 ? RULE.atilimX : 0) + (fast && quick ? RULE.roundX : 0);
              if (bF < 0) bF = 0;
              const c = o.crits[r];
              l *= (c ? q : 1 - q) * CNT[c ? 1 : 0][bF * MAXB + o.hv[k1]] / 4;
            }
            if (k2 < o.strikes) {
              let bS = sFlat; if (bS < 0) bS = 0;
              l *= CNT[0][bS * MAXB + o.hv[k2]] / 4;
            }
          }
          L[e * 2 + att] += l;
        }
      }
    }
  }
  for (let e = 0; e < 4; e++) {
    L[e * 2 + 1] *= 0.5; // attuned: "Attuned!" shown with the coin, probability 1/2 either way
    L[e * 2] *= o.attShown ? 0 : 1;
  }
  return L;
}

/** Coarse reading an average player makes: were most of my hits above the "expected" range the page shows? */
function highHits(o) {
  const ex = expectedRange({ setup: o.setup, effectiveness: ['superior', 'neutral', 'weak'][o.relIdx] });
  let own = 0, above = 0;
  for (let r = 0; r < 3; r++) {
    const k = o.first ? 2 * r : 2 * r + 1;
    if (k < o.strikes) { own++; if (o.hv[k] > ex.buckets[ex.buckets.length - 1]) above++; }
  }
  return own > 0 && 2 * above >= own;
}

const norm = (P) => { let s = 0; for (const x of P) s += x; if (s > 0) for (let i = 0; i < P.length; i++) P[i] /= s; return s; };
const margE = (P) => [0, 1, 2, 3].map((e) => P[e * 4] + P[e * 4 + 1] + P[e * 4 + 2] + P[e * 4 + 3]);
const margA = (P) => [0, 1, 2, 3].map((a) => P[a] + P[4 + a] + P[8 + a] + P[12 + a]);
const argmax = (xs) => xs.reduce((bi, x, i) => (x > xs[bi] ? i : bi), 0);

// ------------------------------------------------------------------------------------------------ policies
/**
 * Policies. All see only the private view and public data.
 *  sharp:   exact Bayesian posterior over the 16 natures from every battle (likelihoodSharp); focus = most
 *           probable affinity; setup = argmax of the exact win table given P(attuned) and P(arena is mine);
 *           evolves with the guess that maximises expected card value when P(element) >= thE and
 *           P(element, affinity) >= thA, or at the last chance (battle 5) when that expectation is > 0.
 *  average: coarse reading: per battle only "most of my hits were above the expected range" (misread 15% of
 *           the time) and "Attuned!"; Bayes on that with calibrated rates; focus = most probable affinity
 *           (20% of battles a random focus); setup = random from the 30 best general setups (ignores arena and
 *           attunement); evolves when P(element) >= 0.75 with the most probable guess, or at battle 5 when
 *           P(element) >= 0.5.
 *  good:    (robustness level between sharp and average) sharp's exact posterior, but average's generic setups
 *           (random from the 30 best general setups) and average's evolution rule with P(element) >= 0.8.
 *  novice:  setup uniform over the 489 valid setups, focus uniform; evolves at the first open gate:
 *           element = arena of the battle where hits looked highest (else random), affinity = a focus that showed
 *           "Attuned!" (else random).
 */
const POLICY = {
  sharp: { thE: 0.9, thA: 0.7 },
  average: { thE: 0.75, last: 0.5, misread: 0.15, randomFocus: 0.2, menu: 30 },
  good: { thE: 0.8, last: 0.5, randomFocus: 0, menu: 30 },
  novice: {},
};

function makeContext() {
  const { pool, W, ranked } = buildPool();
  // calibration for the average reader: P(high | arena is mine), P(high | not), from average-style battles
  const rnd = stream('calibrate');
  let nm = 0, hm = 0, nn = 0, hn = 0;
  for (let t = 0; t < 40000; t++) {
    const setup = VALID_SETUPS[ranked[ri(rnd, POLICY.average.menu)]];
    const me = { setup: [...setup], focus: ri(rnd, 4), element: ri(rnd, 4), affinity: ri(rnd, 4), evolution: 'none' };
    const opp = rival(rnd, pool, 'none');
    const arena = ri(rnd, 4);
    const b = battle({ challenger: me, defender: opp, arena, dice: dice(rnd) });
    const h = highHits(observe(b, me.setup, me.focus, arena));
    if (arena === me.element) { nm++; hm += h ? 1 : 0; } else { nn++; hn += h ? 1 : 0; }
  }
  return { pool, W, ranked, pm: hm / nm, pn: hn / nn };
}
function dice(rnd) {
  return { hits: [0, 0, 0, 0, 0, 0].map(() => ri(rnd, 4)), crits: [0, 0, 0].map(() => ri(rnd, 16)), coins: [ri(rnd, 2), ri(rnd, 2)] };
}
const EVOLVED_RIVAL_MIX = [['radiant', 0.4], ['plain', 0.4], ['scarred', 0.2]];
function rival(rnd, pool, state) {
  let u = rnd(), j = 0;
  while (j < pool.length - 1 && (u -= pool[j].w) > 0) j++;
  let evolution = 'none';
  if (state !== 'none') { let v = rnd(); for (const [c, p] of EVOLVED_RIVAL_MIX) { if ((v -= p) <= 0) { evolution = c; break; } } if (evolution === 'none') evolution = 'plain'; }
  return { setup: [...pool[j].setup], focus: ri(rnd, 4), element: ri(rnd, 4), affinity: ri(rnd, 4), evolution };
}

/** Best setup for the sharp player given P(attuned on focus) and P(arena = own element). */
function bestSetup(ctx, focus, pAtt, pMatch) {
  let best = 0, bv = -1;
  for (let i = 0; i < VALID_SETUPS.length; i++) {
    let v = 0;
    for (let m = 0; m < 2; m++) {
      const pm = m ? pMatch : 1 - pMatch;
      if (pm === 0) continue;
      v += pm * (pAtt * Wget(ctx.W, i, focus, m) + (1 - pAtt) * Wget(ctx.W, i, 4, m));
    }
    if (v > bv) { bv = v; best = i; }
  }
  return VALID_SETUPS[best];
}

/** Guess maximising expected card value, with that value. */
function bestGuess(P, rem) {
  const pe = margE(P);
  let best = null;
  for (let e = 0; e < 4; e++) for (let a = 0; a < 4; a++) {
    const pr = P[e * 4 + a];
    const ev = pr * (3 + 0.5 * rem) + (pe[e] - pr) * 1 - (1 - pe[e]) * 5;
    if (!best || ev > best.ev) best = { e, a, ev, pe: pe[e], pea: pr };
  }
  return best;
}

/**
 * One free-mode career on the engine. Returns { score, radiant, plain, scarred, wins, evolvedAt, status, violations }.
 */
function playCareer(ctx, policy, rnd, params = POLICY[policy], trace = null) {
  const nature = { element: ri(rnd, 4), affinity: ri(rnd, 4) };
  let c = newCareer('free');
  const P = new Float64Array(16).fill(1 / 16); // posterior over natures (sharp, average)
  let evoClass = null, guessA = null;
  let violations = 0;
  const novice = { highArena: [], attFocus: [] };
  const avgSetupRnd = () => VALID_SETUPS[ctx.ranked[ri(rnd, params.menu ?? 30)]];
  while (c.status === 'active') {
    const n = c.battlesPlayed + 1;
    const arena = ri(rnd, 4);
    // ---- focus
    let focus;
    if (policy === 'novice') focus = ri(rnd, 4);
    else if (evoClass === 'radiant') focus = 0; // attunement is permanent
    else if (evoClass && (policy === 'sharp' || policy === 'good')) { const pa = margA(P); focus = argmax(pa); }
    else {
      const pa = margA(P);
      focus = policy === 'average' && rnd() < params.randomFocus ? ri(rnd, 4) : argmax(pa);
    }
    // ---- evolution decision (attached to this battle)
    let attach = null;
    const g = gateStatus(c);
    if (g.open && !evoClass) {
      const rem = LIFESPAN - n + 1;
      if (policy === 'sharp') {
        const bg = bestGuess(P, rem);
        if ((bg.pe >= params.thE && bg.pea >= params.thA) || (n === 5 && bg.ev > 0)) attach = bg;
      } else if (policy === 'average' || policy === 'good') {
        const pe = margE(P); const e = argmax(pe);
        const pa = [0, 1, 2, 3].map((a) => P[e * 4 + a]); const a = argmax(pa);
        if (pe[e] >= params.thE || (n === 5 && pe[e] >= params.last)) attach = { e, a };
      } else {
        const e = novice.highArena.length ? novice.highArena[ri(rnd, novice.highArena.length)] : ri(rnd, 4);
        const a = novice.attFocus.length ? novice.attFocus[0] : ri(rnd, 4);
        attach = { e, a };
      }
    }
    let evolutionThisBattle;
    if (attach) {
      const ev = evolve({ element: nature.element, affinity: nature.affinity, guessElement: attach.e, guessAffinity: attach.a });
      evoClass = ev.class; guessA = attach.a; evolutionThisBattle = ev.class;
      // what becomes public: the true element; Radiant reveals the affinity; Plain rules the guess out;
      // Scarred says nothing about the affinity
      const consistent = (e, a) => e === nature.element && (ev.class === 'radiant' ? a === nature.affinity : ev.class === 'plain' ? a !== attach.a : true);
      for (let e = 0; e < 4; e++) for (let a = 0; a < 4; a++) if (!consistent(e, a)) P[e * 4 + a] = 0;
      if (norm(P) === 0) { for (let e = 0; e < 4; e++) for (let a = 0; a < 4; a++) P[e * 4 + a] = consistent(e, a) ? 1 : 0; norm(P); }
    }
    // ---- setup
    let setup;
    if (policy === 'novice') setup = VALID_SETUPS[ri(rnd, VALID_SETUPS.length)];
    else if (policy === 'average' || policy === 'good') setup = avgSetupRnd();
    else {
      const pe = margE(P), pa = margA(P);
      const pAtt = evoClass === 'radiant' ? 1 : pa[focus];
      const attStat = evoClass === 'radiant' ? argmax(pa) : focus;
      setup = bestSetup(ctx, attStat, pAtt, pe[arena]);
    }
    // ---- battle on the engine
    const me = { setup: [...setup], focus, element: nature.element, affinity: nature.affinity, evolution: evoClass ?? 'none' };
    const opp = rival(rnd, ctx.pool, evoClass ? 'evolved' : 'none');
    const b = battle({ challenger: me, defender: opp, arena, dice: dice(rnd) });
    const o = observe(b, me.setup, focus, arena);
    // ---- learning
    if (!evoClass || evolutionThisBattle) {
      if ((policy === 'sharp' || policy === 'good') && !evolutionThisBattle) {
        const L = likelihoodSharp(o, ctx.pool);
        const trueAtt = nature.affinity === focus ? 1 : 0;
        if (L[nature.element * 2 + trueAtt] <= 0) violations++;
        const Q = Float64Array.from(P);
        for (let e = 0; e < 4; e++) for (let a = 0; a < 4; a++) Q[e * 4 + a] *= L[e * 2 + (a === focus ? 1 : 0)];
        if (norm(Q) > 0) P.set(Q);
      } else if (policy === 'average' && !evolutionThisBattle) {
        let high = highHits(o);
        if (rnd() < params.misread) high = !high;
        const eps = params.misread;
        const pm = ctx.pm * (1 - eps) + (1 - ctx.pm) * eps, pn = ctx.pn * (1 - eps) + (1 - ctx.pn) * eps;
        for (let e = 0; e < 4; e++) for (let a = 0; a < 4; a++) {
          const le = e === arena ? (high ? pm : 1 - pm) : (high ? pn : 1 - pn);
          const la = a === focus ? 0.5 : o.attShown ? 0 : 1;
          P[e * 4 + a] *= le * la;
        }
        norm(P);
      } else if (policy === 'novice') {
        if (highHits(o)) novice.highArena.push(arena);
        if (o.attShown) novice.attFocus.push(focus);
      }
    } else if (policy !== 'novice' && evoClass !== 'radiant' && evoClass) {
      // evolved, affinity still unknown: only "Attuned!" is read
      for (let e = 0; e < 4; e++) for (let a = 0; a < 4; a++) P[e * 4 + a] *= a === focus ? 0.5 : o.attShown ? 0 : 1;
      norm(P);
    }
    c = applyBattle(c, { won: b.challengerWins, evolution: evolutionThisBattle });
    if (trace) trace.push({ n, arena, setup: setup.join('-'), focus, evolution: evolutionThisBattle ?? null, won: b.challengerWins, hearts: c.hearts, status: c.status });
  }
  const cls = c.status === 'fled' ? null : c.evolution?.class ?? null;
  return {
    score: careerScoreX2(c) / 2, wins: c.wins, radiant: cls === 'radiant' ? 1 : 0, plain: cls === 'plain' ? 1 : 0,
    scarred: cls === 'scarred' ? 1 : 0, evolvedAt: c.evolution?.battle ?? 0, status: c.status, violations, nature,
  };
}

function buildBank(ctx, policy, n, params) {
  const rnd = stream('bank-' + policy + JSON.stringify(params ?? {}));
  const careers = [];
  for (let i = 0; i < n; i++) careers.push(playCareer(ctx, policy, rnd, params ?? POLICY[policy]));
  const score = Float64Array.from(careers, (c) => c.score);
  const rad = Uint8Array.from(careers, (c) => c.radiant);
  const scar = Uint8Array.from(careers, (c) => c.scarred);
  return { policy, careers, score, rad, scar, n };
}
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };
function quantile(sorted, q) { const i = (sorted.length - 1) * q; const lo = Math.floor(i); const hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); }

function bankStats(bank, rnd) {
  const s = [...bank.score];
  const tickets = [];
  for (let i = 0; i < 20000; i++) tickets.push(bank.score[ri(rnd, bank.n)] + bank.score[ri(rnd, bank.n)] + bank.score[ri(rnd, bank.n)]);
  const c = bank.careers;
  const frac = (f) => c.filter(f).length / c.length;
  return {
    careers: bank.n,
    careerMean: mean(s), careerSd: sd(s), careerSe: sd(s) / Math.sqrt(s.length),
    ticketMean: mean(tickets), ticketSd: sd(tickets),
    winsMean: mean(c.map((x) => x.wins)),
    radiant: frac((x) => x.radiant), plain: frac((x) => x.plain), scarred: frac((x) => x.scarred),
    unevolved: frac((x) => !x.radiant && !x.plain && !x.scarred && x.status !== 'fled'), fled: frac((x) => x.status === 'fled'),
    meanEvolvedAt: mean(c.filter((x) => x.evolvedAt).map((x) => x.evolvedAt)),
    violations: c.reduce((a, x) => a + x.violations, 0),
  };
}

// ------------------------------------------------------------------------------------------------ payouts
// Every structure: prizes(N, pool, B) -> Float64Array of length N, prize by rank (index 0 = rank 1).
const ceilFrac = (N, bps) => Math.ceil((N * bps) / 10000);
const PODIUM = (N) => (N === 1 ? [1] : N === 2 ? [0.65, 0.35] : [0.5, 0.3, 0.2]);

const STRUCTURES = {
  A(N, pool) { const p = new Float64Array(N); PODIUM(N).forEach((s, i) => { p[i] = s * pool; }); return p; },
  B(N, pool, B) {
    const n50 = ceilFrac(N, 5000), n25 = ceilFrac(N, 2500), n10 = ceilFrac(N, 1000);
    const band = new Float64Array(N);
    for (let i = 0; i < N; i++) band[i] = i < n10 ? 2.5 : i < n25 ? 1.5 : i < n50 ? 1.0 : 0;
    const sum = band.reduce((a, b) => a + b, 0) * B;
    const p = new Float64Array(N);
    if (sum >= pool) { const k = pool / sum; for (let i = 0; i < N; i++) p[i] = band[i] * B * k; return p; } // scaled down, no podium bonus
    const bonus = pool - sum;
    for (let i = 0; i < N; i++) p[i] = band[i] * B;
    PODIUM(N).forEach((s, i) => { p[i] += s * bonus; });
    return p;
  },
  C(N, pool) { const k = ceilFrac(N, 5000); const p = new Float64Array(N); for (let i = 0; i < k; i++) p[i] = pool / k; return p; },
  D(N, pool) {
    const k = ceilFrac(N, 2500); const w = []; let s = 0;
    for (let i = 0; i < k; i++) { w.push(0.75 ** i); s += 0.75 ** i; }
    const p = new Float64Array(N); for (let i = 0; i < k; i++) p[i] = (pool * w[i]) / s; return p;
  },
  E(N, pool, B) { return payoutE(N, pool, B); },
};

// Structure E: "floor + weighted bonus". Exact integer rule (see report). Bands: rank limits either absolute
// ranks or rank fractions in basis points (ceil); weight per member of the band.
const E_BANDS = [
  { abs: 1, w: 60 }, { abs: 2, w: 35 }, { abs: 3, w: 25 },
  { bps: 100, w: 12 }, { bps: 500, w: 7 }, { bps: 1000, w: 4 }, { bps: 3000, w: 2 }, { bps: 5000, w: 1 },
];
const E_PAID_BPS = 5000;
/**
 * Integer version (BigInt), as a contract would do it. pool, B in the token's smallest unit.
 * Returns { prizes: bigint[], dust: bigint } with sum(prizes) + dust == pool.
 */
export function payoutEInt(N, pool, B, bands = E_BANDS, paidBps = E_PAID_BPS) {
  const n = BigInt(N);
  const k = Number((n * BigInt(paidBps) + 9999n) / 10000n); // paid ranks = ceil(N * paidBps / 10000)
  const prizes = new Array(N).fill(0n);
  if (N === 0) return { prizes, dust: pool };
  const kk = BigInt(k);
  const floor = kk * B <= pool ? B : pool / kk; // everyone paid gets the ticket price back, or an equal share if the pool is short
  let R = pool - kk * floor;
  // band upper ranks
  const w = new Array(k).fill(0n);
  let prev = 0;
  for (const b of bands) {
    const lim = b.abs != null ? b.abs : Number((n * BigInt(b.bps) + 9999n) / 10000n);
    const up = Math.min(k, Math.max(prev, lim));
    for (let i = prev; i < up; i++) w[i] = BigInt(b.w);
    prev = up;
  }
  const sw = w.reduce((a, b) => a + b, 0n);
  let paid = 0n;
  for (let i = 0; i < k; i++) { prizes[i] = floor + (sw > 0n ? (R * w[i]) / sw : 0n); paid += prizes[i]; }
  return { prizes, dust: pool - paid };
}
function payoutE(N, pool, B) {
  const U = 1_000_000n; // units per B in the float wrapper
  const scale = Number(U) / B;
  const r = payoutEInt(N, BigInt(Math.floor(pool * scale)), U);
  return Float64Array.from(r.prizes, (x) => Number(x) / scale);
}

function assertPayouts() {
  const checks = [];
  for (const [name, f] of Object.entries(STRUCTURES)) {
    let worst = -Infinity, nonMono = 0;
    for (let N = 1; N <= 300; N++) for (const B of [1, 3, 10]) for (const S of [0, 20]) for (const share of [0.8, 0.85, 0.9]) {
      const pool = share * N * B + S;
      const p = f(N, pool, B);
      const sum = p.reduce((a, b) => a + b, 0);
      if (sum > pool * (1 + 1e-12) + 1e-9) throw new Error(`structure ${name} pays ${sum} > pool ${pool} at N=${N}`);
      worst = Math.max(worst, sum - pool);
      for (let i = 1; i < N; i++) if (p[i] > p[i - 1] + 1e-9) { nonMono++; break; }
    }
    checks.push({ structure: name, maxOverpay: worst, nonMonotoneCases: nonMono });
  }
  // integer E: exact sum check
  for (let N = 1; N <= 300; N++) for (const pool of [BigInt(N) * 850n, BigInt(N) * 2550n + 20000n, 7n]) {
    const r = payoutEInt(N, pool, 1000n);
    const sum = r.prizes.reduce((a, b) => a + b, 0n);
    if (sum + r.dust !== pool || r.dust < 0n) throw new Error(`E int mismatch at N=${N}`);
  }
  return checks;
}

// ------------------------------------------------------------------------------------------------ seasons
const MIXES = {
  base: { sharp: 0.2, average: 0.6, novice: 0.2 },
  allAverage: { sharp: 0, average: 1, novice: 0 },
  halfSharp: { sharp: 0.5, average: 0.5, novice: 0 },
  graded: { sharp: 0.1, good: 0.2, average: 0.5, novice: 0.2 },
};
function field(N, mix) {
  const out = [];
  const ns = Math.round(N * mix.sharp), nn = Math.round(N * mix.novice), ng = Math.round(N * (mix.good ?? 0));
  for (let i = 0; i < ns; i++) out.push('sharp');
  for (let i = 0; i < ng; i++) out.push('good');
  for (let i = 0; i < nn; i++) out.push('novice');
  while (out.length < N) out.push('average');
  return out;
}
/** One ticket: 3 careers from the owner's bank. */
function drawTicket(banks, policy, rnd) {
  const b = banks[policy];
  let s = 0, r = 0, x = 0;
  for (let k = 0; k < 3; k++) { const i = ri(rnd, b.n); s += b.score[i]; r += b.rad[i]; x += b.scar[i]; }
  return { s, r, x };
}
/**
 * Rank tickets and pay. tickets: [{ owner, s, r, x, idle?, ranked? }]. Returns prize per ticket (same order).
 * opts: { structure, B, poolShare, S, idleForfeit, rankedOnly (tickets with ranked=false are not ranked but paid in) }
 */
function settle(tickets, rnd, opts) {
  const order = tickets.map((_, i) => i);
  // purchase order random: tie-break key
  const buy = tickets.map(() => rnd());
  const ranked = order.filter((i) => tickets[i].ranked !== false);
  ranked.sort((a, b) => tickets[b].s - tickets[a].s || tickets[b].r - tickets[a].r || tickets[a].x - tickets[b].x || buy[a] - buy[b]);
  const pool = opts.poolShare * tickets.length * opts.B + (opts.S ?? 0);
  const p = STRUCTURES[opts.structure](ranked.length, pool, opts.B);
  const prize = new Float64Array(tickets.length);
  const rankOf = new Int32Array(tickets.length).fill(-1);
  let forfeited = 0;
  ranked.forEach((ti, r) => {
    rankOf[ti] = r;
    if (opts.idleForfeit && tickets[ti].idle) forfeited += p[r]; else prize[ti] = p[r];
  });
  return { prize, rankOf, pool, forfeited, paidOut: p.reduce((a, b) => a + b, 0) - forfeited, rankedN: ranked.length };
}

function batchSe(batchMeans) { const k = batchMeans.length; if (k < 2) return NaN; return sd(batchMeans) / Math.sqrt(k); }

/** Main metrics for one structure x N x mix. B = 1 (everything is in tickets), S = 0 unless given. */
function runConfig(banks, { structure, N, mix, B = 1, S = 0, poolShare = 0.85, playerSeasons = 150000, label }) {
  const rnd = stream(`cfg-${label ?? ''}-${structure}-${N}-${JSON.stringify(mix)}-${B}-${S}-${poolShare}`);
  const pols = field(N, mix);
  const seasons = Math.max(400, Math.ceil(playerSeasons / N));
  const BATCHES = 40;
  const per = {}; for (const p of ['sharp', 'good', 'average', 'novice']) per[p] = { n: 0, net: 0, net2: 0, paid: 0, back: 0, batch: Array.from({ length: BATCHES }, () => ({ n: 0, net: 0 })) };
  let back = 0, total = 0, champ = 0, top10 = 0, poolSum = 0;
  const nets = [];
  const backBatch = Array.from({ length: BATCHES }, () => ({ n: 0, b: 0 }));
  for (let t = 0; t < seasons; t++) {
    const tickets = pols.map((p) => ({ owner: p, ...drawTicket(banks, p, rnd) }));
    const res = settle(tickets, rnd, { structure, B, poolShare, S });
    const bi = t % BATCHES;
    let champPrize = 0, t10 = 0; const n10 = ceilFrac(N, 1000);
    tickets.forEach((tk, i) => {
      const net = res.prize[i] - B;
      const q = per[tk.owner];
      q.n++; q.net += net; q.net2 += net * net; if (res.prize[i] > 0) q.paid++; if (res.prize[i] >= B - 1e-9) q.back++;
      q.batch[bi].n++; q.batch[bi].net += net;
      if (res.prize[i] >= B - 1e-9) { back++; backBatch[bi].b++; }
      backBatch[bi].n++;
      total++;
      if (nets.length < 300000) nets.push(net / B);
      if (res.rankOf[i] === 0) champPrize = res.prize[i];
      if (res.rankOf[i] < n10) t10 += res.prize[i];
    });
    champ += champPrize / B; top10 += t10 / res.pool; poolSum += res.pool;
  }
  nets.sort((a, b) => a - b);
  const bySkill = {};
  for (const [p, q] of Object.entries(per)) {
    if (!q.n) continue;
    bySkill[p] = {
      n: q.n, meanNet: q.net / q.n / B, se: batchSe(q.batch.filter((b) => b.n).map((b) => b.net / b.n / B)),
      pPaid: q.paid / q.n, pBack: q.back / q.n,
    };
  }
  return {
    structure, N, mix, B, S, poolShare, seasons,
    shareBack: back / total, shareBackSe: batchSe(backBatch.map((b) => b.b / b.n)),
    bySkill, champMultiple: champ / seasons, top10Share: top10 / seasons,
    netP10: quantile(nets, 0.1), netMedian: quantile(nets, 0.5), netP90: quantile(nets, 0.9),
  };
}

/** Retention proxy: 8 seasons, same players. */
function runRetention(banks, { structure, N, mix, runs }) {
  const rnd = stream(`ret-${structure}-${N}-${JSON.stringify(mix)}`);
  const pols = field(N, mix);
  const R = runs ?? Math.max(60, Math.ceil(20000 / N));
  const acc = {}; for (const p of ['sharp', 'good', 'average', 'novice', 'all']) acc[p] = { n: 0, paid3: 0, ok8: 0, pos8: 0 };
  for (let r = 0; r < R; r++) {
    const cum = new Float64Array(N), paid3 = new Uint8Array(N);
    for (let s = 0; s < 8; s++) {
      const tickets = pols.map((p) => ({ owner: p, ...drawTicket(banks, p, rnd) }));
      const res = settle(tickets, rnd, { structure, B: 1, poolShare: 0.85 });
      for (let i = 0; i < N; i++) { cum[i] += res.prize[i] - 1; if (s < 3 && res.prize[i] > 0) paid3[i] = 1; }
    }
    pols.forEach((p, i) => {
      for (const k of [p, 'all']) { const a = acc[k]; a.n++; a.paid3 += paid3[i]; if (cum[i] >= -1 - 1e-9) a.ok8++; if (cum[i] > 0) a.pos8++; }
    });
  }
  const out = {};
  for (const [k, a] of Object.entries(acc)) if (a.n) out[k] = { paidInFirst3: a.paid3 / a.n, withinOneTicketAfter8: a.ok8 / a.n, positiveAfter8: a.pos8 / a.n };
  return { structure, N, runs: R, ...out };
}

/**
 * Multi-entry: N other players (base mix, 1 ticket each) + one entrant with m tickets.
 * mode 'each': every ticket ranked; mode 'best': only his best ticket ranked, the others' money stays in the pool.
 * Baseline for "others": the same field where the entrant buys 1 ticket.
 */
function runMulti(banks, { structure, N, policy, m, mode = 'each', seasons = 4000 }) {
  const rnd = stream(`multi-${structure}-${N}-${policy}-${m}-${mode}`);
  const pols = field(N, MIXES.base);
  let entNet = 0, entShare = 0, othersNet = 0, entNet2 = 0;
  const bm = [];
  for (let t = 0; t < seasons; t++) {
    const tickets = pols.map((p) => ({ owner: 'other', ...drawTicket(banks, p, rnd) }));
    const mine = [];
    for (let j = 0; j < m; j++) mine.push({ owner: 'ent', ...drawTicket(banks, policy, rnd) });
    if (mode === 'best') {
      mine.sort((a, b) => b.s - a.s || b.r - a.r || a.x - b.x);
      mine.forEach((x, j) => { x.ranked = j === 0; });
    }
    const all = [...tickets, ...mine];
    const res = settle(all, rnd, { structure, B: 1, poolShare: 0.85 });
    let e = 0, o = 0;
    all.forEach((tk, i) => { if (tk.owner === 'ent') e += res.prize[i]; else o += res.prize[i] - 1; });
    entNet += e - m; entNet2 += (e - m) ** 2; entShare += e / res.pool; othersNet += o / N;
    bm.push(e - m);
  }
  const k = 40, size = Math.floor(seasons / k);
  const batches = Array.from({ length: k }, (_, i) => mean(bm.slice(i * size, (i + 1) * size)));
  return { structure, N, policy, m, mode, entrantNet: entNet / seasons, entrantNetSe: batchSe(batches), entrantNetPerTicket: entNet / seasons / m, entrantPoolShare: entShare / seasons, othersMeanNet: othersNet / seasons };
}

/** Idle tickets: k tickets that never play (score 0, no card), added to a field of N. */
function runIdle(banks, { structure, N, k, forfeit, seasons = 6000 }) {
  const rnd = stream(`idle-${structure}-${N}-${k}-${forfeit}`);
  const pols = field(N, MIXES.base);
  let idleNet = 0, realNet = 0, idlePaidTickets = 0, rolled = 0, realBack = 0;
  for (let t = 0; t < seasons; t++) {
    const tickets = pols.map((p) => ({ owner: p, ...drawTicket(banks, p, rnd) }));
    for (let j = 0; j < k; j++) tickets.push({ owner: 'idle', s: 0, r: 0, x: 0, idle: true });
    const res = settle(tickets, rnd, { structure, B: 1, poolShare: 0.85, idleForfeit: forfeit });
    let ip = 0, rn = 0;
    tickets.forEach((tk, i) => {
      if (tk.idle) { ip += res.prize[i]; if (res.prize[i] > 0) idlePaidTickets++; }
      else { rn += res.prize[i] - 1; if (res.prize[i] >= 1 - 1e-9) realBack++; }
    });
    idleNet += ip - k; realNet += rn / N; rolled += res.forfeited;
  }
  return { structure, N, idleTickets: k, forfeitRule: forfeit, idleOwnerNet: idleNet / seasons, idleTicketsPaidPerSeason: idlePaidTickets / seasons, realPlayersMeanNet: realNet / seasons, realPlayersShareBack: realBack / (seasons * N), rolledOverPerSeason: rolled / seasons };
}

// ------------------------------------------------------------------------------------------------ validation
function validate(ctx) {
  const rep = {};
  // 1. engine battle vs exact winPair (reference) on random matchups
  const rnd = stream('validate');
  let maxDiff = 0; const rows = [];
  for (let t = 0; t < 6; t++) {
    const a = VALID_SETUPS[ri(rnd, VALID_SETUPS.length)], d = VALID_SETUPS[ri(rnd, VALID_SETUPS.length)];
    const me = { setup: [...a], focus: ri(rnd, 4), element: ri(rnd, 4), affinity: ri(rnd, 4), evolution: 'none' };
    const op = { setup: [...d], focus: ri(rnd, 4), element: ri(rnd, 4), affinity: ri(rnd, 4), evolution: 'none' };
    const arena = ri(rnd, 4);
    let w = 0; const n = 20000;
    for (let i = 0; i < n; i++) w += battle({ challenger: me, defender: op, arena, dice: dice(rnd) }).challengerWins ? 1 : 0;
    const rA = rel(me.element, op.element);
    const pa = profile(a, me.focus === me.affinity ? me.affinity : 4, RULE), pb = profile(d, op.focus === op.affinity ? op.affinity : 4, RULE);
    const out = [0, 0];
    winPair(RULE, pa, pb, ELEM[rA] + (arena === me.element ? ARENA_BONUS : 0), ELEM[2 - rA] + (arena === op.element ? ARENA_BONUS : 0), out, rA);
    const diff = Math.abs(w / n - out[1]);
    maxDiff = Math.max(maxDiff, diff / Math.sqrt(out[1] * (1 - out[1]) / n || 1e-9));
    rows.push({ challenger: key(a), defender: key(d), engineMC: w / n, exact: out[1] });
  }
  rep.engineVsExact = { rows, maxZ: maxDiff };
  // 2. traced careers, one per policy, checked step by step against the career rules
  rep.traces = {};
  for (const p of ['sharp', 'average', 'novice']) {
    const tr = []; const r = playCareer(ctx, p, stream('trace-' + p), POLICY[p], tr);
    rep.traces[p] = { result: r, battles: tr };
  }
  // 3. reproducibility: same stream -> same career
  const x1 = playCareer(ctx, 'sharp', stream('repro'));
  const x2 = playCareer(ctx, 'sharp', stream('repro'));
  rep.reproducible = JSON.stringify(x1) === JSON.stringify(x2);
  return rep;
}

// ------------------------------------------------------------------------------------------------ printing
const f2 = (x) => (x == null || Number.isNaN(x) ? '  -  ' : (x >= 0 ? ' ' : '') + x.toFixed(2));
const pct = (x) => (x == null ? '  - ' : (100 * x).toFixed(0).padStart(3) + '%');
function table(title, header, rows) {
  console.log('\n' + title);
  console.log(header.join(' | '));
  for (const r of rows) console.log(r.join(' | '));
}

// ------------------------------------------------------------------------------------------------ main
async function main() {
  const t0 = Date.now();
  mkdirSync(OUT, { recursive: true });
  const results = { seed: SEED, scale: SCALE, startedAt: new Date().toISOString() };
  const payoutChecks = assertPayouts();
  results.payoutChecks = payoutChecks;
  // where structure B has to scale its fixed multiples down (S = 0)
  results.bScaledAt = {};
  for (const share of [0.8, 0.85, 0.9]) {
    const list = [];
    for (let N = 1; N <= 300; N++) {
      const n50 = ceilFrac(N, 5000), n25 = ceilFrac(N, 2500), n10 = ceilFrac(N, 1000);
      let sum = 0; for (let i = 0; i < N; i++) sum += i < n10 ? 2.5 : i < n25 ? 1.5 : i < n50 ? 1 : 0;
      if (sum >= share * N) list.push(N);
    }
    results.bScaledAt[share] = list;
  }
  console.log('structure B scales its multiples down (bands >= pool) at N =', JSON.stringify(results.bScaledAt));
  console.log('payout checks (never above pool, N=1..300, B in {1,3,10}, S in {0,20}, pool share .80/.85/.90):', JSON.stringify(payoutChecks));

  const ctx = makeContext();
  results.pool = ctx.pool.map((p) => ({ setup: key(p.setup), w: p.w }));
  results.calibration = { pHighIfArenaMine: ctx.pm, pHighIfNot: ctx.pn };
  results.sharpMenuTop10 = ctx.ranked.slice(0, 10).map((i) => key(VALID_SETUPS[i]));
  console.log(`rival pool: ${results.pool.length} setups; average reader: P(high|arena mine)=${ctx.pm.toFixed(3)}, P(high|not)=${ctx.pn.toFixed(3)}  [${((Date.now() - t0) / 1000).toFixed(0)} s]`);

  // tune sharp thresholds (small banks), then build banks
  if (!argv.includes('--no-tune')) {
    const tune = [];
    for (const thE of [0.8, 0.9, 0.95]) for (const thA of [0.5, 0.7, 0.85]) {
      const b = buildBank(ctx, 'sharp', Math.round(1500 * Math.max(SCALE, 0.3)), { thE, thA });
      tune.push({ thE, thA, mean: mean([...b.score]) });
    }
    tune.sort((a, b) => b.mean - a.mean);
    POLICY.sharp = { thE: tune[0].thE, thA: tune[0].thA };
    results.sharpTuning = tune;
    console.log('sharp tuning (mean career score):', tune.map((t) => `${t.thE}/${t.thA}:${t.mean.toFixed(2)}`).join('  '));
  }
  const nBank = Math.round(20000 * SCALE);
  const banks = {};
  for (const p of ['sharp', 'good', 'average', 'novice']) banks[p] = buildBank(ctx, p, nBank);
  results.validation = validate(ctx);
  const srnd = stream('bankstats');
  results.policies = { definitions: POLICY };
  for (const p of ['sharp', 'good', 'average', 'novice']) results.policies[p] = bankStats(banks[p], srnd);
  console.log(`banks built: ${nBank} careers per policy  [${((Date.now() - t0) / 1000).toFixed(0)} s]`);
  table('Policies (career = one free-mode career; ticket = sum of 3 careers)',
    ['policy ', 'career mean', 'sd  ', 'ticket mean', 'sd  ', 'wins', 'Radiant', 'Plain', 'Scarred', 'no card', 'fled', 'evolved at', 'lik. violations'],
    ['sharp', 'good', 'average', 'novice'].map((p) => { const s = results.policies[p]; return [p.padEnd(7), f2(s.careerMean), f2(s.careerSd), f2(s.ticketMean), f2(s.ticketSd), f2(s.winsMean), pct(s.radiant), pct(s.plain), pct(s.scarred), pct(s.unevolved), pct(s.fled), f2(s.meanEvolvedAt), s.violations]; }));
  // skill vs ticket: correlation in the base field
  {
    const r = stream('corr'); const xs = [], ys = [];
    for (let i = 0; i < 30000; i++) { const p = ['sharp', 'average', 'average', 'average', 'novice'][ri(r, 5)]; xs.push({ sharp: 2, average: 1, novice: 0 }[p]); ys.push(drawTicket(banks, p, r).s); }
    const mx = mean(xs), my = mean(ys); let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    results.skillTicketCorrelation = sxy / Math.sqrt(sxx * syy);
    // probability a sharp ticket beats an average ticket, average beats novice
    const beat = (a, b) => { let w = 0; for (let i = 0; i < 20000; i++) { const x = drawTicket(banks, a, r).s, y = drawTicket(banks, b, r).s; w += x > y ? 1 : x === y ? 0.5 : 0; } return w / 20000; };
    results.pairwise = { sharpBeatsAverage: beat('sharp', 'average'), averageBeatsNovice: beat('average', 'novice'), sharpBeatsNovice: beat('sharp', 'novice') };
    console.log(`skill level vs ticket score correlation (base mix): ${results.skillTicketCorrelation.toFixed(3)}; P(sharp ticket > average ticket) = ${results.pairwise.sharpBeatsAverage.toFixed(3)}, P(average > novice) = ${results.pairwise.averageBeatsNovice.toFixed(3)}`);
  }

  // ---- main grid
  const NS = [5, 10, 20, 50, 100, 300];
  const PS = Math.round(150000 * SCALE);
  results.grid = [];
  for (const [mixName, mix] of Object.entries(MIXES)) for (const st of Object.keys(STRUCTURES)) for (const N of NS) {
    const r = runConfig(banks, { structure: st, N, mix, playerSeasons: PS });
    r.mixName = mixName; results.grid.push(r);
  }
  for (const mixName of Object.keys(MIXES)) {
    table(`Main grid, mix ${mixName} (B = 1, pool = 0.85 N B; net in tickets)`,
      ['str', '  N', 'back>=B', 'sharp net', 'P paid', 'good net', 'avg net', 'P paid', 'nov net', 'P paid', 'champ xB', 'top10% share', 'p10 ', 'median', 'p90 '],
      results.grid.filter((r) => r.mixName === mixName).map((r) => [r.structure, String(r.N).padStart(3), pct(r.shareBack),
        f2(r.bySkill.sharp?.meanNet), pct(r.bySkill.sharp?.pPaid), f2(r.bySkill.good?.meanNet), f2(r.bySkill.average?.meanNet), pct(r.bySkill.average?.pPaid),
        f2(r.bySkill.novice?.meanNet), pct(r.bySkill.novice?.pPaid), f2(r.champMultiple), pct(r.top10Share), f2(r.netP10), f2(r.netMedian), f2(r.netP90)]));
  }
  console.log(`[${((Date.now() - t0) / 1000).toFixed(0)} s]`);

  // ---- retention
  results.retention = [];
  for (const st of Object.keys(STRUCTURES)) for (const N of NS) results.retention.push(runRetention(banks, { structure: st, N, mix: MIXES.base, runs: Math.max(40, Math.round(Math.max(60, 20000 / N) * SCALE)) }));
  table('Retention proxy, base mix, 8 seasons with the same players', ['str', '  N', 'paid in 1st 3 (all)', 'sharp', 'avg', 'nov', 'net >= -1 ticket after 8 (all)', 'sharp', 'avg', 'nov'],
    results.retention.map((r) => [r.structure, String(r.N).padStart(3), pct(r.all.paidInFirst3), pct(r.sharp?.paidInFirst3), pct(r.average?.paidInFirst3), pct(r.novice?.paidInFirst3), pct(r.all.withinOneTicketAfter8), pct(r.sharp?.withinOneTicketAfter8), pct(r.average?.withinOneTicketAfter8), pct(r.novice?.withinOneTicketAfter8)]));

  // ---- multi-entry
  const MS = Math.round(4000 * SCALE) || 400;
  results.multi = [];
  for (const N of [20, 50]) for (const st of ['A', 'B', 'E']) for (const policy of ['sharp', 'average', 'novice']) for (const m of [1, 3, 10, 30]) {
    results.multi.push(runMulti(banks, { structure: st, N, policy, m, mode: 'each', seasons: MS }));
    if (m > 1) results.multi.push(runMulti(banks, { structure: st, N, policy, m, mode: 'best', seasons: MS }));
  }
  table('Multi-entry: N others (base mix) + one entrant with m tickets (B = 1)', ['  N', 'str', 'policy ', '  m', 'mode', 'entrant net', 'se  ', 'net/ticket', 'pool share', 'others mean net'],
    results.multi.map((r) => [String(r.N).padStart(3), r.structure, r.policy.padEnd(7), String(r.m).padStart(3), r.mode.padEnd(4), f2(r.entrantNet), f2(r.entrantNetSe), f2(r.entrantNetPerTicket), pct(r.entrantPoolShare), f2(r.othersMeanNet)]));
  // cap: smallest m at which a sharp entrant's share exceeds 25%
  results.capSearch = [];
  for (const N of [20, 50]) for (const st of ['A', 'B', 'E']) {
    const rows = [];
    for (const m of [1, 2, 3, 4, 5, 6, 8, 10, 15, 20]) rows.push(runMulti(banks, { structure: st, N, policy: 'sharp', m, mode: 'each', seasons: Math.round(MS / 2) || 200 }));
    results.capSearch.push({ N, structure: st, rows: rows.map((r) => ({ m: r.m, share: r.entrantPoolShare, net: r.entrantNet, perTicket: r.entrantNetPerTicket })) });
  }
  table('Cap search: sharp entrant, every ticket ranked: pool share by number of tickets m', ['  N', 'str', ...[1, 2, 3, 4, 5, 6, 8, 10, 15, 20].map((m) => `m=${m}`)],
    results.capSearch.map((c) => [String(c.N).padStart(3), c.structure, ...c.rows.map((r) => pct(r.share))]));

  // ---- idle tickets
  results.idle = [];
  for (const st of Object.keys(STRUCTURES)) for (const forfeit of [false, true]) results.idle.push(runIdle(banks, { structure: st, N: 20, k: 30, forfeit, seasons: Math.round(6000 * SCALE) || 600 }));
  table('30 idle tickets (never played, score 0) added to a field of 20', ['str', 'forfeit rule', 'idle owner net', 'idle tickets paid/season', 'real players mean net', 'real share back', 'rolled over'],
    results.idle.map((r) => [r.structure, String(r.forfeitRule).padEnd(5), f2(r.idleOwnerNet), f2(r.idleTicketsPaidPerSeason), f2(r.realPlayersMeanNet), pct(r.realPlayersShareBack), f2(r.rolledOverPerSeason)]));

  // ---- sponsor
  results.sponsor = [];
  for (const st of ['A', 'B', 'C', 'E']) for (const B of [3, 10]) for (const S of [0, 20]) for (const N of [5, 10, 20, 50]) {
    const r = runConfig(banks, { structure: st, N, mix: MIXES.base, B, S, playerSeasons: Math.round(80000 * SCALE), label: 'sponsor' });
    results.sponsor.push(r);
  }
  table('Sponsor amount S per season (base mix). Net in tickets (divide by B already applied)', ['str', '  B', '  S', '  N', 'back>=B', 'sharp net', 'avg net', 'nov net'],
    results.sponsor.map((r) => [r.structure, String(r.B).padStart(3), String(r.S).padStart(3), String(r.N).padStart(3), pct(r.shareBack), f2(r.bySkill.sharp?.meanNet), f2(r.bySkill.average?.meanNet), f2(r.bySkill.novice?.meanNet)]));

  // ---- rake
  results.rake = [];
  for (const st of ['B', 'E']) for (const share of [0.9, 0.85, 0.8]) for (const N of NS) {
    results.rake.push(runConfig(banks, { structure: st, N, mix: MIXES.base, poolShare: share, playerSeasons: Math.round(80000 * SCALE), label: 'rake' }));
  }
  table('Rake: pool share 0.90 (5%+5%), 0.85 (10%+5%), 0.80 (15%+5%), base mix', ['str', 'pool share', '  N', 'back>=B', 'sharp net', 'avg net', 'nov net'],
    results.rake.map((r) => [r.structure, r.poolShare.toFixed(2), String(r.N).padStart(3), pct(r.shareBack), f2(r.bySkill.sharp?.meanNet), f2(r.bySkill.average?.meanNet), f2(r.bySkill.novice?.meanNet)]));

  // ---- worked examples of E at B = 3
  results.workedE = {};
  for (const N of [5, 20, 50, 100]) {
    const B = 3_000_000n; // B = 3 tokens, 6 decimals
    const pool = (BigInt(N) * B * 85n) / 100n;
    const r = payoutEInt(N, pool, B);
    results.workedE[N] = { pool: Number(pool) / 1e6, prizes: r.prizes.filter((x) => x > 0n).map((x) => Number(x) / 1e6), dust: Number(r.dust) / 1e6 };
  }
  console.log('\nStructure E at B = 3 (tokens):');
  for (const [N, w] of Object.entries(results.workedE)) console.log(`  N=${N} pool=${w.pool}: ${w.prizes.map((x) => x.toFixed(2)).join(' ')}  dust=${w.dust}`);

  results.seconds = (Date.now() - t0) / 1000;
  const file = join(OUT, `season-economy-${SEED}${QUICK ? '-quick' : ''}.json`);
  // banks: keep the summary, not every career
  writeFileSync(file, JSON.stringify(results, null, 1));
  console.log(`\nwrote ${file}  [${results.seconds.toFixed(0)} s]`);
}

main().catch((e) => { console.error(e); process.exit(1); });
