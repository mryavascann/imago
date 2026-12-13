// Focus mechanism measurement (fifth pass). Every setup also picks a focus; if the focus equals the hidden affinity,
// that stat's attunement bonus applies (aff = 0..3 in profile), otherwise no bonus at all (aff = 4).
// States: 0..3 = attuned on that affinity; 4 = not attuned.
// node focus.mjs <rule-genes.json> '<fB json>' [q_field] [output.json]
//   q_field: probability that the field's players hit their focus (0.25 = random; 0.8 = guided by the posterior)
import fs from 'node:fs';
import { SETUPS, STAT, fmt, profile, winPair, bonusPairs, topK } from './core.mjs';
import { toRule } from './genes.mjs';
import { hcuTx } from './hcu.mjs';

export function focusRule(genes, fB) {
  const r = toRule({ ...genes, affQ: [0, 0, 0, 0], affF: [0, 0, 0, 0] });
  r.focusMode = true; r.fB = fB; r.fPpts = !!process.env.FPPTS || !!genes.fPpts;
  return r;
}

// win rate of every (setup, state) against a mixed opponent list
function table(rule, profs, opp, pairs) {
  const out = [0, 0];
  const W = new Float64Array(profs.length);
  for (let i = 0; i < profs.length; i++) {
    let acc = 0;
    for (const o of opp) for (const bp of pairs) { winPair(rule, profs[i], o.prof, bp.bA, bp.bB, out, bp.rA); acc += o.w * bp.w * 0.5 * (out[0] + out[1]); }
    W[i] = acc;
  }
  return W;
}

// for the career scripts: the strong field under the focus rule
export function focusField(rule) { const r = measure(rule, { q: 0.25, iters: 5, light: true }); return { field: r.field }; }
// 5-state table against a mixed opponent (the field; its focus hits with probability q), with the evolution bonus
export function focusTable(rule, field, mod, q = 0.25) {
  const pairs = bonusPairs(rule);
  const profs = []; for (let i = 0; i < SETUPS.length; i++) for (let st = 0; st < 5; st++) profs.push(profile(SETUPS[i], st, rule, mod));
  const opp = []; for (const f of field) { for (let b = 0; b < 4; b++) opp.push({ prof: profile(SETUPS[f.idx], b, rule, null), w: f.w * q / 4 }); opp.push({ prof: profile(SETUPS[f.idx], 4, rule, null), w: f.w * (1 - q) }); }
  return table(rule, profs, opp, pairs);
}
export function measure(rule, opts = {}) {
  const q = opts.q ?? 0.25, iters = opts.iters ?? 6, K = 60, nS = SETUPS.length;
  const P = []; for (let i = 0; i < nS; i++) for (let st = 0; st < 5; st++) P.push(profile(SETUPS[i], st, rule, null));
  const pairs = bonusPairs(rule);
  const oppMix = (field, qq) => { const o = []; for (const f of field) { for (let b = 0; b < 4; b++) o.push({ prof: P[f.idx * 5 + b], w: f.w * qq / 4 }); o.push({ prof: P[f.idx * 5 + 4], w: f.w * (1 - qq) }); } return o; };
  // value of a player with a random focus: (1/16)Σ_a W_a + (3/4) W_4
  const U = (W, i) => (W[i * 5] + W[i * 5 + 1] + W[i * 5 + 2] + W[i * 5 + 3]) / 16 + 0.75 * W[i * 5 + 4];
  let field = SETUPS.map((_, idx) => ({ idx, w: 1 / nS })).filter((_, i) => i % 3 === 0).map((f, _, arr) => ({ idx: f.idx, w: 1 / arr.length }));
  let W = null, sc = null; const hist = [];
  for (let it = 0; it < iters; it++) {
    W = table(rule, P, oppMix(field, q), pairs);
    sc = new Float64Array(nS); for (let i = 0; i < nS; i++) sc[i] = U(W, i);
    const top = topK(sc, K);
    hist.push({ best: fmt(SETUPS[top[0]]), score: sc[top[0]], set: new Set(top) });
    field = top.map((idx) => ({ idx, w: 1 / K }));
  }
  const last = hist[hist.length - 1].set, overlap = hist.map((h) => [...h.set].filter((x) => last.has(x)).length);
  const F = field.map((f) => f.idx);
  const order = topK(sc, nS), best = order[0];
  const m = { hist: hist.map((h) => `${h.best} ${(h.score * 100).toFixed(1)}%`), overlap };
  m.H2 = { best: fmt(SETUPS[best]), score: sc[best] };
  m.H3 = { within5: order.filter((i) => sc[i] >= sc[best] - 0.05).length, statAvg: [0, 1, 2, 3].map((k) => F.reduce((s, i) => s + SETUPS[i][k], 0) / F.length) };
  const affWin = [0, 1, 2, 3].map((a) => F.reduce((s, i) => s + (0.25 * W[i * 5 + a] + 0.75 * W[i * 5 + 4]), 0) / F.length);
  m.H5 = { affWin, spread: Math.max(...affWin) - Math.min(...affWin) };
  // aware: hits the focus in every battle
  const aware = [0, 1, 2, 3].map((a) => { let mx = 0, mi = 0; for (let i = 0; i < nS; i++) if (W[i * 5 + a] > mx) { mx = W[i * 5 + a]; mi = i; } return { p: mx, setup: fmt(SETUPS[mi]) }; });
  m.H6 = { aware, gain: aware.map((x, a) => x.p - (0.25 * W[best * 5 + a] + 0.75 * W[best * 5 + 4])), rightMinusWrong: [0, 1, 2, 3].map((a) => F.reduce((s, i) => s + (W[i * 5 + a] - W[i * 5 + 4]), 0) / F.length) };
  if (opts.light) return { field, W, hist };
  // H1: by element relation, both sides with a random focus, strong field
  m.H1 = [0, 1, 2].map((rr) => { const pr = bonusPairs(rule, rr); const fp = F.flatMap((i) => [0, 1, 2, 3, 4].map((st) => ({ prof: P[i * 5 + st], w: (st < 4 ? 1 / 16 : 0.75) / F.length }))); const Wr = table(rule, fp.map((x) => x.prof), oppMix(field, q), pr); return fp.reduce((s, x, j) => s + x.w * Wr[j], 0); });
  // H7, H8: matchups within the field (subsample)
  const sub = F.filter((_, j) => j % 3 === 0), out = [0, 0];
  let mid = 0, tw = 0, rs = 0, rn = 0;
  for (const i of sub) for (const j of sub) {
    let mx = -1, mn = 2;
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let rr = 0; rr < 3; rr++) {
      const rw = rr === 1 ? 0.5 : 0.25; let pNat = 0;
      for (const bp of bonusPairs(rule, rr)) for (const [sa, wa] of [[a, 0.25], [4, 0.75]]) for (const [sb, wb] of [[b, q], [4, 1 - q]]) {
        winPair(rule, P[i * 5 + sa], P[j * 5 + sb], bp.bA, bp.bB, out, bp.rA);
        const p = 0.5 * (out[0] + out[1]), w = bp.w * wa * wb;
        pNat += w * p; const ww = rw * w / 16; tw += ww; if (out[1] > 0.1 && out[1] < 0.9) mid += ww;
      }
      if (pNat > mx) mx = pNat; if (pNat < mn) mn = pNat;
    }
    rs += mx - mn; rn++;
  }
  m.H7 = mid / tw; m.H8 = rs / rn;
  m.field = F.map((i) => fmt(SETUPS[i]));
  m.W = Array.from(W); m.best = best;
  return m;
}

