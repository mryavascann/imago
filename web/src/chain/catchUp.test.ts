// A node behind the chain, right after the player's own transaction or funding: the failure is retried quietly on the
// next node for a bounded time; real errors and errors with no recent own transaction surface as before.
import { describe, expect, it } from "vitest";
import {
  BUDGET_MS,
  FUNDED_WINDOW_MS,
  OWN_TX_WINDOW_MS,
  TRANSIENT_BUDGET_MS,
  behindKind,
  catchUpOpen,
  createCatchUp,
  createLimiter,
  isTransient,
  noteFunded,
  noteOwnBlock,
  retryBehind,
  retryTransient,
} from "./catchUp";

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

// ---- rate limiting: the error shapes ethers 6.17 produced from the bodies the three configured RPCs returned in a
// burst (2026-12-11): tenderly HTTP 429 {"error":{"code":-32005,"message":"rate limit exceeded"}}; 1rpc HTTP 200
// {"error":{"code":-32001,"message":"You've reached the usage limit for your current plan…"},"id":null}; the same
// error with a matching id; a bare 429.
const limited = {
  http429: () => Object.assign(new Error('exceeded maximum retry limit (request={ }, response={ }, error=null, info={ "requestUrl": "https://sepolia.gateway.tenderly.co" })'), { code: "SERVER_ERROR", shortMessage: "exceeded maximum retry limit", info: { responseStatus: "599 CLIENT ESCALATED SERVER ERROR (429 Too Many Requests; exceeded maximum retry limit)", responseBody: '{"id":1,"jsonrpc":"2.0","error":{"code":-32005,"message":"rate limit exceeded"}}' } }),
  usageNoId: () => Object.assign(new Error('missing response for request (value=[ { "error": { "code": -32001, "message": "You\'ve reached the usage limit for your current plan." }, "id": null } ])'), { code: "BAD_DATA", shortMessage: "missing response for request" }),
  coalesce: () => Object.assign(new Error('could not coalesce error (error={ "code": -32005, "message": "rate limit exceeded" }, payload={ "id": 1 })'), { code: "UNKNOWN_ERROR", shortMessage: "could not coalesce error", error: { code: -32005, message: "rate limit exceeded" } }),
  callLimited: () => Object.assign(new Error('missing revert data (action="call", data=null, reason=null)'), { code: "CALL_EXCEPTION", shortMessage: "missing revert data", data: null, info: { error: { code: -32001, message: "You've reached the usage limit for your current plan." } } }),
  capacity: () => Object.assign(new Error("could not coalesce error"), { code: "UNKNOWN_ERROR", error: { code: -32029, message: "request exceeds capacity" } }),
};

describe("rate limiting is always transient", () => {
  it("recognises every captured shape, and nothing genuine", () => {
    for (const make of Object.values(limited)) expect(isTransient(make())).toBe(true);
    expect(isTransient(new Error("timeout"))).toBe(true);
    // a request still on its way through an RPC the app has just left
    expect(isTransient(Object.assign(new Error("provider destroyed; cancelled request"), { code: "UNSUPPORTED_OPERATION" }))).toBe(true);
    expect(isTransient(Object.assign(new Error("server response 503"), { code: "SERVER_ERROR" }))).toBe(true);
    expect(isTransient(customError())).toBe(false);
    expect(isTransient(bareRevert())).toBe(false);
    expect(isTransient(noFunds())).toBe(false);
    expect(isTransient(Object.assign(new Error("user rejected"), { code: "ACTION_REJECTED" }))).toBe(false);
    // a genuine require(false) answer, as the nodes return it
    expect(isTransient(Object.assign(new Error("execution reverted (no data present; likely require(false) occurred"), { code: "CALL_EXCEPTION", info: { error: { code: 3, message: "execution reverted", data: "0x" } } }))).toBe(false);
    // and a rate-limited call is never read as a node behind
    expect(behindKind(limited.callLimited())).toBeNull();
  });

  /** A fake RPC list: node i answers `limited` until its clock reaches freeAt[i]. */
  function limitedList(freeAt: number[], make: () => Error = limited.http429) {
    let current = 0;
    let clock = 0;
    const asked: number[] = [];
    return {
      op: async () => {
        asked.push(current);
        if (clock < freeAt[current]!) throw make();
        return `node ${current}`;
      },
      rotate: () => void (current = (current + 1) % freeAt.length),
      sleep: async (ms: number) => void (clock += ms),
      now: () => clock,
      asked,
      elapsed: () => clock,
    };
  }

  it("limited first RPC, second answers: moves on at once (no wait)", async () => {
    const r = limitedList([Infinity, 0, 0], limited.coalesce);
    expect(await retryTransient(r.op, { rotate: r.rotate, sleep: r.sleep, now: r.now, rpcCount: 3 })).toBe("node 1");
    expect(r.elapsed()).toBe(0);
  });

  it("all limited, free after a few seconds: backs off and succeeds within the budget", async () => {
    const r = limitedList([5_000, 6_000, 7_000], limited.usageNoId);
    expect(await retryTransient(r.op, { rotate: r.rotate, sleep: r.sleep, now: r.now, rpcCount: 3 })).toMatch(/^node /);
    expect(r.elapsed()).toBeGreaterThanOrEqual(5_000);
    expect(r.elapsed()).toBeLessThanOrEqual(TRANSIENT_BUDGET_MS);
  });

  it("limited forever: fails after the budget with the last error", async () => {
    const r = limitedList([Infinity, Infinity, Infinity], limited.http429);
    await expect(retryTransient(r.op, { rotate: r.rotate, sleep: r.sleep, now: r.now, rpcCount: 3 })).rejects.toThrow("exceeded maximum retry limit");
    expect(r.elapsed()).toBeGreaterThan(TRANSIENT_BUDGET_MS / 2);
    expect(r.elapsed()).toBeLessThanOrEqual(TRANSIENT_BUDGET_MS);
  });

  it("a genuine revert is not retried", async () => {
    let calls = 0;
    const op = async () => {
      calls++;
      throw customError();
    };
    await expect(retryTransient(op, { rotate: () => undefined, sleep: async () => undefined, now: () => 0, rpcCount: 3 })).rejects.toThrow("custom error");
    expect(calls).toBe(1);
  });

  it("the concurrency cap holds (no more than 4 requests in flight)", async () => {
    const run = createLimiter(4);
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 42 }, (_, i) =>
      run(async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((ok) => setTimeout(ok, 1 + (i % 3)));
        active--;
        return i;
      }),
    );
    expect(await Promise.all(tasks)).toEqual(Array.from({ length: 42 }, (_, i) => i));
    expect(peak).toBe(4);
    // a failing task frees its slot
    await expect(run(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await run(async () => "after")).toBe("after");
  });
});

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
