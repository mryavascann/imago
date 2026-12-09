// Engine-generated battles for the dev playgrounds (/dev/arena, /dev/tutorial). Nothing here touches the chain:
// a seeded generator draws battle inputs (natures, setups, focus, arena, dice) and runs the real rule engine until
// one matches the requested scenario. The result goes through the SAME path as a real battle on the Arena: the
// engine's private view -> viewFor -> buildScript -> playback.
import {
  battle,
  evolve,
  expectedRange,
  isValidSetup,
  TUTORIAL_SEEDS,
  tutorialSeedSide,
  VALID_SETUPS,
  viewFor,
  type BattleResult,
  type Dice,
  type EvolutionClass,
  type ExpectedRange,
  type OwnerView,
  type Side,
} from "@imago/rules";
import { buildScript, type Step } from "./script";

export type Relation = "superior" | "neutral" | "weak";
export type End = "any" | "koRival1" | "koRival2" | "koRival3" | "koMe1" | "koMe2" | "koMe3" | "winPoints" | "lossPoints" | "tie";
export type Tri = "any" | "yes" | "no";

export type Scenario = {
  seed: number;
  relation: Relation | "any";
  /** Who is faster: me, the rival, or equal speed (the defender strikes first). */
  speed: "any" | "me" | "rival" | "even";
  surge: Tri;
  crit: Tri;
  end: End;
  attuned: Tri;
  arenaMine: Tri;
  /** The challenger (me) evolves in this battle with this class. */
  evolution: EvolutionClass;
  popped: "none" | "me" | "rival";
  rival: "pool" | "tutorial1" | "tutorial2";
  /** Use this setup and focus for me instead of drawing them (the tutorial playground's sliders). */
  mySetup?: number[];
  myFocus?: number;
};

export const ANY_SCENARIO: Scenario = {
  seed: 1,
  relation: "any",
  speed: "any",
  surge: "any",
  crit: "any",
  end: "any",
  attuned: "any",
  arenaMine: "any",
  evolution: "none",
  popped: "none",
  rival: "pool",
};

export type SimBattle = {
  input: { challenger: Side; defender: Side; arena: number; dice: Dice };
  result: BattleResult;
  view: OwnerView;
  steps: Step[];
  expected: ExpectedRange;
  /** The guesses when this battle carried the evolution. */
  evolution: { cls: Exclude<EvolutionClass, "none">; element: number; path: "attack" | "endurance"; guessElement: number; guessAffinity: number } | null;
  hpLeft: { me: number; rival: number };
  tries: number;
  /** Set when the scenario needed a dev-only change to be reachable. */
  note: string | null;
};

/** HP cut of the first tutorial seed, reused to make round-1 knockouts reachable in the playground. */
const ROUND1_HP_CUT = TUTORIAL_SEEDS[0]!.weakening.hp;

/** mulberry32: small, fast, seeded. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

const ALL = VALID_SETUPS.map((s) => [...s]);
const STRIKER = ALL.filter((s) => s[0]! >= 6 && s[2]! >= 4);
const GLASS = ALL.filter((s) => s[1]! <= 1 && s[3]! <= 1);
const TANK = ALL.filter((s) => s[1]! >= 5 || s[3]! >= 6);
const FAST = ALL.filter((s) => s[2]! >= 7);

/** Element relation of `a` against `b`, as the rule's ring: Fire > Grass > Earth > Water > Fire. */
export function relationOf(a: number, b: number): Relation {
  if ((a + 1) % 4 === b) return "superior";
  if ((b + 1) % 4 === a) return "weak";
  return "neutral";
}

function pickSetup(r: (n: number) => number): number[] {
  const k = r(10);
  const list = k < 5 ? ALL : k === 5 ? STRIKER : k === 6 ? GLASS : k === 7 ? TANK : FAST;
  return [...list[r(list.length)]!];
}

function invalidSetup(r: (n: number) => number): number[] {
  // one point too many on a valid setup, or a stat above the maximum
  const s = pickSetup(r);
  const i = r(4);
  s[i] = s[i]! + 1;
  return s;
}

function matches(s: Scenario, x: { input: SimBattle["input"]; result: BattleResult; view: OwnerView; steps: Step[] }): boolean {
  const { input, result: r, view } = x;
  if (s.relation !== "any" && relationOf(input.challenger.element, input.defender.element) !== s.relation) return false;
  if (s.speed === "me" && !(r.speedDiff > 0)) return false;
  if (s.speed === "rival" && !(r.speedDiff < 0)) return false;
  if (s.speed === "even" && r.speedDiff !== 0) return false;
  if (s.surge !== "any" && r.surge !== (s.surge === "yes")) return false;
  const anyCrit = x.steps.some((st) => st.kind === "strike" && st.crit);
  if (s.crit !== "any" && anyCrit !== (s.crit === "yes")) return false;
  const attunedShown = x.steps.some((st) => st.kind === "attuned");
  if (s.attuned !== "any" && attunedShown !== (s.attuned === "yes")) return false;
  if (s.arenaMine !== "any" && (input.arena === input.challenger.element) !== (s.arenaMine === "yes")) return false;
  const tie = r.koRound === 0 && r.hpLeft.challenger === r.hpLeft.defender;
  switch (s.end) {
    case "koRival1":
    case "koRival2":
    case "koRival3":
      if (!(r.fainted.defender && r.koRound === Number(s.end.slice(-1)))) return false;
      break;
    case "koMe1":
    case "koMe2":
    case "koMe3":
      if (!(r.fainted.challenger && r.koRound === Number(s.end.slice(-1)))) return false;
      break;
    case "winPoints":
      if (!(r.koRound === 0 && !tie && r.challengerWins)) return false;
      break;
    case "lossPoints":
      if (!(r.koRound === 0 && !tie && !r.challengerWins)) return false;
      break;
    case "tie":
      if (!tie) return false;
      break;
  }
  return view.strikes > 0;
}

