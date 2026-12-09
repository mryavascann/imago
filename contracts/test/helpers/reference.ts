// Bridge to the frozen reference rule in `packages/rules/reference/` (never edited from here, only imported).
// The rule object is ONLY `toRule(huy-kural-genler.json)`; `ruleV2()` is an older rule and is not used.
import fs from "node:fs";
// @ts-expect-error plain ESM module without type declarations
import { profile, roundBases, fightSample, rel, rng } from "../../../packages/rules/reference/huy-cekirdek.mjs";
// @ts-expect-error plain ESM module without type declarations
import { toRule } from "../../../packages/rules/reference/huy-genler.mjs";

const genesUrl = new URL("../../../packages/rules/reference/genler/huy-kural-genler.json", import.meta.url);
const evoUrl = new URL("../../../packages/rules/reference/genler/huy-kural-evrim.json", import.meta.url);

export const RULE = toRule(JSON.parse(fs.readFileSync(genesUrl, "utf8")));
export const EVO = JSON.parse(fs.readFileSync(evoUrl, "utf8"));
export const seededRng: (seed: number) => () => number = rng;

/** Evolution class of a creature: none, Radiant (element+affinity right), Plain (element right), Scarred. */
export type EvoClass = "none" | "radiant" | "plain" | "scarred";

export function evoClassOf(element: number, affinity: number, guessElement: number, guessAffinity: number): EvoClass {
  if (guessElement !== element) return "scarred";
  return guessAffinity === affinity ? "radiant" : "plain";
}

export type Side = {
  setup: [number, number, number, number]; // Power, Armor, Speed, Vitality (setup points)
  focus: number; // 0..3 (anything else is invalid input)
  element: number; // 0 Fire, 1 Grass, 2 Earth, 3 Water
  affinity: number; // 0 Power, 1 Armor, 2 Speed, 3 Vitality
  evo: EvoClass;
};

export type Dice = {
  hit: number[]; // 6 values 0..3, order A r1, B r1, A r2, B r2, A r3, B r3
  crit: number[]; // 3 values 0..15, one per round, used by the faster side
  coin: number[]; // 2 values 0..1, [challenger, defender]
};

export type Expected = {
  validA: boolean;
  validB: boolean;
  profA: { P: number; A: number; S: number; H: number; hp: number; hit: number };
  profB: { P: number; A: number; S: number; H: number; hp: number; hit: number };
  attunedA: boolean;
  attunedB: boolean;
  aFirst: boolean;
  surge: boolean;
  /** Exact hits in strike order (first striker r1, second striker r1, ...); a strike that did not happen is 0. */
  strikeHits: number[];
  /** Strikes that happened (1..6): strike order, stopping at the first faint. */
  strikes: number;
  /** Per-round crit flags of the first striker, only for strikes that happened. */
  crits: boolean[];
  hitsA: number[];
  hitsB: number[];
  dmgToA: number;
  dmgToB: number;
  hpLeftA: number;
  hpLeftB: number;
  ko: number;
  aWinFight: boolean;
  challengerWins: boolean;
  /** Packed bars: 2 bits per round (bits 0-1 round 1, 2-3 round 2, 4-5 round 3). 3 above half, 2 half..quarter, 1 below quarter, 0 fainted. */
  barsA: number;
  barsB: number;
  /** 0 neutral, 1 superior, 2 weak (challenger's element relation). */
  effectiveness: number;
};

export function isValid(s: Side): boolean {
  const [p, a, sp, h] = s.setup;
  return p + a + sp + h === 16 && s.setup.every((x) => x >= 0 && x <= 8) && s.focus >= 0 && s.focus <= 3;
}

function attuned(s: Side): boolean {
  return s.evo === "radiant" || s.focus === s.affinity;
}

function profileOf(s: Side) {
  // `aff` in the reference means: affinity index if attunement applies this battle, else 4.
  const aff = attuned(s) ? s.affinity : 4;
  const mod = s.evo === "radiant" ? EVO.shiny : s.evo === "plain" ? EVO.ord : s.evo === "scarred" ? EVO.wound : null;
  return profile(s.setup, aff, RULE, mod);
}

