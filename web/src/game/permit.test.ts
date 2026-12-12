// The signature step of a battle's own signs: one wallet request, said plainly, never repeated on its own.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Grant = { resolve: () => void; reject: (e: unknown) => void };
const grants: Grant[] = [];
let has = false;
let listener: (() => void) | null = null;
/** Does the mocked grant reach the wallet (a window), or fail before it (a node)? */
let reachesWallet = true;
const grantPermit = vi.fn(
  () =>
    new Promise<void>((resolve, reject) => {
      if (reachesWallet) listener?.();
      grants.push({ resolve: () => ((has = true), resolve()), reject });
    }),
);
vi.mock("../fhe/api", () => ({
  checkPermit: vi.fn(async () => has),
  grantPermit: (...a: unknown[]) => grantPermit(...(a as [])),
  onSignatureAsked: (_e: unknown, fn: () => void) => {
    listener = fn;
    return () => (listener = null);
  },
}));

const { ensurePermit, askPermitAgain, askPermitEarly, resetPermit, permitStore } = await import("./permit");

const wallet = (n = 1) => ({ ethereum: { request: vi.fn() }, account: `0x000000000000000000000000000000000000000${n}` as `0x${string}`, chainId: 11155111 });
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const signing = (message: string, code?: number) =>
  Object.assign(new Error(`grantPermit: could not coalesce error (payload={ "method": "eth_signTypedData_v4" }) ${message}`), {
    code: "SIGNING_FAILED",
    cause: { code: "UNKNOWN_ERROR", error: { code } , message },
  });

describe("ensurePermit", () => {
  beforeEach(() => {
    vi.useRealTimers();
    grants.length = 0;
    grantPermit.mockClear();
    has = false;
    reachesWallet = true;
    resetPermit();
  });

  it("a permit in this browser: no wallet request, never 'asking'", async () => {
    has = true;
    await expect(ensurePermit(wallet())).resolves.toBe(true);
    expect(grantPermit).not.toHaveBeenCalled();
    expect(permitStore.get().phase).toBe("done");
  });

  it("none: 'asking' only once the wallet has been asked; callers share the one request", async () => {
    const w = wallet();
    const a = ensurePermit(w);
    const b = ensurePermit(w);
    expect(permitStore.get().phase).toBe("checking");
    await flush();
    expect(permitStore.get().phase).toBe("asking");
    expect(grantPermit).toHaveBeenCalledTimes(1);
    grants[0]!.resolve();
    await expect(a).resolves.toBe(true);
    await expect(b).resolves.toBe(true);
    expect(permitStore.get().phase).toBe("done");
  });

  it("asked early and declined: the Arena shows it instead of opening a second window", async () => {
    const w = wallet();
    askPermitEarly(w);
    await flush();
    grants[0]!.reject(Object.assign(new Error("user rejected action"), { code: "SIGNING_REJECTED" }));
    await flush();
    expect(permitStore.get().phase).toBe("failed");
    await expect(ensurePermit(w)).rejects.toMatchObject({ kind: "rejected" });
    expect(grantPermit).toHaveBeenCalledTimes(1);
    // the player's own "Ask again" starts over
    resetPermit();
    void ensurePermit(w).catch(() => {});
    await flush();
    expect(grantPermit).toHaveBeenCalledTimes(2);
  });

  it("a wallet that refuses outright is asked once, not every second (Phantom: -32603)", async () => {
    const p = ensurePermit(wallet());
    await flush();
    grants[0]!.reject(signing("Internal error.", -32603));
    await expect(p).rejects.toMatchObject({ kind: "wallet" });
    expect(grantPermit).toHaveBeenCalledTimes(1);
  });

  it("'another request is open' (-32002): waits for the wallet and asks again by itself, a few times", async () => {
    vi.useFakeTimers();
    const p = ensurePermit(wallet());
    await vi.advanceTimersByTimeAsync(0);
    grants[0]!.reject(signing("Requested resource not available.", -32002));
    await vi.advanceTimersByTimeAsync(2_100);
    expect(grantPermit).toHaveBeenCalledTimes(2);
    grants[1]!.resolve();
    await vi.advanceTimersByTimeAsync(0);
    await expect(p).resolves.toBe(true);
  });

  it("a failure before the wallet was asked (a node) is tried again without a wallet window", async () => {
    vi.useFakeTimers();
    reachesWallet = false;
    const p = ensurePermit(wallet());
    await vi.advanceTimersByTimeAsync(0);
    expect(permitStore.get().phase).toBe("checking");
    grants[0]!.reject(new Error("HTTP request failed: 429"));
    reachesWallet = true;
    await vi.advanceTimersByTimeAsync(2_100);
    grants[1]!.resolve();
    await vi.advanceTimersByTimeAsync(0);
    await expect(p).resolves.toBe(true);
  });

  it("'Ask again' while the first request never shows: either answer opens the battle", async () => {
    const w = wallet();
    const p = ensurePermit(w);
    await flush();
    const { askedAt } = permitStore.get();
    askPermitAgain(w);
    await flush();
    expect(permitStore.get().askedAt).toBe(askedAt); // the wait is counted from the first request
    expect(grantPermit).toHaveBeenCalledTimes(2);
    // the second one is refused as a duplicate: the first is still open, so nothing fails
    grants[1]!.reject(signing("Requested resource not available.", -32002));
    await flush();
    expect(permitStore.get().phase).toBe("asking");
    grants[0]!.resolve();
    await expect(p).resolves.toBe(true);
  });

  it("another account starts its own request", async () => {
    void ensurePermit(wallet(1)).catch(() => {});
    await flush();
    void ensurePermit(wallet(2)).catch(() => {});
    await flush();
    expect(grantPermit).toHaveBeenCalledTimes(2);
    grants[0]!.reject(new Error("user rejected"));
    await flush();
    expect(permitStore.get().phase).toBe("asking"); // the old account's answer does not touch the new one's state
  });
});