/**
 * The same battle with another setup / focus for me: arena, rival, natures, evolution and dice stay exactly as in
 * `base` (in the real game they are fixed before the setup is sealed); only the outcome changes. An invalid setup
 * returns null.
 */
export function replayWithSetup(base: SimBattle, mySetup: number[], myFocus: number): SimBattle | null {
  if (!isValidSetup(mySetup, myFocus)) return null;
  const challenger: Side = { ...base.input.challenger, setup: [...mySetup], focus: myFocus };
  const input = { ...base.input, challenger };
  const result = battle(input);
  const view = viewFor(result.privateView, "challenger");
  const expected = expectedRange({ setup: challenger.setup, evolution: challenger.evolution, effectiveness: view.effectiveness });
  const steps = buildScript(view, { suppressAttuned: challenger.evolution === "radiant", expected });
  return { ...base, input, result, view, steps, expected, hpLeft: { me: result.hpLeft.challenger, rival: result.hpLeft.defender } };
}

/**
 * The first battle (from `seed`) that matches the scenario, or null after `maxTries` draws. Same scenario and
 * seed, same battle.
 */
export function simulate(s: Scenario, maxTries = 40_000): SimBattle | null {
  const r = rng(s.seed);
  for (let tries = 1; tries <= maxTries; tries++) {
    const me = { element: r(4), affinity: r(4) };
    let defenderElement = r(4);
    if (s.relation !== "any") {
      // pick the rival's element to give the requested relation (both other relations are reachable from any element)
      const options = [0, 1, 2, 3].filter((e) => relationOf(me.element, e) === s.relation);
      defenderElement = options[r(options.length)]!;
    }
    const rivalNature = { element: defenderElement, affinity: r(4), focus: r(4) };

    let evolution: SimBattle["evolution"] = null;
    if (s.evolution !== "none") {
      const guessElement = s.evolution === "scarred" ? (me.element + 1 + r(3)) % 4 : me.element;
      const guessAffinity = s.evolution === "radiant" ? me.affinity : (me.affinity + 1 + r(3)) % 4;
      const e = evolve({ element: me.element, affinity: me.affinity, guessElement, guessAffinity });
      evolution = { cls: e.class, element: e.form.element, path: e.form.path, guessElement, guessAffinity };
    }

    const challenger: Side = {
      setup: s.popped === "me" ? invalidSetup(r) : s.mySetup ? [...s.mySetup] : pickSetup(r),
      focus: s.myFocus ?? r(4),
      element: me.element,
      affinity: me.affinity,
      evolution: evolution?.cls ?? "none",
    };
    const defender: Side =
      s.rival === "pool"
        ? { setup: s.popped === "rival" ? invalidSetup(r) : pickSetup(r), focus: rivalNature.focus, element: rivalNature.element, affinity: rivalNature.affinity }
        : tutorialSeedSide(s.rival === "tutorial1" ? 1 : 2, rivalNature);
    const dice: Dice = {
      hits: Array.from({ length: 6 }, () => r(4)),
      crits: Array.from({ length: 3 }, () => r(16)),
      coins: [r(2), r(2)],
    };
    // A round-1 knockout practically never happens between honest full-HP creatures: the fainting side gets the
    // first tutorial seed's HP cut, and the page says so.
    if (s.end === "koRival1" && s.rival === "pool") defender.seedWeakening = { hit: 0, hp: ROUND1_HP_CUT };
    if (s.end === "koMe1") challenger.seedWeakening = { hit: 0, hp: ROUND1_HP_CUT };
    const input = { challenger, defender, arena: r(4), dice };
    const result = battle(input);
    const view = viewFor(result.privateView, "challenger");
    const valid = isValidSetup(challenger.setup, challenger.focus);
    // the "expected" range is only defined for a valid setup; a popped setup shows none
    const expected = expectedRange({ setup: valid ? challenger.setup : [0, 0, 0, 0], evolution: challenger.evolution, effectiveness: view.effectiveness });
    const steps = buildScript(view, { suppressAttuned: challenger.evolution === "radiant", expected: valid ? expected : null });
    const candidate = { input, result, view, steps };
    if (!matches(s, candidate)) continue;
    return {
      ...candidate,
      expected,
      evolution,
      hpLeft: { me: result.hpLeft.challenger, rival: result.hpLeft.defender },
      tries,
      note:
        s.end === "koMe1"
          ? `Dev only: your creature's HP was cut by ${-ROUND1_HP_CUT} so it can faint in round 1.`
          : s.end === "koRival1" && s.rival === "pool"
            ? `Dev only: the rival's HP was cut by ${-ROUND1_HP_CUT} (like the first tutorial rival) so it can faint in round 1.`
            : null,
    };
  }
  return null;
}
