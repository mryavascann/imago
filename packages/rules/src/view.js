// Decoders for the private view that BattleLib.sol emits (and that battle().privateView / battle().packedView
// reproduce), and for the other packed handles of the game (setup, dice, evolution code).
//
// Encoding of the decoded view bytes (`PrivateView`):
// - hitView[6]: hit >> 1 per strike, strike order (first striker r1, second striker r1, ...); 0 if no strike.
//   Shown as a 2-wide range "2k–2k+1" (rule section 4 example "14–15").
// - flags: bit0 challenger struck first, bit1 surge, bit2..4 crit in round 1..3 (only strikes that happened;
//   only the first striker can crit), bits 5-7 number of strikes that happened (1..6). Strikes go in strike order
//   (first striker r1, second striker r1, first r2, ...) and stop at the first faint, so the count tells exactly
//   which strikes happened: a real hit of 0-1 (bucket 0) and "no strike" are told apart.
// - barsA / barsB: own HP bar, 2 bits per round (bits 0-1 round 1, 2-3 round 2, 4-5 round 3).
//   3 remaining > floor(hp/2); 2 floor(hp/4) < remaining <= floor(hp/2); 1 0 < remaining <= floor(hp/4); 0 fainted.
// - extraA (challenger only): bits 0-1 effectiveness (0 neutral, 1 superior, 2 weak), bit 2 "Attuned!".
// - attunedShownB (defender only): 1 = show "Attuned!".
//
// Packed handles (bit 0 = least significant), one per audience:
// - shared (euint64, both owners): byte k = hitView[k] (k = 0..5), byte 6 = flags.
// - own view of the challenger (euint16, challenger's owner): bits 0-5 barsA, bits 6-8 extraA.
// - own view of the defender (euint8, defender's owner): bits 0-5 barsB, bit 6 attunedShownB.
// Other packed handles:
// - setup (euint64): byte k = [Power, Armor, Speed, Vitality, focus][k].
// - dice (euint32): bits 2k..2k+1 hit die k (k = 0..5), bits 12+4k..15+4k crit die k (k = 0..2), bit 24 coin of
//   the challenger, bit 25 coin of the defender.
// - evolution code (euint8, public from the evolution battle): element + 4 * [element right] + 8 * [Radiant].
// Cleartexts may come as bigint, number or decimal / hex string.

export const BAR_LEVELS = Object.freeze(['fainted', 'belowQuarter', 'halfToQuarter', 'aboveHalf']);
export const EFFECTIVENESS_CODES = Object.freeze(['neutral', 'superior', 'weak']);
/** On-screen text of the challenger's own element effect; neutral shows nothing. */
export const EFFECTIVENESS_TEXT = Object.freeze({ neutral: null, superior: 'Very effective', weak: 'Not very effective' });

/** Bucket of a hit value (hit >> 1). @param {number} hit */
export const bucketOf = (hit) => hit >> 1;

/** Display label of a bucket: "2k–2k+1" (en dash). @param {number} bucket */
export const bucketLabel = (bucket) => `${2 * bucket}–${2 * bucket + 1}`;

/** @param {number} flags */
export function decodeFlags(flags) {
  return {
    challengerFirst: (flags & 1) !== 0,
    surge: (flags & 2) !== 0,
    crits: [(flags & 4) !== 0, (flags & 8) !== 0, (flags & 16) !== 0],
    strikes: flags >> 5,
  };
}

/** Whether strike i (0..5, strike order) happened, from the strike count. @param {number} strikes @param {number} i */
export const strikeHappened = (strikes, i) => i < strikes;

/** Per-round bar levels (0..3) and names. @param {number} bars */
export function decodeBars(bars) {
  const levels = [0, 1, 2].map((r) => (bars >> (2 * r)) & 3);
  return { levels, names: levels.map((l) => BAR_LEVELS[l]) };
}

/** @param {number} extraA */
export function decodeExtraA(extraA) {
  const effectiveness = EFFECTIVENESS_CODES[extraA & 3] ?? 'neutral';
  return { effectiveness, text: EFFECTIVENESS_TEXT[effectiveness], attunedShown: (extraA & 4) !== 0 };
}

