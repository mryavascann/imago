import { battle, VALID_SETUPS } from "@imago/rules";
import { describe, expect, it } from "vitest";
import { diceFrom, sideFrom, summarize, verifyBattle, verifyEvolution, type BattleEvidence } from "./verify";

function evidence(): { e: BattleEvidence; wins: boolean } {
  const challenger = sideFrom([...VALID_SETUPS[10]!, 2], { element: 0, affinity: 2 }, "none");
  const defender = sideFrom([...VALID_SETUPS[300]!, 1], { element: 1, affinity: 1 }, "plain");
  const dice = diceFrom([3, 1, 2, 0, 1, 2, 4, 15, 9, 1, 0]);
  const r = battle({ challenger, defender, arena: 0, dice });
  const pv = r.privateView;
  return {
    wins: r.challengerWins,
    e: {
      battleId: 5,
      battleNo: 2,
      arena: 0,
      challenger,
      defender,
      dice,
      chain: { settled: true, challengerWins: r.challengerWins },
      ownView: { role: "challenger", view: { ...pv, barsB: 0, attunedShownB: 0 } },
    },
  };
}

describe("verification", () => {
  it("verifies a battle whose recomputation matches the chain and the owner's private view", () => {
    const { e } = evidence();
    const v = verifyBattle(e);
    expect(v.status).toBe("verified");
    expect(v.checks).toEqual({ winner: true, ownView: true });
  });

  it("flags a different winner and a different private view", () => {
    const { e, wins } = evidence();
    expect(verifyBattle({ ...e, chain: { settled: true, challengerWins: !wins } }).status).toBe("mismatch");
    const tampered = { ...e.ownView!.view, flags: e.ownView!.view.flags ^ 1 };
    expect(verifyBattle({ ...e, ownView: { role: "challenger", view: tampered } }).status).toBe("mismatch");
    expect(verifyBattle({ ...e, ownView: null }).checks).toEqual({ winner: true, ownView: null });
  });

  it("is pending while values are sealed or the result is unsettled", () => {
    const { e } = evidence();
    expect(verifyBattle({ ...e, dice: null, missing: "Dice not revealed." })).toMatchObject({ status: "pending", reason: "Dice not revealed." });
    expect(verifyBattle({ ...e, defender: null }).status).toBe("pending");
    expect(verifyBattle({ ...e, chain: { settled: false, challengerWins: false } }).status).toBe("pending");
  });

  it("summarizes k/n and checks the evolution class", () => {
    const { e } = evidence();
    const s = summarize([verifyBattle(e), verifyBattle({ ...e, dice: null }), verifyBattle(e)]);
    expect(s).toEqual({ verified: 2, pending: 1, mismatch: 0, total: 3 });
    expect(verifyEvolution({ element: 2, affinity: 1, guessElement: 2, guessAffinity: 1, chainClass: "radiant" }).ok).toBe(true);
    expect(verifyEvolution({ element: 2, affinity: 1, guessElement: 2, guessAffinity: 3, chainClass: "radiant" })).toEqual({ ok: false, expected: "plain" });
    expect(verifyEvolution({ element: 2, affinity: 1, guessElement: 0, guessAffinity: 1, chainClass: "scarred" }).ok).toBe(true);
    expect(() => diceFrom([1, 2])).toThrow();
    expect(() => sideFrom([1, 2, 3], { element: 0, affinity: 0 }, "none")).toThrow();
  });
});
