// Deterministic battle engine: the frozen rule (sections 2-4) with explicit dice.
//
// Two goals at once:
// 1. Battle math identical to the reference `fightSample` (packages/rules/reference/huy-cekirdek.mjs) for every
//    valid input, including evolution effects and tutorial-seed weakenings.
// 2. The private view in exactly the encoding BattleLib.sol emits, and the contract's semantics for invalid
//    inputs: the battle is still computed with 8-bit wrapping arithmetic (euint8), then a single validity
//    fold makes the challenger lose (challengerWins = validA AND (fightWon OR NOT validB)).
//
// For valid inputs no value ever wraps (BattleLib.sol header), so (1) and (2) never conflict.
import { rel, coreDmg } from '../reference/huy-cekirdek.mjs';
import {
  RULE, EVOLUTION_GENES, SETUP_BUDGET, STAT_MAX, FOCUS_COUNT, ROUNDS, MAX_EFFECTIVE_ARMOR, armorMultiplier,
} from './rule.js';
import { packView } from './view.js';

/**
 * @typedef {'none' | 'radiant' | 'plain' | 'scarred'} EvolutionClass
 * @typedef {{ hit: number, hp: number }} Weakening
 * @typedef {{
 *   setup: number[],            // [Power, Armor, Speed, Vitality] setup points (bytes)
 *   focus: number,              // 0..3 (anything else is invalid input)
 *   element: number,            // 0 Fire, 1 Grass, 2 Earth, 3 Water
 *   affinity: number,           // 0 Power, 1 Armor, 2 Speed, 3 Vitality
 *   evolution?: EvolutionClass, // default 'none'
 *   seedWeakening?: Weakening   // tutorial seeds only (see seeds.js)
 * }} Side
 * @typedef {{
 *   hits: number[],   // 6 dice randEuint8(4), order: challenger r1, defender r1, challenger r2, defender r2, ...
 *   crits: number[],  // 3 dice randEuint8(16), one per round, used by the faster side
 *   coins: number[]   // 2 dice randEuint8(2), "Attuned!" display coin: [challenger, defender]
 * }} Dice
 * @typedef {{
 *   hitView: number[],      // hit >> 1 per strike, strike order; a strike that did not happen is 0
 *   flags: number,          // bit0 challenger struck first, bit1 surge, bits2-4 crit r1..r3 (strikes that happened),
 *                           // bits5-7 number of strikes that happened (1..6, strike order, stop at the first faint)
 *   barsA: number,          // challenger's own bar, 2 bits per round (3 > half, 2 half..quarter, 1 <= quarter, 0 fainted)
 *   barsB: number,          // defender's own bar, same encoding
 *   extraA: number,         // challenger only: bits0-1 effectiveness (0 neutral, 1 superior, 2 weak), bit2 "Attuned!"
 *   attunedShownB: number   // defender only: 1 = show "Attuned!"
 * }} PrivateView
 */

/** Wraps to an unsigned byte, like euint8 arithmetic. */
export const u8 = (/** @type {number} */ x) => ((x % 256) + 256) % 256;

/** Evolution effects per class, from huy-kural-evrim.json. */
export function evolutionEffect(/** @type {EvolutionClass} */ evolution) {
  const g = EVOLUTION_GENES;
  const fx = evolution === 'radiant' ? g.shiny : evolution === 'plain' ? g.ord : evolution === 'scarred' ? g.wound : {};
  return {
    hit: fx.hit ?? 0,
    hp: fx.hp ?? 0,
    attunementPermanent: evolution === 'radiant' && !!g.shinyFocusPermanent,
  };
}

/**
 * Setup validity, exactly as the contract checks it: sum == 16 (8-bit sum), every stat <= 8, focus <= 3.
 * @param {number[]} setup @param {number} focus
 */
export function isValidSetup(setup, focus) {
  const b = setup.map(u8);
  return u8(b[0] + b[1] + b[2] + b[3]) === SETUP_BUDGET && b.every((x) => x <= STAT_MAX) && u8(focus) < FOCUS_COUNT;
}

/**
 * Seals one side: validity, attunement, effective stats, armor multiplier, HP, bar thresholds, flat hit bonus.
 * @param {Side} side
 */
