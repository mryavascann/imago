import { describe, expect, it } from "vitest";
import {
  countdownText,
  formatToken,
  initialTicketFlow,
  prizeSplit,
  rankStandings,
  seasonAt,
  seasonConfigFrom,
  seasonWindow,
  ticketFlowStep,
  ticketResume,
  ticketShares,
  type StandingRow,
} from "./model";
import { TRIAL_SEASON } from "./trial";

const clock = { genesis: 1_000, firstLength: 100, length: 700 };

describe("season clock (the vault's seasonAt / seasonWindow)", () => {
  it("nothing opens before genesis; season 0 is short, the next ones are long; indices follow the clock", () => {
    const g = clock.genesis;
    const at = (t: number) => {
      const r = seasonAt(t, clock);
      return r.open ? r.season : -1;
    };
    // the same cases as contracts/test/Season.vault.ts ("nothing opens before genesis ...")
    expect(at(g - 1)).toBe(-1);
    expect(at(g)).toBe(0);
    expect(at(g + 100 - 1)).toBe(0);
    expect(at(g + 100)).toBe(1);
    expect(at(g + 100 + 700 - 1)).toBe(1);
    expect(at(g + 100 + 700)).toBe(2);
    expect(at(g + 100 + 5 * 700 + 7)).toBe(6);
    expect(seasonWindow(0, clock)).toEqual({ start: 1_000, end: 1_100 });
    expect(seasonWindow(1, clock)).toEqual({ start: 1_100, end: 1_800 });
    expect(seasonWindow(2, clock)).toEqual({ start: 1_800, end: 2_500 });
    expect(seasonWindow(7, clock)).toEqual({ start: 1_100 + 6 * 700, end: 1_100 + 7 * 700 });
  });

  it("countdown text", () => {
    expect(countdownText(0)).toBe("ended, waiting to be closed");
    expect(countdownText(-5)).toBe("ended, waiting to be closed");
    expect(countdownText(42)).toBe("42 s left");
    expect(countdownText(125)).toBe("2 min 05 s left");
    expect(countdownText(3 * 3600 + 7 * 60 + 9)).toBe("3 h 07 min left");
    expect(countdownText(2 * 86_400 + 5 * 3600 + 60)).toBe("2 d 5 h left");
  });
});

describe("ranking: the vault's key (score, then more Radiant, then fewer Scarred, then the earlier ticket)", () => {
  const row = (wallet: string, scoreX2: number, radiant: number, scarred: number, order: number): StandingRow => ({ wallet, scoreX2, radiant, scarred, order, counted: [] });
  it("ranks the case of contracts/test/Season.vault.ts exactly as the contract requires", () => {
    // a: 20, b: 10 + 1 radiant, c: 10 + 0 radiant (plain), d: 10 + 1 scarred, e: same as c but later ticket, f: 1
    const rows = [row("f", 1, 0, 0, 6), row("d", 10, 0, 1, 4), row("e", 10, 0, 0, 5), row("c", 10, 0, 0, 3), row("b", 10, 1, 0, 2), row("a", 20, 0, 0, 1)];
    expect(rankStandings(rows).map((r) => r.wallet)).toEqual(["a", "b", "c", "e", "d", "f"]);
  });
  it("the trial's season 0: two tied on score and cards, the earlier ticket wins", () => {
    const rows = [row("p4", 2, 0, 0, 3), row("p3", 2, 0, 0, 2), row("p2", 6, 0, 0, 1)];
    expect(rankStandings(rows).map((r) => r.wallet)).toEqual(["p2", "p3", "p4"]);
  });
  it("negative scores rank below zero; an empty list stays empty; the input is not changed", () => {
    const rows = [row("x", -4, 0, 0, 1), row("y", 0, 0, 0, 2)];
    expect(rankStandings(rows).map((r) => r.wallet)).toEqual(["y", "x"]);
    expect(rows[0]!.wallet).toBe("x");
    expect(rankStandings([])).toEqual([]);
  });
});

describe("prizes (closeSeason's split, rounded down)", () => {
  it("0 / 1 / 2 / 3 / 5 tickets", () => {
    expect(prizeSplit(0n, 0)).toEqual([]);
    expect(prizeSplit(8_500_000n, 1)).toEqual([8_500_000n]);
    expect(prizeSplit(17_000_000n, 2)).toEqual([11_050_000n, 5_950_000n]);
    expect(prizeSplit(25_500_000n, 3)).toEqual([12_750_000n, 7_650_000n, 5_100_000n]);
    expect(prizeSplit(42_500_000n, 5)).toEqual([21_250_000n, 12_750_000n, 8_500_000n]);
  });
  it("rounds each prize down (never more than the pool)", () => {
    const pool = 25_500_000n + 1_000_003n;
    const p = prizeSplit(pool, 3);
    expect(p).toEqual([13_250_001n, 7_950_000n, 5_300_000n]);
    expect(p.reduce((a, b) => a + b, 0n) <= pool).toBe(true);
    expect(prizeSplit(1n, 2)).toEqual([0n, 0n]);
  });
  it("a ticket's price splits 85 / 10 / 5", () => {
    expect(ticketShares(10_000_000n)).toEqual({ pool: 8_500_000n, treasury: 1_000_000n, next: 500_000n });
  });
});

