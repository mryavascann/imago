// The season clock follows the latest block's timestamp (the vault's clock), whichever way the device's clock is off.
import { afterEach, describe, expect, it, vi } from "vitest";

let blockTime = 0;
vi.mock("../../chain/rpc", () => ({ withRead: (fn: (p: unknown) => unknown) => fn({ getBlock: async () => ({ timestamp: blockTime }) }) }));
vi.mock("../chain", () => ({ readContract: vi.fn() }));

const { chainNow, syncChainClock } = await import("./chain");

describe("the season clock", () => {
  afterEach(() => void vi.useRealTimers());

  it("a device clock ahead of the chain: chainNow follows the latest block", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000 * 1000);
    blockTime = 1_000_000 - 30;
    expect(await syncChainClock()).toBe(1_000_000 - 30);
    vi.advanceTimersByTime(10_000);
    expect(chainNow()).toBe(1_000_000 - 20);
  });

  it("a device clock BEHIND the chain: chainNow still follows the latest block (not the device)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000 * 1000);
    blockTime = 1_000_000 + 600;
    expect(await syncChainClock()).toBe(1_000_000 + 600);
    vi.advanceTimersByTime(5_000);
    expect(chainNow()).toBe(1_000_000 + 605);
  });
});
