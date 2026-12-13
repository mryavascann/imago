import { describe, expect, it } from "vitest";
import {
  closePlan,
  countdownText,
  countLock,
  countsInOpenSeason,
  finalizeOrder,
  formatToken,
  formatTokenExact,
  formatTokenShort,
  closedPoolLine,
  lastCallText,
  lockText,
  myTicketState,
  ownLookBack,
  myTicketText,
  PHASE,
  prizeGroups,
  lastFinishedSeason,
  pickSeasonToClose,
  poolNote,
  prizeNow,
  rankKey,
  rankStandings,
  seasonAt,
  seasonConfigFrom,
  seasonStage,
  seasonWindow,
  stageText,
  ticketCountsBadge,
  ticketLeftText,
  ticketRuleText,
  ticketPlan,
  ticketRunMark,
  ticketRunStart,
  TICKET_STEP_TEXT,
  rejectedText,
  ticketResume,
  ticketStepText,
  trialConfig,
  earlierConfig,
  earlierVaultsFrom,
  ENCRYPTING_TEXT,
  shownSeason,
  rankedClock,
  rankedLayout,
  nameSpot,
  seasonEntry,
  nextSeasonClock,
  closedEntryText,
  closedLayout,
  enterableOpen,
  entryLimitFrom,
  utcText,
  type CloseInput,
  type StandingRow,
  type TicketView,
} from "./model";

const clock = { genesis: 1_000, firstLength: 100, length: 700 };

describe("season clock (the vault's seasonAt / seasonWindow)", () => {
  it("nothing opens before genesis; season 0 is short, the next ones are long; indices follow the clock", () => {
    const g = clock.genesis;
    const at = (t: number) => {
      const r = seasonAt(t, clock);
      return r.open ? r.season : -1;
    };
    expect(at(g - 1)).toBe(-1);
    expect(at(g)).toBe(0);
    expect(at(g + 100 - 1)).toBe(0);
    expect(at(g + 100)).toBe(1);
    expect(at(g + 100 + 700 - 1)).toBe(1);
    expect(at(g + 100 + 700)).toBe(2);
    expect(at(g + 100 + 5 * 700 + 7)).toBe(6);
    expect(seasonWindow(0, clock)).toEqual({ start: 1_000, end: 1_100 });
    expect(seasonWindow(1, clock)).toEqual({ start: 1_100, end: 1_800 });
    expect(seasonWindow(7, clock)).toEqual({ start: 1_100 + 6 * 700, end: 1_100 + 7 * 700 });
  });

  it("countdown text", () => {
    expect(countdownText(0)).toBe("ended");
    expect(countdownText(-5)).toBe("ended");
    expect(countdownText(42)).toBe("42 s left");
    expect(countdownText(125)).toBe("2 min 05 s left");
    expect(countdownText(3 * 3600 + 7 * 60 + 9)).toBe("3 h 07 min left");
    expect(countdownText(2 * 86_400 + 5 * 3600 + 60)).toBe("2 d 5 h left");
  });

  it("the last ten minutes: a warning in whole minutes, as the countdown shows them; nothing before or after", () => {
    expect(lastCallText(601)).toBeNull();
    expect(lastCallText(600)).toBe("Season ends in 10 min: battles after that do not count");
    expect(lastCallText(4 * 60)).toBe("Season ends in 4 min: battles after that do not count");
    expect(lastCallText(4 * 60 + 59)).toBe("Season ends in 4 min: battles after that do not count");
    expect(lastCallText(59)).toBe("Season ends in under a minute: battles after that do not count");
    expect(lastCallText(0)).toBeNull();
    expect(lastCallText(-3)).toBeNull();
  });
});

describe("season stage (the vault's phase)", () => {
  it("maps every phase with its progress", () => {
    expect(seasonStage({ p: PHASE.upcoming, done: 0, total: 0 }, 0)).toEqual({ kind: "upcoming" });
    expect(seasonStage({ p: PHASE.open, done: 0, total: 0 }, 2)).toEqual({ kind: "open" });
    expect(seasonStage({ p: PHASE.ended, done: 0, total: 7 }, 1)).toEqual({ kind: "ended", done: 0, total: 7, pendingTickets: 1 });
    expect(seasonStage({ p: PHASE.counting, done: 3, total: 7 }, 0)).toEqual({ kind: "counting", done: 3, total: 7, pendingTickets: 0 });
    expect(seasonStage({ p: PHASE.finalized, done: 2, total: 4 }, 0)).toEqual({ kind: "finalized", done: 2, total: 4, allPaid: false });
    expect(seasonStage({ p: PHASE.finalized, done: 4, total: 4 }, 0)).toMatchObject({ allPaid: true });
  });
  it("one short line per stage", () => {
    expect(stageText(seasonStage({ p: PHASE.ended, done: 0, total: 0 }, 0))).toBe("Ended with no ticket.");
    expect(stageText(seasonStage({ p: PHASE.ended, done: 0, total: 3 }, 0))).toBe("Ended: waiting to be counted.");
    expect(stageText(seasonStage({ p: PHASE.counting, done: 1, total: 1 }, 0))).toBe("Counting: 1 of 1 ticket.");
    expect(stageText(seasonStage({ p: PHASE.counting, done: 3, total: 7 }, 0))).toBe("Counting: 3 of 7 tickets.");
    expect(stageText(seasonStage({ p: PHASE.finalized, done: 2, total: 4 }, 0))).toBe("Closed: 2 of 4 prizes paid.");
    expect(stageText(seasonStage({ p: PHASE.finalized, done: 4, total: 4 }, 0))).toBe("Closed: every prize paid.");
    expect(stageText(seasonStage({ p: PHASE.finalized, done: 0, total: 0 }, 0))).toBe("Closed: no ranked ticket, the pool went on.");
  });
});

