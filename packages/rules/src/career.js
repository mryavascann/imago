// Career rules (rule sections 5, 6, 11, 12) as pure functions over plain state objects.
//
// Units: every career score (wins, card value, career score) is kept DOUBLED (x2) so it stays an integer
// (Radiant card 3 + 0.5 * remaining can be fractional). A win is worth 2 in these units.
//
// Battle numbers are 1-based and count only the creature's own challenges (defences never count).
import { cardValueX2, remainingBattles } from './evolution.js';

/** Own battles in a life (rule section 6). */
export const LIFESPAN = 6;

/**
 * Mode table (rule section 11).
 * - hearts: starting hearts ("3 + 1" in the first game = 4).
 * - protectedBattles: losses in battles 1..protectedBattles cost no heart.
 * - gateWins: wins that open the evolution gate.
 * - gateOpensAfterBattle: the gate also opens once this many battles were played (first game: after battle 3).
 * - evolutionDeadline: evolution may be attached only to battles BEFORE this battle number (null: no deadline).
 * - autoEvolve: an unevolved creature evolves automatically at the end of its life (remaining battles 0).
 */
export const MODES = Object.freeze({
  firstGame: Object.freeze({ hearts: 4, protectedBattles: 2, gateWins: 2, gateOpensAfterBattle: 3, evolutionDeadline: null, autoEvolve: true }),
  free: Object.freeze({ hearts: 3, protectedBattles: 2, gateWins: 2, gateOpensAfterBattle: null, evolutionDeadline: 6, autoEvolve: false }),
  ranked: Object.freeze({ hearts: 4, protectedBattles: 0, gateWins: 2, gateOpensAfterBattle: null, evolutionDeadline: 5, autoEvolve: false }),
});

/**
 * @typedef {'firstGame' | 'free' | 'ranked'} Mode
 * @typedef {{
 *   mode: Mode,
 *   battlesPlayed: number,
 *   wins: number,
 *   hearts: number,
 *   evolution: null | { class: import('./battle.js').EvolutionClass, battle: number | null, remaining: number },
 *   status: 'active' | 'awaitingAutoEvolution' | 'fled' | 'retired' | 'popped'
 * }} Career
 */

/** @param {Mode} mode @returns {Career} */
export function newCareer(mode) {
  const m = MODES[mode];
  if (!m) throw new Error(`unknown mode ${mode}`);
  return { mode, battlesPlayed: 0, wins: 0, hearts: m.hearts, evolution: null, status: 'active' };
}

/** Whether a loss in the given battle (1-based) costs a heart. @param {Mode} mode @param {number} battle */
export function isProtected(mode, battle) {
  return battle <= MODES[mode].protectedBattles;
}

/**
 * Evolution gate for the NEXT battle (evolution is attached to a battle's sealed setup).
 * @param {Career} c
 * @returns {{ open: boolean, reason: 'open' | 'careerOver' | 'alreadyEvolved' | 'deadlinePassed' | 'needsWins', winsNeeded: number, nextBattle: number, deadline: number | null }}
 */
export function gateStatus(c) {
  const m = MODES[c.mode];
  const nextBattle = c.battlesPlayed + 1;
  const winsNeeded = Math.max(0, m.gateWins - c.wins);
  const out = (open, reason) => ({ open, reason, winsNeeded, nextBattle, deadline: m.evolutionDeadline });
  if (c.status !== 'active' || nextBattle > LIFESPAN) return out(false, 'careerOver');
  if (c.evolution) return out(false, 'alreadyEvolved');
  if (m.evolutionDeadline != null && nextBattle >= m.evolutionDeadline) return out(false, 'deadlinePassed');
  const byWins = c.wins >= m.gateWins;
  const byBattles = m.gateOpensAfterBattle != null && c.battlesPlayed >= m.gateOpensAfterBattle;
  return byWins || byBattles ? out(true, 'open') : out(false, 'needsWins');
}

/** Last battle number evolution can be attached to in a mode. @param {Mode} mode */
export function lastEvolutionBattle(mode) {
  const d = MODES[mode].evolutionDeadline;
  return d == null ? LIFESPAN : d - 1;
}

