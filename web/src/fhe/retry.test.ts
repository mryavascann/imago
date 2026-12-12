import { describe, expect, it, vi } from "vitest";
import { classifyError, DecryptTimeoutError, NotEntitledError, UserRejectedError } from "./errors";
import { nextDelayMs, withDecryptRetry } from "./retry";

/** Fake clock: sleep advances time instantly. */
function fakeTime() {
  let t = 0;
  const sleeps: number[] = [];
  return {
    clock: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
    tick: (ms: number) => (t += ms),
  };
}

const sdkError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("classifyError", () => {
  it("recognises the not-entitled family the SDK marks non-retryable", () => {
    expect(classifyError(sdkError("NOT_ENTITLED", "x"))).toBe("not-entitled");
    expect(classifyError(new Error("Handle 0xab is not allowed for public decryption"))).toBe("not-entitled");
    expect(classifyError(new Error("Dapp contract 0x12 is not authorized to user decrypt handle"))).toBe("not-entitled");
  });
  it("recognises wallet rejections", () => {
    expect(classifyError(sdkError("SIGNING_REJECTED", "no"))).toBe("rejected");
    expect(classifyError(Object.assign(new Error("user rejected"), { code: 4001 }))).toBe("rejected");
    expect(classifyError(sdkError("ACTION_REJECTED", "user rejected action"))).toBe("rejected");
  });
  it("recognises a wallet that failed to sign (never asked again on its own)", () => {
    const refused = sdkError("SIGNING_FAILED", 'grantPermit: could not coalesce error (error={ "code": -32603 }, payload={ "method": "eth_signTypedData_v4" })');
    expect(classifyError(refused)).toBe("wallet");
    // the same SDK code for a node that failed while the request was being built: the wallet was not involved
    expect(classifyError(sdkError("SIGNING_FAILED", "grantPermit: HTTP request failed. 429"))).toBe("transient");
    expect(classifyError(sdkError("WALLET_NOT_CONNECTED", "Cannot decryptValues without a connected wallet account."))).toBe("no-wallet");
  });
  it("finds codes in the cause chain", () => {
    const err = new Error("wrapper", { cause: sdkError("NOT_ENTITLED", "inner") });
    expect(classifyError(err)).toBe("not-entitled");
  });
});

describe("withDecryptRetry", () => {
  it("retries not-entitled errors every ~1 s until success", async () => {
    const ft = fakeTime();
    let calls = 0;
    const res = await withDecryptRetry(
      async () => {
        calls++;
        if (calls < 4) throw sdkError("NOT_ENTITLED", "not entitled yet");
        return 42;
      },
      { clock: ft.clock, sleep: ft.sleep },
    );
    expect(res.value).toBe(42);
    expect(res.attempts).toBe(4);
    expect(ft.sleeps).toEqual([1000, 1000, 1000]);
  });

  it("never uses exponential gaps: 1 s for the first 15 s, then 1.5 s", () => {
    const o = { fastIntervalMs: 1000, fastPhaseMs: 15_000, slowIntervalMs: 1500 };
    expect(nextDelayMs(0, o)).toBe(1000);
    expect(nextDelayMs(14_999, o)).toBe(1000);
    expect(nextDelayMs(15_000, o)).toBe(1500);
    expect(nextDelayMs(80_000, o)).toBe(1500);
  });

  it("gives up after ~90 s with a distinct not-entitled outcome", async () => {
    const ft = fakeTime();
    const p = withDecryptRetry(
      async () => {
        throw sdkError("NOT_ENTITLED", "still not entitled");
      },
      { clock: ft.clock, sleep: ft.sleep },
    );
    await expect(p).rejects.toBeInstanceOf(NotEntitledError);
    expect(ft.clock()).toBeLessThanOrEqual(90_000);
    expect(ft.clock()).toBeGreaterThan(85_000);
    expect(ft.sleeps.length).toBeGreaterThan(55);
  });

  it("gives up with a timeout error for other failures", async () => {
    const ft = fakeTime();
    const p = withDecryptRetry(
      async () => {
        throw new Error("relayer 503");
      },
      { clock: ft.clock, sleep: ft.sleep, timeoutMs: 10_000 },
    );
    await expect(p).rejects.toBeInstanceOf(DecryptTimeoutError);
  });

  it("does not retry a wallet rejection", async () => {
    const ft = fakeTime();
    let calls = 0;
    const p = withDecryptRetry(
      async () => {
        calls++;
        throw sdkError("SIGNING_REJECTED", "User rejected the request.");
      },
      { clock: ft.clock, sleep: ft.sleep },
    );
    await expect(p).rejects.toBeInstanceOf(UserRejectedError);
    expect(calls).toBe(1);
  });

  it("does not retry what only the wallet can fix: a failed signature, no account", async () => {
    for (const [code, message, kind] of [
      ["SIGNING_FAILED", "could not coalesce error (eth_signTypedData_v4)", "wallet"],
      ["WALLET_NOT_CONNECTED", "Cannot decryptValues without a connected wallet account.", "no-wallet"],
    ] as const) {
      const ft = fakeTime();
      const fn = vi.fn(async () => {
        throw sdkError(code, message);
      });
      await expect(withDecryptRetry(fn, { clock: ft.clock, sleep: ft.sleep })).rejects.toMatchObject({ kind });
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });
});