const ticket = (o: Partial<TicketView> = {}): TicketView => ({ state: 2, order: 1, startIndex: 0, depositId: 1, counted: false, played: false, rank: 0, paid: "0x00", key: 0n, ...o });

describe("the player's ticket", () => {
  const open = { finalized: false, paidRanks: 0 };
  it("none / pending / confirmed / counted", () => {
    expect(myTicketState(ticket({ state: 0 }), open, 0n)).toEqual({ kind: "none" });
    expect(myTicketState(ticket({ state: 1 }), open, 0n)).toEqual({ kind: "pending" });
    expect(myTicketState(ticket(), open, 0n)).toEqual({ kind: "confirmed" });
    expect(myTicketState(ticket({ counted: true, played: true }), open, 0n)).toEqual({ kind: "counted", played: true });
    expect(myTicketState(ticket({ counted: true, played: false }), open, 0n)).toEqual({ kind: "counted", played: false });
  });
  it("finalized: ranked with its prize, paid once pay reached its rank; unranked without a rank", () => {
    expect(myTicketState(ticket({ counted: true, played: true, rank: 3 }), { finalized: true, paidRanks: 2 }, 3_500_000n)).toEqual({ kind: "placed", rank: 3, prize: 3_500_000n, paid: false });
    expect(myTicketState(ticket({ counted: true, played: true, rank: 3 }), { finalized: true, paidRanks: 3 }, 3_500_000n)).toMatchObject({ paid: true });
    expect(myTicketState(ticket({ counted: true, played: false, rank: 0 }), { finalized: true, paidRanks: 3 }, 0n)).toEqual({ kind: "unranked" });
  });
  it("one line per state of an ended season", () => {
    const u = "test cUSDT";
    expect(myTicketText(2, { kind: "none" }, u)).toBeNull();
    expect(myTicketText(2, { kind: "pending" }, u)).toBe("Season 2: your ticket waits for the proof of its payment.");
    expect(myTicketText(2, { kind: "confirmed" }, u)).toBe("Season 2: your ticket is not counted yet.");
    expect(myTicketText(2, { kind: "counted", played: true }, u)).toBe("Season 2: your score is locked in.");
    expect(myTicketText(2, { kind: "counted", played: false }, u)).toBe("Season 2: none of your counted careers fought, so your ticket is not ranked.");
    expect(myTicketText(2, { kind: "unranked" }, u)).toBe("Season 2: not ranked (none of your counted careers fought).");
    expect(myTicketText(2, { kind: "placed", rank: 1, prize: 7_250_000n, paid: true }, u)).toBe("Season 2: rank 1, 7.25 test cUSDT, paid.");
    expect(myTicketText(2, { kind: "placed", rank: 4, prize: 3_000_000n, paid: false }, u)).toBe("Season 2: rank 4, 3.00 test cUSDT, waiting to be paid.");
    expect(myTicketText(2, { kind: "placed", rank: 9, prize: 0n, paid: true }, u)).toBe("Season 2: rank 9, no prize.");
    expect(myTicketText(0, { kind: "placed", rank: 1, prize: 72_525_000n, paid: true }, u)).toBe("Season 0: rank 1, 72.525 test cUSDT, paid.");
  });
});

const row = (wallet: string, scoreX2: number, radiant: number, scarred: number, order: number, played = true): StandingRow => ({
  wallet,
  scoreX2,
  radiant,
  scarred,
  order,
  creatures: [],
  played,
  unsettled: 0,
});