/**
 * Applies one own battle. If `evolution` is given, it was attached to this battle's setup (the battle is fought
 * evolved); the gate must be open. Order: evolution, result, heart, flee check, end of life.
 * `valid: false` (the sealed setup was invalid, publicly decrypted at settlement) pops the creature: a terminal
 * state, career over at once, card and career score 0.
 * @param {Career} c
 * @param {{ won: boolean, evolution?: import('./battle.js').EvolutionClass, valid?: boolean }} battle
 * @returns {Career}
 */
export function applyBattle(c, { won, evolution, valid = true }) {
  if (c.status !== 'active') throw new Error(`career is ${c.status}`);
  const n = c.battlesPlayed + 1;
  if (!valid) return { ...c, battlesPlayed: n, status: 'popped' };
  let evo = c.evolution;
  if (evolution) {
    const g = gateStatus(c);
    if (!g.open) throw new Error(`evolution gate closed: ${g.reason}`);
    evo = { class: evolution, battle: n, remaining: remainingBattles(n, LIFESPAN) };
  }
  const wins = c.wins + (won ? 1 : 0);
  const hearts = !won && !isProtected(c.mode, n) ? Math.max(0, c.hearts - 1) : c.hearts;
  /** @type {Career['status']} */
  let status = 'active';
  if (hearts === 0 && !evo) status = 'fled'; // an unevolved creature with no hearts left flees; evolved ones never do
  else if (n >= LIFESPAN) status = !evo && MODES[c.mode].autoEvolve ? 'awaitingAutoEvolution' : 'retired';
  return { ...c, battlesPlayed: n, wins, hearts, evolution: evo, status };
}

/**
 * Automatic evolution at the end of life (first game only), with the player's last guesses' class. Remaining 0.
 * @param {Career} c @param {import('./battle.js').EvolutionClass} evolutionClass @returns {Career}
 */
export function autoEvolve(c, evolutionClass) {
  if (c.status !== 'awaitingAutoEvolution') throw new Error('automatic evolution only at the end of a first-game life');
  return { ...c, evolution: { class: evolutionClass, battle: null, remaining: 0 }, status: 'retired' };
}

/** Card value in x2 units: 0 for fled, popped or unevolved. @param {Career} c */
export function careerCardX2(c) {
  if (c.status === 'fled' || c.status === 'popped' || !c.evolution) return 0;
  return cardValueX2(c.evolution.class, c.evolution.remaining);
}

/** Career score = wins + card, in x2 units; 0 for a popped creature. @param {Career} c */
export function careerScoreX2(c) {
  if (c.status === 'popped') return 0;
  return 2 * c.wins + careerCardX2(c);
}

// ---------------------------------------------------------------------------------------------------------------
// Ranked score (rule section 12). Only the challenger's score changes.
// ---------------------------------------------------------------------------------------------------------------

/** Same evolution state; diff = opponent score - own score. Rows: [minDiff, maxDiff, win, loss]. */
export const RANKED_TABLE = Object.freeze([
  Object.freeze([200, Infinity, 40, -10]),
  Object.freeze([100, 199, 35, -20]),
  Object.freeze([-99, 99, 30, -30]),
  Object.freeze([-199, -100, 20, -35]),
  Object.freeze([-Infinity, -200, 10, -40]),
]);

/** Different evolution states (replaces the table). */
export const RANKED_CROSS = Object.freeze({
  evolvedVsUnevolved: Object.freeze({ win: 5, loss: -40 }),
  unevolvedVsEvolved: Object.freeze({ win: 40, loss: -5 }),
});

/**
 * Score change of the challenger after a ranked battle.
 * @param {{ myScore: number, opponentScore: number, myEvolved: boolean, opponentEvolved: boolean, won: boolean }} x
 */
export function rankedDelta({ myScore, opponentScore, myEvolved, opponentEvolved, won }) {
  if (myEvolved !== opponentEvolved) {
    const row = myEvolved ? RANKED_CROSS.evolvedVsUnevolved : RANKED_CROSS.unevolvedVsEvolved;
    return won ? row.win : row.loss;
  }
  const diff = opponentScore - myScore;
  const row = RANKED_TABLE.find(([lo, hi]) => diff >= lo && diff <= hi);
  if (!row) throw new Error(`score difference ${diff} must be an integer`);
  return won ? row[2] : row[3];
}