/**
 * What one owner sees, decoded from the private view: own and received hit buckets per round (with labels),
 * crit marks, own bars and the owner-only texts. Per round: whether the challenger / defender struck (from the
 * strike count in `flags`); a strike that did not happen (after a faint) has bucket 0.
 * @param {import('./battle.js').PrivateView | PackedView} view decoded view, or the packed handles' cleartexts
 *   (`{ shared, ownChallenger }` for the challenger, `{ shared, ownDefender }` for the defender)
 * @param {'challenger' | 'defender'} role
 */
export function viewFor(view, role) {
  if ('shared' in view) view = unpackView(/** @type {any} */ (view));
  const flags = decodeFlags(view.flags);
  const iAmFirst = (role === 'challenger') === flags.challengerFirst;
  const bars = decodeBars(role === 'challenger' ? view.barsA : view.barsB);
  const rounds = [0, 1, 2].map((r) => {
    const first = view.hitView[2 * r];
    const second = view.hitView[2 * r + 1];
    const mine = iAmFirst ? first : second;
    const received = iAmFirst ? second : first;
    const firstStruck = strikeHappened(flags.strikes, 2 * r);
    const secondStruck = strikeHappened(flags.strikes, 2 * r + 1);
    const challengerStruck = flags.challengerFirst ? firstStruck : secondStruck;
    const defenderStruck = flags.challengerFirst ? secondStruck : firstStruck;
    return {
      round: r + 1,
      challengerStruck,
      defenderStruck,
      iStruck: iAmFirst ? firstStruck : secondStruck,
      wasStruck: iAmFirst ? secondStruck : firstStruck,
      myHit: { bucket: mine, label: bucketLabel(mine), crit: iAmFirst && flags.crits[r] },
      receivedHit: { bucket: received, label: bucketLabel(received), crit: !iAmFirst && flags.crits[r] },
      bar: bars.names[r],
    };
  });
  const base = { role, challengerFirst: flags.challengerFirst, surge: flags.surge, strikes: flags.strikes, rounds, bars: bars.levels };
  if (role === 'defender') return { ...base, attunedShown: view.attunedShownB === 1 };
  const x = decodeExtraA(view.extraA);
  return { ...base, effectiveness: x.effectiveness, effectivenessText: x.text, attunedShown: x.attunedShown };
}

// ---------------------------------------------------------------------------------------------------------------
// Packed handles
// ---------------------------------------------------------------------------------------------------------------

/**
 * @typedef {{ shared: bigint | number | string, ownChallenger?: number | bigint | string, ownDefender?: number | bigint | string }} PackedView
 */

const big = (/** @type {bigint | number | string} */ x) => BigInt(x);
const byteAt = (/** @type {bigint} */ x, /** @type {number} */ k) => Number((x >> BigInt(8 * k)) & 0xffn);

/** Shared view handle -> { hitView, flags }. @param {bigint | number | string} shared */
export function unpackShared(shared) {
  const x = big(shared);
  return { hitView: [0, 1, 2, 3, 4, 5].map((k) => byteAt(x, k)), flags: byteAt(x, 6) };
}

/** { hitView, flags } -> shared view cleartext (bigint). @param {{ hitView: number[], flags: number }} v */
export function packShared({ hitView, flags }) {
  return hitView.reduce((acc, h, k) => acc | (BigInt(h & 0xff) << BigInt(8 * k)), 0n) | (BigInt(flags & 0xff) << 48n);
}

/** Challenger's own view handle -> { barsA, extraA }. @param {number | bigint | string} own */
export function unpackOwnChallenger(own) {
  const x = Number(big(own));
  return { barsA: x & 63, extraA: (x >> 6) & 7 };
}

/** @param {{ barsA: number, extraA: number }} v */
export const packOwnChallenger = ({ barsA, extraA }) => (barsA & 63) | ((extraA & 7) << 6);

/** Defender's own view handle -> { barsB, attunedShownB }. @param {number | bigint | string} own */
export function unpackOwnDefender(own) {
  const x = Number(big(own));
  return { barsB: x & 63, attunedShownB: (x >> 6) & 1 };
}

