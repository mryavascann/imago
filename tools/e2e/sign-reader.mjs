// A simple "sign reader": the owner's best guess of the hidden nature (element, affinity) from what the owner can
// see of its own unevolved battles: own setup and focus, the public arena, and the own private view (hit buckets,
// strike order, surge and crit marks, element effect, "Attuned!").
//
// Model (likelihood per hypothesis element e, affinity a; uniform prior over the 16 natures):
// - "Attuned!" is shown with probability 1/2 when focus == affinity (display coin), never otherwise.
// - Every own strike that happened: hit = ((7 + effective Power) * T[opponent armor]) >> 4 + element bonus (from
//   the visible effect) + arena bonus (when arena == e) + speed bonuses (faster side only: surge in round 1 from
//   the flag, quick +1 unknown when surge, impossible without surge) + die 0..3, then x1.5 on a shown crit. The
//   opponent's effective Armor follows the Armor column of the 489 valid setups, +3 with probability 1/16
//   (opponent attuned on Armor). P(observed bucket) is the exact sum over armor, die and quick; floored at 1e-3.
import { coreDmg } from "../../packages/rules/reference/huy-cekirdek.mjs";
import { MAX_EFFECTIVE_ARMOR, RULE, VALID_SETUPS, viewFor } from "../../packages/rules/src/index.js";

const REL_INDEX = { superior: 0, neutral: 1, weak: 2 };

const armorDist = (() => {
  const d = new Map();
  const add = (a, p) => d.set(Math.min(a, MAX_EFFECTIVE_ARMOR), (d.get(Math.min(a, MAX_EFFECTIVE_ARMOR)) ?? 0) + p);
  const n = VALID_SETUPS.length;
  for (const s of VALID_SETUPS) {
    add(s[1], (1 / n) * (15 / 16));
    add(s[1] + RULE.fB[1], (1 / n) * (1 / 16));
  }
  return [...d.entries()];
})();

function bucketLikelihood({ power, elementBonus, arenaBonus, faster, surge, round, crit, bucket }) {
  const quickOptions = faster && surge ? [[true, 0.5], [false, 0.5]] : [[false, 1]];
  let p = 0;
  for (const [aOpp, pa] of armorDist) {
    const flat = coreDmg(RULE, power, aOpp) + elementBonus + arenaBonus;
    for (const [quick, pq] of quickOptions) {
      let b = flat;
      if (faster && surge && round === 0) b += RULE.atilimX;
      if (faster && quick) b += RULE.roundX;
      if (b < 0) b = 0;
      for (let die = 0; die < 4; die++) {
        let h = b + die;
        if (crit) h = h + (h >> 1);
        if (h >> 1 === bucket) p += pa * pq * 0.25;
      }
    }
  }
  return Math.max(p, 1e-3);
}

/**
 * @param {{ setup: number[], focus: number, arena: number, view: { hitView: number[], flags: number, barsA: number, extraA: number } }[]} observations
 *   unevolved battles of one creature, as its owner saw them (challenger side)
 */
export function readSigns(observations) {
  const post = [];
  for (let e = 0; e < 4; e++) {
    for (let a = 0; a < 4; a++) {
      let logL = 0;
      for (const o of observations) {
        const v = viewFor({ ...o.view, barsB: 0, attunedShownB: 0 }, "challenger");
        const attuned = o.focus === a;
        logL += Math.log(v.attunedShown ? (attuned ? 0.5 : 1e-9) : attuned ? 0.5 : 1);
        const power = o.setup[0] + (attuned && a === 0 ? RULE.fB[0] : 0);
        const elementBonus = RULE.elem[REL_INDEX[v.effectiveness]];
        const arenaBonus = o.arena === e ? RULE.arena : 0;
        const faster = v.challengerFirst;
        v.rounds.forEach((r, i) => {
          if (!r.iStruck) return;
          logL += Math.log(bucketLikelihood({ power, elementBonus, arenaBonus, faster, surge: v.surge, round: i, crit: r.myHit.crit, bucket: r.myHit.bucket }));
        });
      }
      post.push({ element: e, affinity: a, logL });
    }
  }
  const max = Math.max(...post.map((p) => p.logL));
  const z = post.reduce((s, p) => s + Math.exp(p.logL - max), 0);
  for (const p of post) p.p = Number((Math.exp(p.logL - max) / z).toFixed(4));
  post.sort((x, y) => y.p - x.p);
  const marg = (key) => [0, 1, 2, 3].map((k) => Number(post.filter((p) => p[key] === k).reduce((s, p) => s + p.p, 0).toFixed(4)));
  return { best: { element: post[0].element, affinity: post[0].affinity, p: post[0].p }, elementP: marg("element"), affinityP: marg("affinity"), top3: post.slice(0, 3).map(({ element, affinity, p }) => ({ element, affinity, p })) };
}