function barState(hp: number, dmg: number): number {
  const left = hp - dmg;
  return (left > hp >> 1 ? 1 : 0) + (left > hp >> 2 ? 1 : 0) + (left > 0 ? 1 : 0);
}

/** Runs the reference `fightSample` with the given explicit dice (same injection as `huy-ornek-dovus.mjs`). */
export function referenceBattle(A: Side, B: Side, arena: number, dice: Dice): Expected {
  const pa = profileOf(A);
  const pb = profileOf(B);
  const rA = rel(A.element, B.element);
  const bonA = RULE.elem[rA] + (arena === A.element ? RULE.arena : 0);
  const bonB = RULE.elem[2 - rA] + (arena === B.element ? RULE.arena : 0);
  const D = 1 << RULE.dieBits;
  const dS = pa.S - pb.S;
  // fightSample call order per round: A die, [A crit if A faster], B die, [B crit if B faster]
  const seq: number[] = [];
  for (let r = 0; r < RULE.rounds; r++) {
    seq.push((dice.hit[2 * r] + 0.5) / D);
    if (RULE.spNum && dS > 0) seq.push(dice.crit[r] / 16 + 1e-9);
    seq.push((dice.hit[2 * r + 1] + 0.5) / D);
    if (RULE.spNum && dS < 0) seq.push(dice.crit[r] / 16 + 1e-9);
  }
  let i = 0;
  const rnd = () => seq[i++];
  const f = fightSample(RULE, pa, pb, bonA, bonB, false, rnd, rA);
  // sanity: the bases the reference used
  roundBases(RULE, pa, pb, bonA, new Int32Array(RULE.rounds));

  const hitsA = [0, 1, 2].map((r) => f.hitsA[r] ?? 0);
  const hitsB = [0, 1, 2].map((r) => f.hitsB[r] ?? 0);
  const first = f.aFirst ? hitsA : hitsB;
  const second = f.aFirst ? hitsB : hitsA;
  const firstEv = f.aFirst ? f.evA : f.evB;
  const strikeHits: number[] = [];
  for (let r = 0; r < 3; r++) strikeHits.push(first[r], second[r]);
  const crits = [0, 1, 2].map((r) => ((firstEv[r] ?? 0) & 4) !== 0);
  const hpFirst = f.aFirst ? pa.hp : pb.hp;
  const hpSecond = f.aFirst ? pb.hp : pa.hp;
  let strikes = 0;
  for (let r = 0, toF = 0, toS = 0; r < 3; r++) {
    strikes++;
    toS += first[r];
    if (toS >= hpSecond) break;
    strikes++;
    toF += second[r];
    if (toF >= hpFirst) break;
  }

  // per-round own bars from the exact hits
  let barsA = 0;
  let barsB = 0;
  let dA = 0;
  let dB = 0;
  for (let r = 0; r < 3; r++) {
    dA += hitsB[r];
    dB += hitsA[r];
    barsA |= barState(pa.hp, dA) << (2 * r);
    barsB |= barState(pb.hp, dB) << (2 * r);
  }
  const validA = isValid(A);
  const validB = isValid(B);
  return {
    validA,
    validB,
    profA: pa,
    profB: pb,
    attunedA: attuned(A),
    attunedB: attuned(B),
    aFirst: f.aFirst,
    surge: Math.abs(dS) >= RULE.atilimT,
    strikeHits,
    strikes,
    crits,
    hitsA,
    hitsB,
    dmgToA: dA,
    dmgToB: dB,
    hpLeftA: f.hA,
    hpLeftB: f.hB,
    ko: f.ko,
    aWinFight: f.aWin,
    challengerWins: validA && (f.aWin || !validB),
    barsA,
    barsB,
    effectiveness: rA === 0 ? 1 : rA === 2 ? 2 : 0,
  };
}
