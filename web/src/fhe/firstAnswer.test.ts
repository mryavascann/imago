// A request that hangs must not cost a whole timeout: another one starts, and the first good answer wins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DECRYPT_REPEAT_MS } from "../config";
import { firstAnswer } from "./firstAnswer";

const opts = { everyMs: 18_000, timeoutMs: 45_000, label: "Request" };
const never = () => new Promise<never>(() => {});

describe("firstAnswer", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("an answer in time: one request only", async () => {
    const start = vi.fn(() => new Promise<string>((r) => setTimeout(() => r("a"), 15_600)));
    const p = firstAnswer(start, opts);
    await vi.advanceTimersByTimeAsync(16_000);
    await expect(p).resolves.toBe("a");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("the first request hangs: the second answers about 3 s after it starts, and the hung one is aborted", async () => {
    const signals: AbortSignal[] = [];
    const start = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return signals.length === 1 ? never() : new Promise<string>((r) => setTimeout(() => r("b"), 3_000));
    });
    let got: unknown;
    void firstAnswer(start, opts).then((v) => (got = v));
    await vi.advanceTimersByTimeAsync(21_100);
    expect(got).toBe("b");
    expect(start).toHaveBeenCalledTimes(2);
    expect(signals[0]!.aborted).toBe(true);
  });

  it("the slow first request still wins when it answers first", async () => {
    let n = 0;
    const p = firstAnswer(() => (++n === 1 ? new Promise<string>((r) => setTimeout(() => r("first"), 19_000)) : never()), opts);
    await vi.advanceTimersByTimeAsync(19_100);
    await expect(p).resolves.toBe("first");
  });

  it("a failure ends it at once (the retry policy asks again)", async () => {
    const p = firstAnswer(async () => Promise.reject(new Error("not allowed for public decryption")), opts);
    await expect(p).rejects.toThrow("not allowed");
  });

  it("nothing ever answers: a timeout error, every request aborted, none started later", async () => {
    const signals: AbortSignal[] = [];
    const start = vi.fn((s: AbortSignal) => (signals.push(s), never()));
    const p = firstAnswer(start, opts);
    const seen = expect(p).rejects.toThrow("Request timeout after 45000 ms");
    await vi.advanceTimersByTimeAsync(45_000);
    await seen;
    expect(start).toHaveBeenCalledTimes(3); // at 0, 18 and 36 s
    expect(signals.every((s) => s.aborted)).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(start).toHaveBeenCalledTimes(3);
  });

  it("the caller's abort stops it", async () => {
    const ctl = new AbortController();
    const p = firstAnswer(never, { ...opts, signal: ctl.signal });
    const seen = expect(p).rejects.toThrow("gone");
    ctl.abort(new Error("gone"));
    await seen;
  });

  it("waits longer than a healthy fresh battle needs (measured: up to 15.6 s)", () => {
    expect(DECRYPT_REPEAT_MS).toBeGreaterThan(15_600);
    expect(DECRYPT_REPEAT_MS).toBeLessThanOrEqual(20_000);
  });
});