if (process.argv[1] && process.argv[1].endsWith('focus.mjs')) {
  const g = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const fB = JSON.parse(process.argv[3]);
  const q = Number(process.argv[4] ?? 0.25);
  const rule = focusRule(g, fB);
  const t0 = Date.now();
  const m = measure(rule, { q });
  const f = (x) => (100 * x).toFixed(1);
  const h = hcuTx(rule);
  console.log(`focus bonuses [Power hit, Armor points, Speed points, Vitality] = ${JSON.stringify(fB)} · field focus hit rate ${q}`);
  console.log(`field: ${m.hist.join(' | ')} · overlap ${m.overlap.join(',')}`);
  console.log(`H1 superior ${f(m.H1[0])}% neutral ${f(m.H1[1])}% weak ${f(m.H1[2])}% · H2 ${f(m.H2.score)}% ${m.H2.best} · H5 ${m.H5.affWin.map(f).join('/')} spread ${f(m.H5.spread)}`);
  console.log(`H6 aware gain ${m.H6.gain.map(f).join(' / ')} · right − wrong focus (field mean) ${m.H6.rightMinusWrong.map(f).join(' / ')} · aware best ${m.H6.aware.map((x) => x.setup).join(', ')}`);
  console.log(`H3 ${m.H3.within5} setups, field mean ${m.H3.statAvg.map((x) => x.toFixed(1)).join('/')} · H7 ${f(m.H7)}% · H8 ${m.H8.toFixed(2)} · HCU (old count) ${(h.tot / 1e6).toFixed(2)}/${(h.dep / 1e6).toFixed(2)} · ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (process.argv[5]) fs.writeFileSync(process.argv[5], JSON.stringify({ fB, q, m: { ...m, W: undefined } }, null, 1));
}
