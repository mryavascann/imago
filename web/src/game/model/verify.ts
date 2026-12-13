// Verification after retirement: every battle of a career recomputed in the browser with battle(...) from
// @imago/rules, from the values the chain made public (both natures, both setups and focuses, the dice), then
// compared with what the chain recorded. Pending = something is still sealed (the dice are not revealed, or a value
// is not published). Waiting = something is still sealed because the rival still plays: a battle's dice open only
// once both creatures have retired, so it cannot be checked yet. Neither is a failure; only mismatch is.
import { battle, evolve, type BattleResult, type Dice, type EvolutionClass, type PrivateView, type Side } from "@imago/rules";

export type VerifyStatus = "verified" | "mismatch" | "pending" | "waiting";

export type BattleEvidence = {
  battleId: number;
  battleNo: number;
  arena: number;
  /** Null while not public. */
  challenger: Side | null;
  defender: Side | null;
  dice: Dice | null;
  /** What the chain recorded. `settled` false: the result is not on-chain yet. */
  chain: { settled: boolean; challengerWins: boolean };
  /** Why something is missing, in plain words (shown when pending). */
  missing?: string;
  /** The rival that has not retired yet, if any: while values are sealed the battle waits for it (not pending). */
  waitingFor?: number;
  /** The owner's decrypted private view, if this browser has it: compared too. */
  ownView?: { role: "challenger" | "defender"; view: PrivateView } | null;
};

export type BattleVerdict = {
  battleId: number;
  battleNo: number;
  status: VerifyStatus;
  reason: string;
  result?: BattleResult;
  checks?: { winner: boolean; ownView: boolean | null };
};

/** Recomputes one battle and compares it with the chain. */
export function verifyBattle(e: BattleEvidence): BattleVerdict {
  const base = { battleId: e.battleId, battleNo: e.battleNo };
  if (!e.chain.settled) return { ...base, status: "pending", reason: "The result is not settled on-chain yet." };
  if (!e.challenger || !e.defender || !e.dice) {
    if (e.waitingFor !== undefined)
      return { ...base, status: "waiting", reason: `Opens when rival #${e.waitingFor} retires: a battle's dice open once both creatures have retired.` };
    return { ...base, status: "pending", reason: e.missing ?? "Some values are still sealed." };
  }
  const result = battle({ challenger: e.challenger, defender: e.defender, arena: e.arena, dice: e.dice });
  const winner = result.challengerWins === e.chain.challengerWins;
  let ownView: boolean | null = null;
  if (e.ownView) {
    const mine = e.ownView.view;
    const re = result.privateView;
    const shared = mine.flags === re.flags && mine.hitView.every((h, i) => h === re.hitView[i]);
    ownView = e.ownView.role === "challenger" ? shared && mine.barsA === re.barsA && mine.extraA === re.extraA : shared && mine.barsB === re.barsB && mine.attunedShownB === re.attunedShownB;
  }
  const ok = winner && ownView !== false;
  const reason = ok
    ? `Recomputed: ${result.challengerWins ? "challenger" : "defender"} wins, as recorded on-chain${ownView ? "; your private view matches too" : ""}.`
    : !winner
      ? `Recomputed winner (${result.winner}) differs from the chain (${e.chain.challengerWins ? "challenger" : "defender"}).`
      : "The recomputed private view differs from the one your browser decrypted.";
  return { ...base, status: ok ? "verified" : "mismatch", reason, result, checks: { winner, ownView } };
}

/** "k/n verified" headline. */
export function summarize(verdicts: readonly BattleVerdict[]) {
  const count = (s: VerifyStatus) => verdicts.filter((v) => v.status === s).length;
  return { verified: count("verified"), pending: count("pending"), waiting: count("waiting"), mismatch: count("mismatch"), total: verdicts.length };
}

/**
 * The card's line once the proof is published. The Hall lists careers of six battles, all verified: only those are
 * said to stand in it; six battles with some pending enter it once every battle can be verified.
 */
export function publishedNote(s: { verified: number; pending: number; mismatch: number; total: number }, lifespan: number): string {
  if (s.total === lifespan && s.verified === s.total) return "Published on-chain: it stands in the Hall of verified careers.";
  if (s.total === lifespan && s.mismatch === 0) return "Published on-chain. It enters the Hall of verified careers once every battle can be verified.";
  return "Published on-chain: anyone can verify this career from chain data.";
}

/** Why some battles are pending, in one plain line (null when none is). */
export function pendingNote(rows: readonly { status: VerifyStatus; rivalPlaying: boolean }[]): string | null {
  const pending = rows.filter((r) => r.status === "pending");
  if (!pending.length) return null;
  if (pending.some((r) => r.rivalPlaying))
    return "A rival's sealed setup opens when that rival's career ends. Nothing is wrong, and nothing is needed from you.";
  return "Both creatures are retired: the dice can be revealed now (one transaction, anyone may send it, from the evidence).";
}

/** Checks the settled evolution class against the revealed nature and the public guesses. */
export function verifyEvolution(x: { element: number; affinity: number; guessElement: number; guessAffinity: number; chainClass: EvolutionClass }): { ok: boolean; expected: EvolutionClass } {
  const expected = evolve(x).class;
  return { ok: expected === x.chainClass, expected };
}

/** Dice from the 11 revealed values: hit x6, crit x3, coin x2. */
export function diceFrom(values: readonly number[]): Dice {
  if (values.length !== 11) throw new Error("A battle has 11 dice.");
  return { hits: values.slice(0, 6), crits: values.slice(6, 9), coins: values.slice(9, 11) };
}

/** A side from the five revealed setup values [Power, Armor, Speed, Vitality, focus] and the revealed nature. */
export function sideFrom(setup: readonly number[], nature: { element: number; affinity: number }, evolution: EvolutionClass): Side {
  if (setup.length !== 5) throw new Error("A setup has five values.");
  return { setup: setup.slice(0, 4), focus: setup[4]!, element: nature.element, affinity: nature.affinity, evolution };
}