describe("amounts (6 decimals)", () => {
  it("formats test cUSDT", () => {
    expect(formatToken(0n)).toBe("0.00");
    expect(formatToken(50_000_000n)).toBe("50.00");
    expect(formatToken(12_750_000n)).toBe("12.75");
    expect(formatToken(5_100_000n)).toBe("5.10");
    expect(formatToken(1_234_567_890n)).toBe("1,234.56");
    expect(formatToken(1n)).toBe("0.000001");
    expect(formatToken(1_500n)).toBe("0.0015");
  });
});

describe("ticket flow (none -> operator -> buying -> waiting for the proof -> confirming -> confirmed / rejected)", () => {
  it("a fresh wallet: operator first, then buy, proof, confirm", () => {
    let s = initialTicketFlow({ ticket: "none", isOperator: false });
    expect(s.step).toBe("operator");
    s = ticketFlowStep(s, { type: "operator-done" });
    expect(s.step).toBe("buying");
    s = ticketFlowStep(s, { type: "bought", depositId: 7, paid: "0xab" });
    expect(s).toMatchObject({ step: "proof", depositId: 7, paid: "0xab" });
    s = ticketFlowStep(s, { type: "proof", value: true });
    expect(s).toMatchObject({ step: "confirming", paidValue: true });
    s = ticketFlowStep(s, { type: "confirmed" });
    expect(s.step).toBe("confirmed");
  });
  it("an operator already set skips that step; a false proof ends as rejected after the confirm", () => {
    let s = initialTicketFlow({ ticket: "none", isOperator: true });
    expect(s.step).toBe("buying");
    s = ticketFlowStep(ticketFlowStep(s, { type: "bought", depositId: 3, paid: "0x01" }), { type: "proof", value: false });
    expect(s).toMatchObject({ step: "confirming", paidValue: false });
    expect(ticketFlowStep(s, { type: "confirmed" }).step).toBe("rejected");
  });
  it("resumes from the chain: a pending ticket waits for its proof; a confirmed one is done", () => {
    expect(ticketResume({ state: 1, depositId: 9, paid: "0xcd" })).toMatchObject({ step: "proof", depositId: 9, paid: "0xcd" });
    expect(ticketResume({ state: 2, depositId: 0, paid: "0x00" }).step).toBe("confirmed");
    expect(ticketResume({ state: 0, depositId: 0, paid: "0x00" }).step).toBe("none");
  });
  it("ignores events that do not belong to the current step", () => {
    const s = initialTicketFlow({ ticket: "none", isOperator: true });
    expect(ticketFlowStep(s, { type: "confirmed" })).toBe(s);
    expect(ticketFlowStep(s, { type: "proof", value: true })).toBe(s);
  });
});

describe("configuration gate", () => {
  const dep = { seasonVault: "0x8f902059d5759453F54Dd56D39922948FbA181F6", seasonFaucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7", seasonToken: "0x4E7B06D78965594eB5EF5414c357ca21E1554491", seasonDeployBlock: 5 };
  it("no vault: no season (the village keeps its 'coming next' gate)", () => {
    expect(seasonConfigFrom({}, null, null)).toBeNull();
    expect(seasonConfigFrom(null, null, null)).toBeNull();
    expect(seasonConfigFrom({ ...dep, seasonVault: undefined }, null, null)).toBeNull();
    expect(seasonConfigFrom({ ...dep, seasonVault: "nope" }, null, null)).toBeNull();
  });
  it("a complete record gives the season", () => {
    expect(seasonConfigFrom(dep, null, null)).toEqual({ vault: dep.seasonVault, faucet: dep.seasonFaucet, token: dep.seasonToken, deployBlock: 5, trial: false });
  });
  it("the trial override works in dev builds only", () => {
    expect(seasonConfigFrom({}, "trial", TRIAL_SEASON)).toEqual({ ...TRIAL_SEASON, trial: true });
    expect(seasonConfigFrom({}, "trial", null)).toBeNull();
    expect(seasonConfigFrom(dep, "trial", null)!.vault).toBe(dep.seasonVault);
    expect(seasonConfigFrom(dep, null, TRIAL_SEASON)!.vault).toBe(dep.seasonVault);
  });
});