/** @param {{ barsB: number, attunedShownB: number }} v */
export const packOwnDefender = ({ barsB, attunedShownB }) => (barsB & 63) | ((attunedShownB & 1) << 6);

/**
 * The three view handles' cleartexts of a decoded view (what the contract computes, bit for bit).
 * @param {import('./battle.js').PrivateView} v
 * @returns {{ shared: bigint, ownChallenger: number, ownDefender: number }}
 */
export function packView(v) {
  return { shared: packShared(v), ownChallenger: packOwnChallenger(v), ownDefender: packOwnDefender(v) };
}

/**
 * Decoded view (`PrivateView` shape) from the handles one owner decrypted: `shared` plus `ownChallenger` and/or
 * `ownDefender`; the fields of a side whose own handle is absent are left out.
 * @param {PackedView} p
 */
export function unpackView({ shared, ownChallenger, ownDefender }) {
  return {
    ...unpackShared(shared),
    ...(ownChallenger != null ? unpackOwnChallenger(ownChallenger) : {}),
    ...(ownDefender != null ? unpackOwnDefender(ownDefender) : {}),
  };
}

/** Packed setup -> [Power, Armor, Speed, Vitality, focus]. @param {bigint | number | string} packed */
export function unpackSetup(packed) {
  const x = big(packed);
  return [0, 1, 2, 3, 4].map((k) => byteAt(x, k));
}

/** [Power, Armor, Speed, Vitality, focus] -> packed setup (bigint). @param {number[]} setup */
export const packSetup = (setup) => setup.reduce((acc, v, k) => acc | (BigInt(v & 0xff) << BigInt(8 * k)), 0n);

/** Packed dice -> { hits, crits, coins } (the engine's Dice). @param {bigint | number | string} packed */
export function unpackDice(packed) {
  const x = Number(big(packed));
  return {
    hits: [0, 1, 2, 3, 4, 5].map((k) => (x >>> (2 * k)) & 3),
    crits: [0, 1, 2].map((k) => (x >>> (12 + 4 * k)) & 15),
    coins: [(x >>> 24) & 1, (x >>> 25) & 1],
  };
}

/** Packed dice -> the 11 dice in event order (hit x6, crit x3, coin x2). @param {bigint | number | string} packed */
export function diceList(packed) {
  const d = unpackDice(packed);
  return [...d.hits, ...d.crits, ...d.coins];
}

/** { hits, crits, coins } -> packed dice (number < 2^26). @param {{ hits: number[], crits: number[], coins: number[] }} d */
export function packDice({ hits, crits, coins }) {
  let x = 0;
  hits.forEach((h, k) => { x += (h & 3) * 2 ** (2 * k); });
  crits.forEach((c, k) => { x += (c & 15) * 2 ** (12 + 4 * k); });
  x += (coins[0] & 1) * 2 ** 24 + (coins[1] & 1) * 2 ** 25;
  return x;
}

/** Evolution classes by code: element + 4 * [element right] + 8 * [Radiant]. */
export const EVOLUTION_CODE_CLASSES = Object.freeze(['scarred', 'plain', null, 'radiant']);

/**
 * Public evolution code (settlement word 3, `Evolved` / `EndOfLifeGuesses` handle) -> element and class bits.
 * @param {number | bigint | string} code
 */
export function decodeEvolutionCode(code) {
  const x = Number(big(code));
  const element = x & 3;
  const elementRight = (x & 4) !== 0;
  const radiant = (x & 8) !== 0;
  return { element, elementRight, radiant, class: radiant ? 'radiant' : elementRight ? 'plain' : 'scarred' };
}

/** Evolution code for a true nature and two public guesses (what the contract computes). */
export function evolutionCode(/** @type {{ element: number, affinity: number }} */ nature, /** @type {number} */ guessElement, /** @type {number} */ guessAffinity) {
  const right = nature.element === guessElement;
  const radiant = right && nature.affinity === guessAffinity;
  return nature.element + (right ? 4 : 0) + (radiant ? 8 : 0);
}