export function sealSide(side) {
  const [p, a, s, v] = side.setup.map(u8);
  const focus = u8(side.focus);
  const evolution = side.evolution ?? 'none';
  const evo = evolutionEffect(evolution);
  const seed = side.seedWeakening ?? { hit: 0, hp: 0 };
  const attuned = focus === side.affinity || evo.attunementPermanent;
  // `aff` as in the reference profile(): the affinity index when attunement applies, else 4 (no bonus)
  const aff = attuned ? side.affinity : 4;
  const fB = RULE.fB;
  const P = u8(p + (aff === 0 ? fB[0] : 0));
  const A = u8(a + (aff === 1 ? fB[1] : 0));
  const S = u8(s + (aff === 2 ? fB[2] : 0));
  const H = v;
  const hpCurve = RULE.hpKnee
    ? RULE.hpMul * Math.min(H, RULE.hpKnee) + RULE.hpMul2 * Math.max(H - RULE.hpKnee, 0)
    : RULE.hpMul * H;
  const hp = u8(RULE.hpBase + hpCurve + (aff === 3 ? fB[3] : 0) + evo.hp + seed.hp);
  return {
    valid: isValidSetup(side.setup, side.focus),
    attuned,
    evolution,
    effective: { P, A, S, H },
    power7: u8(RULE.hitBase + P), // "7 + effective Power", as the contract stores it
    armorT: armorMultiplier(A),
    hp,
    dmgHalf: hp - (hp >> 1),
    dmgQuarter: hp - (hp >> 2),
    hitBonus: evo.hit + seed.hit, // per-hit flat bonus (Radiant +1, seed weakening negative)
  };
}

/** Effectiveness code of the challenger's element relation: 0 neutral, 1 superior, 2 weak (contract encoding). */
const EFFECTIVENESS = ['superior', 'neutral', 'weak'];
const effectivenessCode = (/** @type {number} */ relA) => (relA === 0 ? 1 : relA === 2 ? 2 : 0);

/**
 * Bar level after a round: 3 remaining > floor(hp/2), 2 remaining in (floor(hp/4), floor(hp/2)],
 * 1 remaining in (0, floor(hp/4)], 0 fainted. Computed as the contract does, from cumulative damage.
 */
function barLevel(dmg, alive, dmgHalf, dmgQuarter) {
  return (dmg < dmgHalf ? 1 : 0) + (dmg < dmgQuarter ? 1 : 0) + (alive ? 1 : 0);
}

/**
 * One battle with explicit dice.
 * @param {{ challenger: Side, defender: Side, arena: number, dice: Dice }} input
 */