// ---------------------------------------------------------------------------------------------------------------
// Matchmaking (rule section 12)
// ---------------------------------------------------------------------------------------------------------------

/** Candidates considered: the closest by score. */
export const MATCH_SHORTLIST = 10;
/** Minimum same-state candidates; below this the other state is used. */
export const MATCH_MIN_SAME_STATE = 5;

/**
 * Picks an opponent: same evolution state first (unevolved <-> unevolved, evolved <-> evolved); if fewer than 5
 * such candidates, the other state. Among the chosen state's candidates, the 10 closest by score (ties keep list
 * order), then index = random mod shortlist length (random = public randomness, e.g. block.prevrandao).
 * @template {{ score: number, evolved: boolean }} C
 * @param {{ me: { score: number, evolved: boolean }, candidates: C[], random: bigint | number }} x
 * @returns {{ pool: 'same' | 'other' | 'none', shortlist: C[], chosen: C | null, index: number }}
 */
export function pickOpponent({ me, candidates, random }) {
  const same = candidates.filter((c) => c.evolved === me.evolved);
  const other = candidates.filter((c) => c.evolved !== me.evolved);
  let pool = 'same';
  let list = same;
  if (same.length < MATCH_MIN_SAME_STATE) {
    pool = 'other';
    list = other;
    if (list.length === 0) { pool = 'same'; list = same; } // nothing in the other state: keep what exists
  }
  if (list.length === 0) return { pool: 'none', shortlist: [], chosen: null, index: -1 };
  const shortlist = list
    .map((c, i) => ({ c, i, d: Math.abs(c.score - me.score) }))
    .sort((x, y) => x.d - y.d || x.i - y.i)
    .slice(0, MATCH_SHORTLIST)
    .map((x) => x.c);
  const index = Number(BigInt(random) % BigInt(shortlist.length));
  return { pool: /** @type {'same'|'other'} */ (pool), shortlist, chosen: shortlist[index], index };
}

/**
 * Opponent and arena selection exactly as the game contract (ImagoGame) runs it outside ranked mode, where the
 * score shortlist does not apply. The contract keeps two pool arrays (unevolved, evolved) in storage order; a
 * candidate is eligible when its owner is not the challenger's owner (this also excludes the challenger itself).
 * State choice as in `pickOpponent`: the same evolution state when it has at least 5 eligible candidates;
 * otherwise the other state if it has any; otherwise the same state. Inside the chosen pool array: start at
 * `random mod length` and walk forward (wrapping) to the first eligible candidate. Arena = bits 128.. of
 * `random`, mod 4.
 * @template {{ owner: string }} C
 * @param {{ me: { owner: string, evolved: boolean }, pools: { unevolved: C[], evolved: C[] }, random: bigint | number }} x
 * @returns {{ pool: 'same' | 'other' | 'none', chosen: C | null, index: number, arena: number }}
 */
export function pickPoolOpponent({ me, pools, random }) {
  const r = BigInt(random);
  const arena = Number((r >> 128n) % 4n);
  const own = (/** @type {C} */ c) => c.owner.toLowerCase() === me.owner.toLowerCase();
  const same = me.evolved ? pools.evolved : pools.unevolved;
  const other = me.evolved ? pools.unevolved : pools.evolved;
  const eligibleSame = same.filter((c) => !own(c)).length;
  const eligibleOther = other.filter((c) => !own(c)).length;
  const useSame = eligibleSame >= MATCH_MIN_SAME_STATE || eligibleOther === 0;
  const list = useSame ? same : other;
  if ((useSame ? eligibleSame : eligibleOther) === 0) return { pool: 'none', chosen: null, index: -1, arena: 0 };
  let index = Number(r % BigInt(list.length));
  while (own(list[index])) index = (index + 1) % list.length;
  return { pool: useSame ? 'same' : 'other', chosen: list[index], index, arena };
}
