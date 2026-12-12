// The owner's private decryption: one signature step, then requests that a hung one cannot hold up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const decryptPrivate = vi.fn();
const ensurePermit = vi.fn();
vi.mock("./permit", () => ({ ensurePermit: (...a: unknown[]) => ensurePermit(...a) }));
vi.mock("../fhe/api", () => ({
  decryptPrivate: (...a: unknown[]) => decryptPrivate(...a),
  decryptPublic: vi.fn(),
  decryptPublicClear: vi.fn(),
  pickClear: (r: Record<string, unknown>, h: string) => r[h],
}));

const { getOwnView } = await import("./decrypt");

const wallet = { ethereum: { request: vi.fn() }, account: "0x0000000000000000000000000000000000000001" as const, chainId: 11155111 };
const handles = { battleId: 1, shared: "0x01", ownChallenger: "0x02", ownDefender: "0x03" } as unknown as Parameters<typeof getOwnView>[1];
const never = () => new Promise(() => {});
const answer = { "0x01": 5n, "0x02": 7n };

describe("getOwnView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    decryptPrivate.mockReset();
    ensurePermit.mockReset().mockResolvedValue(true);
  });
  afterEach(() => void vi.useRealTimers());

  it("requests that never answer end in an error instead of an endless spinner", async () => {
    decryptPrivate.mockImplementation(never);
    let failed: unknown = null;
    getOwnView(wallet, handles, "challenger").catch((e) => void (failed = e));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(failed).toBeInstanceOf(Error);
  });

  it("the first request hangs: the view is there about 20 s later, not after a whole timeout", async () => {
    decryptPrivate.mockImplementationOnce(never).mockImplementation(() => new Promise((r) => setTimeout(() => r(answer), 3_000)));
    let view: unknown = null;
    void getOwnView(wallet, handles, "challenger").then((v) => void (view = v));
    await vi.advanceTimersByTimeAsync(22_000);
    expect(view).toMatchObject({ role: "challenger", shared: "5", own: 7 });
    expect(ensurePermit).toHaveBeenCalledTimes(1);
  });

  it("waits for the signature as long as it takes, and asks the network only after it", async () => {
    let signed: (v: boolean) => void = () => {};
    ensurePermit.mockImplementation(() => new Promise((r) => (signed = r)));
    decryptPrivate.mockResolvedValue(answer);
    let view: unknown = null;
    void getOwnView(wallet, handles, "challenger").then((v) => void (view = v));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(decryptPrivate).not.toHaveBeenCalled();
    signed(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(view).not.toBeNull();
  });

  it("a permit this browser could not keep: one request at a time, so a repeat can never open a second window", async () => {
    ensurePermit.mockResolvedValue(false);
    decryptPrivate.mockImplementation(never);
    void getOwnView(wallet, handles, "challenger").catch(() => {});
    await vi.advanceTimersByTimeAsync(100_000);
    expect(decryptPrivate).toHaveBeenCalledTimes(1);
  });

  it("a refused signature ends it at once, with nothing asked of the network", async () => {
    ensurePermit.mockRejectedValue(Object.assign(new Error("declined"), { kind: "rejected" }));
    await expect(getOwnView(wallet, handles, "challenger")).rejects.toThrow("declined");
    expect(decryptPrivate).not.toHaveBeenCalled();
  });
});