export function battle({ challenger, defender, arena, dice }) {
  const A = sealSide(challenger);
  const B = sealSide(defender);
  const coins = dice.coins ?? [0, 0];

  // element relation (challenger's) and per-hit bonuses
  const relA = rel(challenger.element, defender.element); // 0 superior, 1 neutral, 2 weak
  const elementBonus = { challenger: RULE.elem[relA], defender: RULE.elem[2 - relA] };
  const arenaBonus = {
    challenger: arena === challenger.element ? RULE.arena : 0,
    defender: arena === defender.element ? RULE.arena : 0,
  };

  // core hit ((7 + P) * T[opponent armor]) >> 4 through the reference coreDmg. Power is passed so that
  // 7 + P equals the stored (possibly wrapped) byte; Armor is clamped to the table's "11+" column.
  const core = (/** @type {any} */ me, /** @type {any} */ opp) =>
    u8(coreDmg(RULE, me.power7 - RULE.hitBase, Math.min(opp.effective.A, MAX_EFFECTIVE_ARMOR)));
  const coreA = core(A, B);
  const coreB = core(B, A);

  const flat = {
    challenger: coreA + elementBonus.challenger + arenaBonus.challenger + A.hitBonus,
    defender: coreB + elementBonus.defender + arenaBonus.defender + B.hitBonus,
  };

  // speed: the strictly faster side strikes first; equal speed: the defender
  const sA = A.effective.S;
  const sB = B.effective.S;
  const challengerFirst = sA > sB;
  const diff = challengerFirst ? sA - sB : sB - sA;
  const surge = diff >= RULE.atilimT;
  const quick = diff >= RULE.roundT;
  const critThreshold = diff * RULE.spNum; // crit when crit die < threshold (die <= 15, so min(16, .) is moot)

  // per-round bases (die excluded), reference roundBases(): bonuses only for the faster side, clamped at 0
  const basesOf = (/** @type {number} */ f, /** @type {boolean} */ faster) =>
    Array.from({ length: ROUNDS }, (_, r) => {
      let b = f;
      if (faster && surge && r === 0) b += RULE.atilimX;
      if (faster && quick) b += RULE.roundX;
      return b < 0 ? 0 : u8(b);
    });
  const bases = {
    challenger: basesOf(flat.challenger, challengerFirst && diff > 0),
    defender: basesOf(flat.defender, !challengerFirst && diff > 0),
  };

  // raw hits (before "a fainted side does not strike"); only the faster side can crit
  const raw = { challenger: [], defender: [] };
  const critRolled = [];
  for (let r = 0; r < ROUNDS; r++) {
    const crit = u8(dice.crits[r]) < critThreshold;
    critRolled.push(crit);
    for (const [who, die, isFirst] of [
      ['challenger', dice.hits[2 * r], challengerFirst],
      ['defender', dice.hits[2 * r + 1], !challengerFirst],
    ]) {
      const h = u8(bases[who][r] + u8(die));
      raw[who].push(isFirst && crit ? u8(h + (h >> 1)) : h);
    }
  }

  // strike chain in the first/second frame with cumulative damage (8-bit, as on chain)
  const F = challengerFirst ? 'challenger' : 'defender';
  const S = challengerFirst ? 'defender' : 'challenger';
  const hpOf = { challenger: A.hp, defender: B.hp };
  const dmgTo = { challenger: 0, defender: 0 };
  const alive = { challenger: true, defender: true };
  const strikeHits = [];
  const critShown = [];
  const rounds = [];
  const hits = { challenger: [null, null, null], defender: [null, null, null] };
  const crits = { challenger: [false, false, false], defender: [false, false, false] };
  let koRound = 0;
  let strikeCount = 0;
  for (let r = 0; r < ROUNDS; r++) {
    const fStrikes = alive[F] && alive[S];
    const hF = fStrikes ? raw[F][r] : 0;
    dmgTo[S] = u8(dmgTo[S] + hF);
    alive[S] = dmgTo[S] < hpOf[S];
    const sStrikes = alive[S] && alive[F];
    const hS = sStrikes ? raw[S][r] : 0;
    dmgTo[F] = u8(dmgTo[F] + hS);
    alive[F] = dmgTo[F] < hpOf[F];
    strikeHits.push(hF, hS);
    strikeCount += (fStrikes ? 1 : 0) + (sStrikes ? 1 : 0);
    critShown.push(fStrikes && critRolled[r]);
    if (fStrikes) { hits[F][r] = hF; crits[F][r] = critRolled[r]; }
    if (sStrikes) hits[S][r] = hS;
    if (!koRound && !(alive[F] && alive[S])) koRound = r + 1;
    rounds.push({
      round: r + 1,
      first: { side: F, struck: fStrikes, hit: hF, crit: fStrikes && critRolled[r] },
      second: { side: S, struck: sStrikes, hit: hS, crit: false },
      damageTo: { ...dmgTo },
      hpLeft: { challenger: A.hp - dmgTo.challenger, defender: B.hp - dmgTo.defender },
      standing: { ...alive },
      bars: {
        challenger: barLevel(dmgTo.challenger, alive.challenger, A.dmgHalf, A.dmgQuarter),
        defender: barLevel(dmgTo.defender, alive.defender, B.dmgHalf, B.dmgQuarter),
      },
    });
  }

  // winner: F wins iff hpF + dmgToS + [F is defender] > hpS + dmgToF (8-bit); tie goes to the defender
  const xF = u8(hpOf[F] + dmgTo[S] + (challengerFirst ? 0 : 1));
  const xS = u8(hpOf[S] + dmgTo[F]);
  const firstWins = xF > xS;
  const challengerWonFight = challengerFirst === firstWins;
  const challengerWins = A.valid && (challengerWonFight || !B.valid);

  // private view, BattleLib.sol encoding
  const pack = (/** @type {'challenger'|'defender'} */ who) =>
    rounds.reduce((acc, rd, r) => acc | (rd.bars[who] << (2 * r)), 0);
  const shownA = (A.attuned ? 1 : 0) & u8(coins[0]);
  const shownB = (B.attuned ? 1 : 0) & u8(coins[1]);
  /** @type {PrivateView} */
  const privateView = {
    hitView: strikeHits.map((h) => h >> 1),
    flags:
      (challengerFirst ? 1 : 0) |
      (surge ? 2 : 0) |
      critShown.reduce((acc, c, r) => acc | (c ? 4 << r : 0), 0) |
      (strikeCount << 5),
    barsA: pack('challenger'),
    barsB: pack('defender'),
    extraA: u8(effectivenessCode(relA) + 4 * shownA),
    attunedShownB: shownB,
  };

  return {
    valid: { challenger: A.valid, defender: B.valid },
    sides: { challenger: A, defender: B },
    arena,
    relation: EFFECTIVENESS[relA], // challenger's element relation to the defender
    elementBonus,
    arenaBonus,
    speedDiff: sA - sB, // challenger minus defender (effective speed)
    firstStriker: F,
    surge,
    quick,
    critThreshold,
    bases,
    hits, // exact hits per side and round; null where the strike did not happen
    crits, // crit per side and round (strikes that happened)
    strikeHits, // strike order F1, S1, F2, S2, F3, S3; 0 where the strike did not happen
    strikeCount, // strikes that happened (1..6)
    rounds,
    damageTo: { ...dmgTo },
    hpLeft: { challenger: A.hp - dmgTo.challenger, defender: B.hp - dmgTo.defender },
    fainted: { challenger: !alive.challenger, defender: !alive.defender },
    koRound, // 0: nobody fainted
    fightWinner: challengerWonFight ? 'challenger' : 'defender', // before the validity fold
    challengerWins,
    winner: challengerWins ? 'challenger' : 'defender',
    privateView,
    packedView: packView(privateView), // the three view handles' cleartexts, bit for bit as the contract
  };
}
