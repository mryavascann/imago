// The owner's private decryption must end (in an error the screen can retry) when the relayer never answers.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../fhe/api", () => ({
  decryptPrivate: () => new Promise(() => {}), // never answers
  decryptPublic: vi.fn(),
  decryptPublicClear: vi.fn(),
  pickClear: vi.fn(),
}));

const { getOwnView } = await import("./decrypt");

describe("getOwnView", () => {
  afterEach(() => void vi.useRealTimers());

  it("a request that hangs ends in an error instead of an endless spinner", async () => {
    vi.useFakeTimers();
    const wallet = { ethereum: { request: vi.fn() }, account: "0x0000000000000000000000000000000000000001" as const, chainId: 11155111 };
    const handles = { battleId: 1, shared: "0x01", ownChallenger: "0x02", ownDefender: "0x03" } as unknown as Parameters<typeof getOwnView>[1];
    let failed: unknown = null;
    getOwnView(wallet, handles, "challenger").catch((e) => void (failed = e));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(failed).toBeInstanceOf(Error);
  });
});
