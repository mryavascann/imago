// A node behind the chain, right after the player's own transaction or funding: the failure is retried quietly on the
// next node for a bounded time; real errors and errors with no recent own transaction surface as before.
import { describe, expect, it } from "vitest";
import { BUDGET_MS, FUNDED_WINDOW_MS, OWN_TX_WINDOW_MS, behindKind, catchUpOpen, createCatchUp, noteFunded, noteOwnBlock, retryBehind } from "./catchUp";

const bareRevert = () => Object.assign(new Error('missing revert data (action="call", data=null, reason=null, ...)'), { code: "CALL_EXCEPTION", data: null });
const emptyResult = () => Object.assign(new Error('could not decode result data (value="0x", ...)'), { code: "BAD_DATA", value: "0x" });
const customError = () => Object.assign(new Error("execution reverted (unknown custom error)"), { code: "CALL_EXCEPTION", data: "0x5c5bc1a6" });
const noFunds = () => Object.assign(new Error("insufficient funds for gas * price + value: balance 0"), { code: "INSUFFICIENT_FUNDS" });
const nonceLow = () => Object.assign(new Error("nonce too low: next nonce 3, tx nonce 2"), { code: "NONCE_EXPIRED" });

/** A fake RPC list: node i answers with `stale(i)` until its clock reaches freshAt[i], then `value`. */
function rpcList(freshAt: number[], stale: () => Error, value = "ok") {
  let current = 0;
  let clock = 1_000_000;
  const start = clock;
  const asked: number[] = [];
  return {
    op: async () => {
      asked.push(current);
      if (clock - start < freshAt[current]!) throw stale();
      return `${value} from node ${current}`;
    },
    rotate: () => void (current = (current + 1) % freshAt.length),
    sleep: async (ms: number) => void (clock += ms),
    now: () => clock,
    asked,
    elapsed: () => clock - start,
  };
}

describe("what counts as 'behind'", () => {
  it("classifies the lag signatures and nothing else", () => {
    expect(behindKind(bareRevert())).toBe("stale-state");
    expect(behindKind(emptyResult())).toBe("stale-state");
    expect(behindKind(noFunds())).toBe("funds");
    // too low: the nonce is used (never a lag; the wallet checks its own transaction and signs again)
    expect(behindKind(nonceLow())).toBeNull();
    expect(behindKind(Object.assign(new Error("nonce too high: tx nonce 5, next nonce 4"), {}))).toBe("nonce");
    expect(behindKind(customError())).toBeNull();
    expect(behindKind(new Error("user rejected"))).toBeNull();
    expect(behindKind(new Error("timeout"))).toBeNull();
  });

  it("opens after an own receipt (stale state, nonce) or a fresh funding (funds), and closes again", () => {
    const s = createCatchUp();
    expect(catchUpOpen(s, "stale-state", 0)).toBe(false);
    expect(catchUpOpen(s, "funds", 0)).toBe(false);
    noteOwnBlock(s, 700, 1_000);
    expect(catchUpOpen(s, "stale-state", 1_000 + OWN_TX_WINDOW_MS - 1)).toBe(true);
    expect(catchUpOpen(s, "nonce", 1_000 + OWN_TX_WINDOW_MS - 1)).toBe(true);
    expect(catchUpOpen(s, "funds", 1_000)).toBe(false);
    expect(catchUpOpen(s, "stale-state", 1_000 + OWN_TX_WINDOW_MS)).toBe(false);
    noteFunded(s, 5_000);
    expect(catchUpOpen(s, "funds", 5_000 + FUNDED_WINDOW_MS - 1)).toBe(true);
    expect(catchUpOpen(s, "funds", 5_000 + FUNDED_WINDOW_MS)).toBe(false);
    expect(s.block).toBe(700);
  });
});

describe("retryBehind", () => {
  const open = () => {
    const s = createCatchUp();
    noteOwnBlock(s, 700, 1_000_000);
    noteFunded(s, 1_000_000);
    return s;
  };

  it("stale node first, fresh node second: answers from the second, quietly", async () => {
    const r = rpcList([Infinity, 0], bareRevert);
    expect(await retryBehind(r.op, { state: open(), rotate: r.rotate, sleep: r.sleep, now: r.now })).toBe("ok from node 1");
    expect(r.asked).toEqual([0, 1]);
  });

  it("right after funding, 'insufficient funds' from a node that has not seen the drip is retried (same request)", async () => {
    const r = rpcList([Infinity, 6_000, Infinity], noFunds, "0xhash");
    const sent: string[] = [];
    const op = async () => {
      sent.push("0xSIGNED");
      return r.op();
    };
    expect(await retryBehind(op, { state: open(), rotate: r.rotate, sleep: r.sleep, now: r.now })).toBe("0xhash from node 1");
    expect(new Set(sent)).toEqual(new Set(["0xSIGNED"])); // re-broadcast unchanged
  });

  it("every node stale, then fresh after a few seconds: keeps trying within the budget", async () => {
    const r = rpcList([9_000, 8_000, 10_000], bareRevert);
    expect(await retryBehind(r.op, { state: open(), rotate: r.rotate, sleep: r.sleep, now: r.now })).toMatch(/^ok from node/);
    expect(r.elapsed()).toBeGreaterThanOrEqual(8_000);
    expect(r.elapsed()).toBeLessThan(BUDGET_MS);
  });

  it("a genuine error (a custom error with data, a rejection) is not retried", async () => {
    let calls = 0;
    const op = async () => {
      calls++;
      throw customError();
    };
    await expect(retryBehind(op, { state: open(), rotate: () => undefined, sleep: async () => undefined, now: () => 1_000_000 })).rejects.toThrow("custom error");
    expect(calls).toBe(1);
  });

  it("no recent own transaction or funding: the error surfaces at once, as today", async () => {
    const r = rpcList([Infinity, 0], bareRevert);
    await expect(retryBehind(r.op, { state: createCatchUp(), rotate: r.rotate, sleep: r.sleep, now: r.now })).rejects.toThrow("missing revert data");
    expect(r.asked).toEqual([0]);
  });

  it("the budget is bounded: a node list that never catches up fails after about 25 s with the last error", async () => {
    const r = rpcList([Infinity, Infinity], noFunds);
    await expect(retryBehind(r.op, { state: open(), rotate: r.rotate, sleep: r.sleep, now: r.now })).rejects.toThrow("insufficient funds");
    expect(r.elapsed()).toBeGreaterThanOrEqual(BUDGET_MS - 2_000);
    expect(r.elapsed()).toBeLessThanOrEqual(BUDGET_MS + 2_000);
  });
});
