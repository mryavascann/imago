import { battle, VALID_SETUPS } from "@imago/rules";
import { describe, expect, it } from "vitest";
import { diceFrom, pendingNote, publishedNote, sideFrom, summarize, verifyBattle, verifyEvolution, type BattleEvidence } from "./verify";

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

  it("waits, not fails, while a creature of the battle still plays (its dice open once both have retired)", () => {
    const { e, wins } = evidence();
    const w = verifyBattle({ ...e, dice: null, defender: null, waitingFor: 42 });
    expect(w.status).toBe("waiting");
    expect(w.reason).toMatch(/rival #42 retires/);
    expect(w.reason).not.toMatch(/not|fail|mismatch/i);
    // values that are public are always recomputed: a real difference is still a mismatch
    expect(verifyBattle({ ...e, waitingFor: 42 }).status).toBe("verified");
    expect(verifyBattle({ ...e, waitingFor: 42, chain: { settled: true, challengerWins: !wins } }).status).toBe("mismatch");
    // an unsettled result stays pending; with both retired the sealed dice are pending, not waiting
    expect(verifyBattle({ ...e, dice: null, waitingFor: 42, chain: { settled: false, challengerWins: false } }).status).toBe("pending");
    expect(verifyBattle({ ...e, dice: null }).status).toBe("pending");
  });

  it("summarizes k/n and checks the evolution class", () => {
    const { e } = evidence();
    const s = summarize([verifyBattle(e), verifyBattle({ ...e, dice: null }), verifyBattle(e), verifyBattle({ ...e, dice: null, waitingFor: 9 })]);
    expect(s).toEqual({ verified: 2, pending: 1, waiting: 1, mismatch: 0, total: 4 });
    expect(verifyEvolution({ element: 2, affinity: 1, guessElement: 2, guessAffinity: 1, chainClass: "radiant" }).ok).toBe(true);
    expect(verifyEvolution({ element: 2, affinity: 1, guessElement: 2, guessAffinity: 3, chainClass: "radiant" })).toEqual({ ok: false, expected: "plain" });
    expect(verifyEvolution({ element: 2, affinity: 1, guessElement: 0, guessAffinity: 1, chainClass: "scarred" }).ok).toBe(true);
    expect(() => diceFrom([1, 2])).toThrow();
    expect(() => sideFrom([1, 2, 3], { element: 0, affinity: 0 }, "none")).toThrow();
  });
});

describe("card: the published line claims the Hall only when the career is in it", () => {
  const s = (verified: number, pending: number, mismatch = 0) => ({ verified, pending, mismatch, total: verified + pending + mismatch });
  it("six of six verified: it stands in the Hall", () => {
    expect(publishedNote(s(6, 0), 6)).toBe("Published on-chain: it stands in the Hall of verified careers.");
  });
  it("six battles, some pending: it enters the Hall once every battle can be verified", () => {
    expect(publishedNote(s(4, 2), 6)).toMatch(/^Published on-chain\. It enters the Hall of verified careers once every battle can be verified/);
  });
  it("a career that fled before battle 6 (the Hall lists six-battle careers): no Hall claim", () => {
    for (const x of [s(5, 0), s(0, 5)]) {
      expect(publishedNote(x, 6)).not.toMatch(/Hall/);
      expect(publishedNote(x, 6)).toMatch(/^Published on-chain/);
    }
  });
  it("a mismatch: no Hall claim", () => {
    expect(publishedNote(s(5, 0, 1), 6)).not.toMatch(/Hall/);
  });
});

describe("card: one plain line next to a pending count", () => {
  it("nothing pending: no line", () => {
    expect(pendingNote([{ status: "verified", rivalPlaying: false }])).toBeNull();
  });
  it("a rival still playing: its setup opens when its career ends, nothing to do", () => {
    const t = pendingNote([
      { status: "verified", rivalPlaying: false },
      { status: "pending", rivalPlaying: true },
    ])!;
    expect(t).toMatch(/sealed setup opens when that rival's career ends/);
    expect(t).toMatch(/nothing is needed from you/i);
  });
  it("rivals retired, dice still sealed: the dice can be revealed", () => {
    expect(pendingNote([{ status: "pending", rivalPlaying: false }])).toMatch(/dice/);
  });
});
