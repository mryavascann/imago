// Decoders for the private view bytes that BattleLib.sol emits (and that battle().privateView reproduces).
//
// Encoding (contract):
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
 * @param {import('./battle.js').PrivateView} view
 * @param {'challenger' | 'defender'} role
 */
export function viewFor(view, role) {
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