describe("ranking: the vault's key (score, then more Radiant, then fewer Scarred, then the earlier ticket)", () => {
  it("the key is the contract's _key bit layout", () => {
    const U32 = (1n << 32n) - 1n;
    expect(rankKey(0, 0, 0, 0)).toBe(((1n << 40n) << 96n) | (U32 << 32n) | U32);
    expect(rankKey(-4, 2, 1, 7)).toBe((((1n << 40n) - 4n) << 96n) | (2n << 64n) | ((U32 - 1n) << 32n) | (U32 - 7n));
  });
  it("ranks the contract test's case exactly as finalize requires", () => {
    const rows = [row("f", 1, 0, 0, 6), row("d", 10, 0, 1, 4), row("e", 10, 0, 0, 5), row("c", 10, 0, 0, 3), row("b", 10, 1, 0, 2), row("a", 20, 0, 0, 1)];
    const r = rankStandings(rows);
    expect(r.map((x) => x.wallet)).toEqual(["a", "b", "c", "e", "d", "f"]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("negative scores rank below zero; radiant beats a huge scarred count; the input is not changed", () => {
    const rows = [row("x", -4, 0, 0, 1), row("y", 0, 0, 0, 2), row("z", 0, 1, 9, 3)];
    expect(rankStandings(rows).map((r) => r.wallet)).toEqual(["z", "y", "x"]);
    expect(rows[0]!.wallet).toBe("x");
    expect(rankStandings([])).toEqual([]);
  });
  it("unplayed tickets come last, in ticket order, with no rank", () => {
    const rows = [row("u2", 0, 0, 0, 5, false), row("p", -2, 0, 0, 4), row("u1", 0, 0, 0, 2, false), row("q", 6, 0, 0, 3)];
    const r = rankStandings(rows);
    expect(r.map((x) => [x.wallet, x.rank])).toEqual([
      ["q", 1],
      ["p", 2],
      ["u1", null],
      ["u2", null],
    ]);
  });
  it("finalize order: played tickets by their stored key, descending (BigInt); unplayed left out; uncounted refused", () => {
    const k = (s: number, o: number) => rankKey(s, 0, 0, o);
    const list = [
      { wallet: "a", counted: true, played: true, key: k(2, 1) },
      { wallet: "b", counted: true, played: false, key: k(0, 2) },
      { wallet: "c", counted: true, played: true, key: k(8, 3) },
      { wallet: "d", counted: true, played: true, key: k(2, 0) },
    ];
    expect(finalizeOrder(list)).toEqual(["c", "d", "a"]);
    expect(finalizeOrder([])).toEqual([]);
    expect(() => finalizeOrder([...list, { wallet: "e", counted: false, played: false, key: 0n }])).toThrow(/not counted/);
  });
});

describe("prize table", () => {
  it("groups equal prizes into rank ranges", () => {
    const M = 1_000_000n;
    const prizes = [10n * M, 6n * M, 4n * M, 3n * M, 3n * M, 2n * M, 2n * M, 2n * M, 2n * M, 2n * M, 1n * M];
    expect(prizeGroups(prizes).map((g) => [g.label, g.amount])).toEqual([
      ["1", 10n * M],
      ["2", 6n * M],
      ["3", 4n * M],
      ["4–5", 3n * M],
      ["6–10", 2n * M],
      ["11", 1n * M],
    ]);
    expect(prizeGroups([])).toEqual([]);
    expect(prizeGroups([5n, 5n, 5n])).toEqual([{ from: 1, to: 3, label: "1–3", amount: 5n }]);
  });
  it("what a live rank would get now", () => {
    expect(prizeNow([9n, 5n], 1)).toBe(9n);
    expect(prizeNow([9n, 5n], 3)).toBe(0n);
    expect(prizeNow([9n, 5n], null)).toBeNull();
    expect(prizeNow([], 1)).toBe(0n);
  });
});

describe("amounts (6 decimals)", () => {
  it("formats test cUSDT", () => {
    expect(formatToken(0n)).toBe("0.00");
    expect(formatToken(3_000_000n)).toBe("3.00");
    expect(formatToken(12_750_000n)).toBe("12.75");
    expect(formatToken(1_234_567_890n)).toBe("1,234.56");
    expect(formatToken(1n)).toBe("0.000001");
    expect(formatToken(1_500n)).toBe("0.0015");
  });
  it("drops the needless .00 of a whole amount on a short label, keeps any other value as formatToken", () => {
    expect(formatTokenShort(3_000_000n)).toBe("3");
    expect(formatTokenShort(50_000_000n)).toBe("50");
    expect(formatTokenShort(1_000_000_000n)).toBe("1,000");
    expect(formatTokenShort(12_750_000n)).toBe("12.75");
    expect(formatTokenShort(3_005_000n)).toBe("3.00");
    expect(formatTokenShort(1_500n)).toBe("0.0015");
    expect(formatTokenShort(0n)).toBe("0");
  });
  it("shows a prize exactly: every decimal the token has, trailing zeros trimmed, at least two (Season 0's top three)", () => {
    expect(formatTokenExact(72_525_000n)).toBe("72.525");
    expect(formatTokenExact(43_556_250n)).toBe("43.55625");
    expect(formatTokenExact(31_968_750n)).toBe("31.96875");
    expect(formatTokenExact(72_525_000n + 43_556_250n + 31_968_750n)).toBe("148.05");
    expect(formatTokenExact(3_000_000n)).toBe("3.00");
    expect(formatTokenExact(12_750_000n)).toBe("12.75");
    expect(formatTokenExact(1_234_567_891n)).toBe("1,234.567891");
    expect(formatTokenExact(1_500n)).toBe("0.0015");
    expect(formatTokenExact(0n)).toBe("0.00");
    expect(formatTokenExact(-2_500_000n)).toBe("-2.50");
  });
});

describe("ticket plan (faucet -> operator -> buy -> proof, from what the chain shows)", () => {
  const none = ticketResume({ state: 0, depositId: 0, paid: "0x00" });
  const base = { ticket: none, claimed: false, isOperator: false, hasBalanceHandle: false };
  it("a wallet that never held the token: faucet, operator, buy, proof", () => {
    expect(ticketPlan(base)).toEqual(["faucet", "operator", "buy", "proof"]);
  });
  it("the faucet only when the balance handle is zero and the faucet is not claimed yet", () => {
    expect(ticketPlan({ ...base, hasBalanceHandle: true })).toEqual(["operator", "buy", "proof"]);
    // claimed but never received (cannot top up from the faucet again): no faucet step, the proof tells
    expect(ticketPlan({ ...base, claimed: true })).toEqual(["operator", "buy", "proof"]);
    expect(ticketPlan({ ...base, claimed: true, hasBalanceHandle: true })).toEqual(["operator", "buy", "proof"]);
  });
  it("the operator step only when the vault is not operator", () => {
    expect(ticketPlan({ ...base, isOperator: true })).toEqual(["faucet", "buy", "proof"]);
    expect(ticketPlan({ ...base, isOperator: true, claimed: true, hasBalanceHandle: true })).toEqual(["buy", "proof"]);
  });
  it("a pending ticket resumes at the proof; a confirmed one has nothing left", () => {
    const pending = ticketResume({ state: 1, depositId: 9, paid: "0xcd" });
    expect(pending).toMatchObject({ step: "proof", depositId: 9, paid: "0xcd" });
    expect(ticketPlan({ ...base, ticket: pending })).toEqual(["proof"]);
    const confirmed = ticketResume({ state: 2, depositId: 0, paid: "0x00" });
    expect(confirmed.step).toBe("confirmed");
    expect(ticketPlan({ ...base, ticket: confirmed })).toEqual([]);
    expect(none.step).toBe("none");
  });
  it("an 'operator' vault (the default) plans exactly as before", () => {
    for (const s of [base, { ...base, isOperator: true }, { ...base, claimed: true, hasBalanceHandle: true }])
      expect(ticketPlan({ ...s, kind: "operator" })).toEqual(ticketPlan(s));
  });
});

describe("ticket plan of a 'call' vault (one player transaction: faucet -> buy -> proof)", () => {
  const none = ticketResume({ state: 0, depositId: 0, paid: "0x00" });
  const base = { ticket: none, claimed: false, isOperator: false, hasBalanceHandle: false, kind: "call" as const };
  it("never an operator step, whatever the operator right", () => {
    expect(ticketPlan(base)).toEqual(["faucet", "buy", "proof"]);
    expect(ticketPlan({ ...base, isOperator: true })).toEqual(["faucet", "buy", "proof"]);
    expect(ticketPlan({ ...base, hasBalanceHandle: true })).toEqual(["buy", "proof"]);
  });
  it("no cUSDT and the faucet already claimed: straight to the buy (the proof then shows the payment did not arrive)", () => {
    expect(ticketPlan({ ...base, claimed: true })).toEqual(["buy", "proof"]);
    expect(rejectedText(true)).toBe("The payment did not arrive: your balance is below the ticket price.");
  });
  it("a pending ticket resumes at the proof; a confirmed one has nothing left", () => {
    expect(ticketPlan({ ...base, ticket: ticketResume({ state: 1, depositId: 3, paid: "0xab" }) })).toEqual(["proof"]);
    expect(ticketPlan({ ...base, ticket: ticketResume({ state: 2, depositId: 0, paid: "0x00" }) })).toEqual([]);
  });
  it("its labels: the buy says it is one transaction; the others are the operator route's", () => {
    expect(ticketStepText("call")).toEqual({
      faucet: "Free test cUSDT from the faucet",
      operator: "Permission for the season to take the ticket price (30 days)",
      buy: "Ticket bought (one transaction)",
      proof: "Payment proven and recorded",
    });
    expect(ticketStepText("operator")).toBe(TICKET_STEP_TEXT);
    expect(ENCRYPTING_TEXT).toBe("Encrypting…");
  });
  it("the buy step can show the encryption before anything is sent", () => {
    const r = ticketRunMark(ticketRunStart(["faucet", "buy", "proof"]), "buy", "encrypting");
    expect(r.map((x) => x.state)).toEqual(["todo", "encrypting", "todo"]);
  });
});

describe("ticket run (one checklist of the plan's steps)", () => {
  it("starts with every step to do, marks one step at a time, keeps a known hash", () => {
    let r = ticketRunStart(["operator", "buy", "proof"]);
    expect(r).toEqual([
      { id: "operator", state: "todo" },
      { id: "buy", state: "todo" },
      { id: "proof", state: "todo" },
    ]);
    r = ticketRunMark(r, "operator", "active");
    r = ticketRunMark(r, "operator", "active", "0xaa");
    r = ticketRunMark(r, "operator", "done");
    expect(r[0]).toEqual({ id: "operator", state: "done", hash: "0xaa" });
    r = ticketRunMark(r, "buy", "failed", "0xbb");
    expect(r[1]).toEqual({ id: "buy", state: "failed", hash: "0xbb" });
    expect(r[2]).toEqual({ id: "proof", state: "todo" });
    // a step not in the plan changes nothing
    expect(ticketRunMark(r, "faucet", "done")).toEqual(r);
  });
  it("every step has a plain label", () => {
    expect(TICKET_STEP_TEXT).toEqual({
      faucet: "Free test cUSDT from the faucet",
      operator: "Permission for the season to take the ticket price (30 days)",
      buy: "Ticket bought",
      proof: "Payment proven and recorded",
    });
  });
  it("a payment that did not arrive: what to do depends on the faucet", () => {
    expect(rejectedText(false)).toBe("The payment did not arrive: no ticket. Get test cUSDT and try again.");
    expect(rejectedText(true)).toBe("The payment did not arrive: your balance is below the ticket price.");
  });
});

describe("closing plan (count, finalize, pay; idempotent)", () => {
  const base: CloseInput = { ended: true, previousFinalized: true, finalized: false, pendingDeposits: 0, uncounted: 0, paidRanks: 0, payable: 0 };
  it("an open season has nothing to close", () => {
    expect(closePlan({ ...base, ended: false })).toEqual({ steps: [], blocked: "not-ended" });
  });
  it("every step that is left, in order", () => {
    expect(closePlan({ ...base, pendingDeposits: 2, uncounted: 30 }).steps).toEqual(["confirm", "count", "finalize", "pay"]);
    expect(closePlan({ ...base, uncounted: 1 }).steps).toEqual(["count", "finalize", "pay"]);
    expect(closePlan(base).steps).toEqual(["finalize", "pay"]);
  });
  it("finalized: only the unpaid ranks; then nothing", () => {
    expect(closePlan({ ...base, finalized: true, paidRanks: 8, payable: 13 })).toEqual({ steps: ["pay"], blocked: null });
    expect(closePlan({ ...base, finalized: true, paidRanks: 13, payable: 13 })).toEqual({ steps: [], blocked: null });
    expect(closePlan({ ...base, finalized: true, paidRanks: 0, payable: 0 }).steps).toEqual([]);
  });
  it("the season before must be finalized first: counting may go on, finalize waits", () => {
    expect(closePlan({ ...base, previousFinalized: false, uncounted: 3 })).toEqual({ steps: ["count"], blocked: "previous-open" });
  });
});

describe("which season the close control works on (empty seasons are skipped by the vault)", () => {
  it("a closed season with prizes left to pay first (the oldest), else the vault's nextToClose", () => {
    const paid = { season: 1, paidRanks: 1, payable: 1 };
    expect(pickSeasonToClose([{ season: 2, paidRanks: 0, payable: 1 }, paid], null)).toBe(2);
    expect(pickSeasonToClose([{ season: 2, paidRanks: 1, payable: 1 }, paid], 7)).toBe(7);
    expect(pickSeasonToClose([{ season: 2, paidRanks: 1, payable: 1 }, paid], null)).toBeNull();
    expect(pickSeasonToClose([{ season: 9, paidRanks: 2, payable: 5 }, { season: 4, paidRanks: 0, payable: 3 }], 12)).toBe(4);
    expect(pickSeasonToClose([], 0)).toBe(0);
    // a closed season whose ticket never ranked has nothing to pay
    expect(pickSeasonToClose([{ season: 3, paidRanks: 0, payable: 0 }], null)).toBeNull();
  });
});

describe("where the player's own uncounted tickets may be", () => {
  it("ended seasons not closed yet, newest first, bounded by the look-back", () => {
    expect(ownLookBack(10, 8, 30)).toEqual([9, 8]);
    expect(ownLookBack(10, 10, 30)).toEqual([]);
    expect(ownLookBack(50, 2, 5)).toEqual([49, 48, 47, 46, 45]);
    expect(ownLookBack(0, 0, 30)).toEqual([]);
    expect(ownLookBack(3, 0, 30)).toEqual([2, 1, 0]);
  });
});

describe("the last finished season panel", () => {
  it("the latest closed season that had tickets; skipped seasons never count; nothing within the look-back: null", () => {
    const skipped = (season: number) => ({ season, confirmed: 0, finalized: true });
    expect(lastFinishedSeason([skipped(9), skipped(8), { season: 7, confirmed: 3, finalized: true }, { season: 2, confirmed: 1, finalized: true }])).toBe(7);
    expect(lastFinishedSeason([skipped(9), skipped(8)])).toBeNull();
    expect(lastFinishedSeason([])).toBeNull();
    expect(lastFinishedSeason([{ season: 5, confirmed: 2, finalized: false }])).toBeNull();
  });
});

describe("what the pool holds besides tickets", () => {
  const M = 1_000_000n;
  it("open season: the seed only if a ticket ranks, the carry from skipped seasons; nothing promised at 0", () => {
    expect(poolNote({ seed: 20n * M, carry: 1_200_000n, closed: false })).toBe("with 20.00 from the reserve if a ticket ranks and 1.20 carried over");
    expect(poolNote({ seed: 0n, carry: 1_200_000n, closed: false })).toBe("with 1.20 carried over");
    expect(poolNote({ seed: 20n * M, carry: 0n, closed: false })).toBe("with 20.00 from the reserve if a ticket ranks");
    expect(poolNote({ seed: 0n, carry: 0n, closed: false })).toBeNull();
  });
  it("closed season: the seed it took", () => {
    expect(poolNote({ seed: 20n * M, carry: 0n, closed: true })).toBe("with 20.00 from the reserve");
    expect(poolNote({ seed: 0n, carry: 5n, closed: true })).toBeNull();
  });
  const u = "test cUSDT";
  const s0 = { season: 0, pool: 148_050_000n, seed: 20n * M, confirmed: 11, ranked: 6, price: 3n * M };
  it("a vault's first season, closed: its pool in parts (seeded, 85% of each ticket, the reserve), as Season 0 closed", () => {
    expect(closedPoolLine(s0, u)).toBe("Pool 148.05 test cUSDT (100.00 seeded, 28.05 from 11 tickets, 20.00 from the reserve) · 6 ranked.");
    // no seeding, no reserve: only the tickets' part; one ticket
    expect(closedPoolLine({ ...s0, pool: 2_550_000n, seed: 0n, confirmed: 1, ranked: 1 }, u)).toBe("Pool 2.55 test cUSDT (2.55 from 1 ticket) · 1 ranked.");
    expect(closedPoolLine({ ...s0, pool: 22_550_000n, confirmed: 1, ranked: 0 }, u)).toBe("Pool 22.55 test cUSDT (2.55 from 1 ticket, 20.00 from the reserve) · 0 ranked.");
  });
  it("any other season (shares, dust and skipped pools come in from before), an unknown price or parts that do not add up: the plain line", () => {
    expect(closedPoolLine({ ...s0, season: 3 }, u)).toBe("Pool 148.05 test cUSDT (with 20.00 from the reserve) · 11 tickets, 6 ranked.");
    expect(closedPoolLine({ ...s0, price: null }, u)).toBe("Pool 148.05 test cUSDT (with 20.00 from the reserve) · 11 tickets, 6 ranked.");
    expect(closedPoolLine({ ...s0, pool: 40n * M }, u)).toBe("Pool 40.00 test cUSDT (with 20.00 from the reserve) · 11 tickets, 6 ranked.");
    expect(closedPoolLine({ ...s0, season: 1, seed: 0n, confirmed: 1, ranked: 1 }, u)).toBe("Pool 148.05 test cUSDT · 1 ticket, 1 ranked.");
  });
});

describe("the front-end lock and the last-ten-minutes warning", () => {
  it("locks a career of an uncounted confirmed ticket in an ended season", () => {
    const s = { ended: true, ticket: ticket(), creatures: [11, 12] };
    expect(countLock(12, s)).toBe(true);
    expect(countLock(13, s)).toBe(false);
    expect(countLock(12, { ...s, ended: false })).toBe(false);
    expect(countLock(12, { ...s, ticket: ticket({ counted: true }) })).toBe(false);
    expect(countLock(12, { ...s, ticket: ticket({ state: 1 }) })).toBe(false);
    expect(lockText(4)).toBe("Season 4 is being counted: one moment, or count it now");
  });
  it("the warning concerns careers a ticket of the open season counts", () => {
    expect(countsInOpenSeason(5, { ticket: { state: 2 }, creatures: [5] })).toBe(true);
    expect(countsInOpenSeason(5, { ticket: { state: 1 }, creatures: [5] })).toBe(true);
    expect(countsInOpenSeason(5, { ticket: { state: 0 }, creatures: [5] })).toBe(false);
    expect(countsInOpenSeason(6, { ticket: { state: 2 }, creatures: [5] })).toBe(false);
  });
});

describe("configuration gate", () => {
  const dep = { seasonVault: "0x8f902059d5759453F54Dd56D39922948FbA181F6", seasonFaucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7", seasonToken: "0x4E7B06D78965594eB5EF5414c357ca21E1554491", seasonDeployBlock: 5 };
  const trial = { vault: "0x1111111111111111111111111111111111111111", faucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7", token: "0x4E7B06D78965594eB5EF5414c357ca21E1554491", deployBlock: 9 } as const;
  it("no vault: no season (the village keeps its 'coming next' gate)", () => {
    expect(seasonConfigFrom({}, null, null)).toBeNull();
    expect(seasonConfigFrom(null, null, null)).toBeNull();
    expect(seasonConfigFrom({ ...dep, seasonVault: undefined }, null, null)).toBeNull();
    expect(seasonConfigFrom({ ...dep, seasonVault: "nope" }, null, null)).toBeNull();
    expect(seasonConfigFrom({ ...dep, seasonDeployBlock: 0 }, null, null)).toBeNull();
  });
  it("a complete record gives the season: an 'operator' vault with no earlier vault unless the record says so", () => {
    expect(seasonConfigFrom(dep, null, null)).toEqual({ vault: dep.seasonVault, faucet: dep.seasonFaucet, token: dep.seasonToken, deployBlock: 5, trial: false, kind: "operator", numberOffset: 0, earlier: [] });
    expect(seasonConfigFrom({ ...dep, seasonVaultKind: "nonsense" }, null, null)!.kind).toBe("operator");
  });
  it("the live record as it is today (deployments/sepolia.json): the public V2 vault, operator route, no earlier vault", () => {
    const live = { seasonVault: "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027", seasonFaucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7", seasonToken: "0x4E7B06D78965594eB5EF5414c357ca21E1554491", seasonDeployBlock: 12315876 };
    expect(seasonConfigFrom(live, null, null)).toMatchObject({ vault: live.seasonVault, kind: "operator", numberOffset: 0, earlier: [], trial: false });
  });
  it("after a switch (the keys the deploy scripts write): a 'call' vault numbered from 1, the V2 vault as earlier", () => {
    const old = { vault: "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027" as const, deployBlock: 12315876, numberOffset: 0 };
    const c = seasonConfigFrom({ ...dep, seasonVaultKind: "call", seasonNumberOffset: 1, seasonEarlier: [old] }, null, null)!;
    expect(c).toEqual({ vault: dep.seasonVault, faucet: dep.seasonFaucet, token: dep.seasonToken, deployBlock: 5, trial: false, kind: "call", numberOffset: 1, earlier: [old] });
    // an earlier vault is read with the same faucet and token and its own offset, never as a ticket target
    expect(earlierConfig(c, old)).toEqual({ vault: old.vault, faucet: dep.seasonFaucet, token: dep.seasonToken, deployBlock: old.deployBlock, trial: false, kind: "operator", numberOffset: 0, earlier: [] });
  });
  it("malformed keys fall back: kind operator, offset 0, malformed earlier entries and the vault itself left out", () => {
    const old = { vault: "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027", deployBlock: 12315876 };
    const c = seasonConfigFrom({ ...dep, seasonVaultKind: "Call", seasonNumberOffset: -2, seasonEarlier: [old, { vault: "nope", deployBlock: 3 }, { vault: dep.seasonVault, deployBlock: 5 }, { vault: old.vault }, null] }, null, null)!;
    expect(c.kind).toBe("operator");
    expect(c.numberOffset).toBe(0);
    expect(c.earlier).toEqual([{ ...old, numberOffset: 0 }]);
    expect(seasonConfigFrom({ ...dep, seasonNumberOffset: 1.5 }, null, null)!.numberOffset).toBe(0);
    expect(earlierVaultsFrom("x")).toEqual([]);
    expect(earlierVaultsFrom([{ ...old, numberOffset: 3 }])).toEqual([{ ...old, numberOffset: 3 }]);
  });
  it("the season number players see: the vault's own index plus its offset", () => {
    expect(shownSeason(0, 0)).toBe(0);
    expect(shownSeason(0, 1)).toBe(1);
    expect(shownSeason(4, 1)).toBe(5);
  });
  it("the trial instance counts only once its vault and deploy block are filled in", () => {
    expect(trialConfig({ ...trial, vault: "" })).toBeNull();
    expect(trialConfig({ ...trial, deployBlock: 0 })).toBeNull();
    expect(trialConfig(trial)).toEqual({ ...trial, kind: "operator", numberOffset: 0, earlier: [] });
    const v2 = { vault: "0xd05b13Cb04e1167f7bd97C343888804343bB3e48", deployBlock: 12315577 };
    expect(trialConfig(trial, { kind: "call", earlier: [v2] })).toEqual({ ...trial, kind: "call", numberOffset: 0, earlier: [{ ...v2, numberOffset: 0 }] });
  });
  it("the trial override works only when a trial instance is passed (dev builds)", () => {
    expect(seasonConfigFrom({}, "trial", trialConfig(trial))).toEqual({ ...trial, kind: "operator", numberOffset: 0, earlier: [], trial: true });
    expect(seasonConfigFrom({}, "trial", null)).toBeNull();
    expect(seasonConfigFrom(dep, "trial", null)!.vault).toBe(dep.seasonVault);
    expect(seasonConfigFrom(dep, null, trialConfig(trial))!.vault).toBe(dep.seasonVault);
  });
});

describe("Nest: the open season's ticket counts the next career", () => {
  const open = (state: number, creatures: number[]) => ({ season: 2, ticket: { state }, creatures });
  it("a confirmed ticket with careers left: a short chip label, the whole sentence for the tooltip and screen readers", () => {
    expect(ticketCountsBadge(open(2, []), 3)).toEqual({ label: "Ranked 1/3", text: "Your Season 2 ticket counts this career: 1 of 3 so far.", counts: true });
    expect(ticketCountsBadge(open(2, [214, 215]), 3)).toEqual({ label: "Ranked 3/3", text: "Your Season 2 ticket counts this career: 3 of 3 so far.", counts: true });
    // a vault numbered with an offset: the shown number
    expect(ticketCountsBadge({ ...open(0, []), ticket: { state: 2 }, shown: 1 }, 5)).toEqual({ label: "Ranked 1/5", text: "Your Season 1 ticket counts this career: 1 of 5 so far.", counts: true });
  });
  it("a confirmed ticket with every career hatched: the chip says it is full, and that a new egg will not count", () => {
    const full = { label: "Ranked full", text: "Your Season 2 ticket already counts 3 careers. Wins in them still count; a new egg will not.", counts: false };
    expect(ticketCountsBadge(open(2, [1, 2, 3]), 3)).toEqual(full);
    // the vault never lists more than its careers; the chip would still say full
    expect(ticketCountsBadge(open(2, [1, 2, 3, 4]), 3)).toEqual(full);
    expect(ticketCountsBadge({ season: 0, shown: 1, ticket: { state: 2 }, creatures: [9, 10, 11, 12, 13] }, 5)).toEqual({
      label: "Ranked full",
      text: "Your Season 1 ticket already counts 5 careers. Wins in them still count; a new egg will not.",
      counts: false,
    });
  });
  it("the label stays a chip: no sentence, at most a dozen characters", () => {
    const b = ticketCountsBadge({ season: 12, ticket: { state: 2 }, creatures: [1, 2, 3, 4, 5, 6, 7, 8, 9] }, 10)!;
    expect(b.label).toBe("Ranked 10/10");
    expect(b.label.length).toBeLessThanOrEqual(12);
    expect(ticketCountsBadge({ season: 12, ticket: { state: 2 }, creatures: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, 10)!.label.length).toBeLessThanOrEqual(12);
  });
  it("no ticket, or a ticket not confirmed yet (even with careers listed): no badge", () => {
    expect(ticketCountsBadge(null, 3)).toBeNull();
    expect(ticketCountsBadge(open(0, []), 3)).toBeNull();
    expect(ticketCountsBadge(open(1, []), 3)).toBeNull();
    expect(ticketCountsBadge(open(1, [1, 2, 3]), 3)).toBeNull();
  });
});

describe("Ranked: which careers a ticket counts, in words", () => {
  it("the rule: the first N eggs hatched after buying, in hatch order, never the first game", () => {
    expect(ticketRuleText(1_000_000n, 5, "test cUSDT")).toBe(
      "One ticket per season (1.00 test cUSDT): the first 5 eggs you hatch after buying it count, in hatch order (your first game does not).",
    );
    expect(ticketRuleText(2_500_000n, 3, "test cUSDT")).toBe(
      "One ticket per season (2.50 test cUSDT): the first 3 eggs you hatch after buying it count, in hatch order (your first game does not).",
    );
  });
  it("Your part while careers are left: how many of the next eggs count", () => {
    expect(ticketLeftText(5, 0)).toBe("Your ticket counts your next 5 eggs.");
    expect(ticketLeftText(5, 3)).toBe("Your ticket counts your next 2 eggs.");
    expect(ticketLeftText(5, 4)).toBe("Your ticket counts your next egg.");
  });
  it("Your part once every career is hatched: the wins still count, new eggs do not", () => {
    const full = "All 5 counted eggs are hatched. Their wins still count; new eggs do not.";
    expect(ticketLeftText(5, 5)).toBe(full);
    expect(ticketLeftText(5, 6)).toBe(full);
    expect(ticketLeftText(3, 3)).toBe("All 3 counted eggs are hatched. Their wins still count; new eggs do not.");
  });
});

describe("the Ranked screen before the new vault's first season (fake clock) and with an earlier vault", () => {
  // the public V3 vault: genesis on a round hour after Season 0 of the V2 vault ended; numbered from 1
  const c = { genesis: 1_797_170_400, firstLength: 86_400, length: 86_400 };
  const now = c.genesis - 2 * 3600 - 5 * 60;
  it("before genesis: no season open, the opening time as a countdown, the number players see is 1", () => {
    const at = seasonAt(now, c);
    expect(at).toEqual({ open: false, season: 0 });
    expect(rankedClock(now, c, at.season, at.open)).toEqual({ label: "Opens in", text: "2 h 05 min" });
    expect(shownSeason(at.season, 1)).toBe(1);
  });
  it("before genesis: no ticket button; the earlier vault's finished season sits beside the (empty) standings", () => {
    expect(rankedLayout({ open: false, tickets: 0, lastFinal: null, earlier: 1 })).toEqual({ ticketButton: false, lastBeside: false, lastBelow: false, earlierBeside: true, earlierBelow: false });
  });
  it("once open with tickets, both finished seasons move below; with no earlier vault nothing of it shows (as before)", () => {
    expect(rankedLayout({ open: true, tickets: 3, lastFinal: 0, earlier: 1 })).toEqual({ ticketButton: true, lastBeside: false, lastBelow: true, earlierBeside: false, earlierBelow: true });
    expect(rankedLayout({ open: true, tickets: 0, lastFinal: 4, earlier: 0 })).toEqual({ ticketButton: true, lastBeside: true, lastBelow: false, earlierBeside: false, earlierBelow: false });
  });
  it("the open season's clock is unchanged", () => {
    expect(rankedClock(c.genesis + 100, c, 0, true)).toEqual({ label: "Time left", text: countdownText(c.firstLength - 100) });
  });
});

describe("the entry limit: the V2 vault after its Season 0 (seasonLastIndex 0, seasonNextOpensAt the V3 genesis)", () => {
  // the public V2 vault: Season 0 ends 13 Dec 2026 13:26:24 UTC; its Season 1 opens on chain right then
  const v2 = { genesis: 1_796_995_584, firstLength: 172_800, length: 86_400 };
  const end0 = v2.genesis + v2.firstLength; // 1797168384
  const opens = 1_797_170_400; // the V3 genesis, 13 Dec 2026 14:00 UTC
  const limited = { numberOffset: 0, lastIndex: 0, nextOpensAt: opens };
  it("the two keys: whole numbers only; absent or malformed keys mean no limit and an unknown opening", () => {
    expect(entryLimitFrom({ seasonLastIndex: 0, seasonNextOpensAt: opens })).toEqual({ lastIndex: 0, nextOpensAt: opens });
    expect(entryLimitFrom({})).toEqual({});
    expect(entryLimitFrom({ seasonLastIndex: -1, seasonNextOpensAt: 0 })).toEqual({});
    expect(entryLimitFrom({ seasonLastIndex: "0", seasonNextOpensAt: 1.5 })).toEqual({});
    const dep = { seasonVault: "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027", seasonFaucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7", seasonToken: "0x4E7B06D78965594eB5EF5414c357ca21E1554491", seasonDeployBlock: 12315876 };
    expect(seasonConfigFrom({ ...dep, seasonLastIndex: 0, seasonNextOpensAt: opens }, null, null)).toMatchObject({ vault: dep.seasonVault, lastIndex: 0, nextOpensAt: opens });
    // without the keys the config is exactly as before (no limit)
    const plain = seasonConfigFrom(dep, null, null)!;
    expect("lastIndex" in plain || "nextOpensAt" in plain).toBe(false);
    // an earlier vault never carries the limit; a dev trial can be given one
    expect(earlierConfig({ ...plain, lastIndex: 0, nextOpensAt: opens }, { vault: plain.vault, deployBlock: 1, numberOffset: 0 }).lastIndex).toBeUndefined();
    const t = { vault: "0x1111111111111111111111111111111111111111", faucet: dep.seasonFaucet, token: dep.seasonToken, deployBlock: 9 };
    expect(trialConfig(t, { lastIndex: 3, nextOpensAt: opens })).toMatchObject({ lastIndex: 3, nextOpensAt: opens });
  });
  it("before the limit: unchanged (Season 0 open, and before genesis nothing changes either)", () => {
    expect(seasonEntry(seasonAt(end0 - 1, v2), limited)).toEqual({ kind: "open" });
    expect(seasonEntry(seasonAt(v2.genesis - 10, v2), limited)).toEqual({ kind: "open" });
    // no limit at all: open in any season
    expect(seasonEntry(seasonAt(end0 + 10 * 86_400, v2), { numberOffset: 0 })).toEqual({ kind: "open" });
  });
  it("after the limit: closed for entry, the next season numbered last shown + 1, its opening time kept", () => {
    const at = seasonAt(end0, v2);
    expect(at).toEqual({ open: true, season: 1 });
    expect(seasonEntry(at, limited)).toEqual({ kind: "closed", last: 0, lastShown: 0, nextShown: 1, opensAt: opens });
    // without the opening time: unknown
    expect(seasonEntry(at, { numberOffset: 0, lastIndex: 0 })).toEqual({ kind: "closed", last: 0, lastShown: 0, nextShown: 1, opensAt: null });
    // shown numbers go through shownSeason (a vault numbered from 1: its index 2 is Season 3, the next Season 4)
    expect(seasonEntry({ open: true, season: 3 }, { numberOffset: 1, lastIndex: 2 })).toMatchObject({ last: 2, lastShown: shownSeason(2, 1), nextShown: 4 });
  });
  it("the headline after the limit: a countdown while the opening is ahead, 'soon' once it passed or when unknown", () => {
    const e = seasonEntry(seasonAt(end0 + 5, v2), limited);
    if (e.kind !== "closed") throw new Error("closed expected");
    const now = end0 + 5; // 13:26:29 UTC
    expect(nextSeasonClock(now, e.opensAt)).toEqual({ label: "Opens in", text: "33 min 31 s" });
    expect(closedEntryText(e, now)).toBe("Season 0 has ended. Season 1 opens on 13 Dec 2026, 14:00 UTC.");
    expect(nextSeasonClock(opens, e.opensAt)).toEqual({ label: "Opens", text: "soon" });
    expect(closedEntryText(e, opens + 1)).toBe("Season 0 has ended. Season 1 opens soon.");
    expect(nextSeasonClock(now, null)).toEqual({ label: "Opens", text: "soon" });
    expect(closedEntryText({ ...e, opensAt: null }, now)).toBe("Season 0 has ended. Season 1 opens soon.");
    expect(utcText(1_797_168_384)).toBe("13 Dec 2026, 13:26 UTC");
  });
  it("the screen after the limit: no ticket button; Season 0's live standings and prizes until it is closed, then its final table", () => {
    expect(closedLayout({ last: 0, lastFinal: null, earlier: 0 })).toEqual({ ticketButton: false, liveStandings: true, prizes: true, lastBeside: false, earlierBeside: false });
    expect(closedLayout({ last: 0, lastFinal: 0, earlier: 0 })).toEqual({ ticketButton: false, liveStandings: false, prizes: false, lastBeside: true, earlierBeside: false });
  });
  it("Nest and Setup lines: no open-season ticket line for a season that cannot be entered", () => {
    expect(enterableOpen({ season: 0 }, limited)).toEqual({ season: 0 });
    expect(enterableOpen({ season: 1 }, limited)).toBeNull();
    expect(enterableOpen({ season: 7 }, {})).toEqual({ season: 7 });
    expect(enterableOpen(null, limited)).toBeNull();
  });
});

describe("Ranked: where the player names themself", () => {
  it("beside their own row while the standings show one", () => {
    expect(nameSpot({ standings: true, ownRow: true })).toBe("row");
  });
  it("in Your part while they have no row yet, or the standings are not on the page", () => {
    expect(nameSpot({ standings: true, ownRow: false })).toBe("panel");
    expect(nameSpot({ standings: false, ownRow: true })).toBe("panel");
    expect(nameSpot({ standings: false, ownRow: false })).toBe("panel");
  });
});
