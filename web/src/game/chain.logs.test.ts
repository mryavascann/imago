// The windowed log scan: a few hiccups spread over a long scan do not fail it (the count starts again after every
// window that is read), while a window that keeps failing still ends in an error.
import { describe, expect, it, vi } from "vitest";

const provider = { getBlockNumber: vi.fn(async () => 0), getLogs: vi.fn(async (_f?: unknown): Promise<unknown[]> => []) };
vi.mock("../chain/rpc", () => ({ withRead: (fn: (p: unknown) => unknown) => fn(provider), withLogRead: (fn: (p: unknown) => unknown) => fn(provider), noteOwnBlock: vi.fn() }));
vi.mock("../lib/time", async (orig) => ({ ...(await orig<typeof import("../lib/time")>()), sleep: async () => {} }));

const { getContractLogs, gameInterface } = await import("./chain");
const { GAME } = await import("./deployment");

describe("getContractLogs", () => {
  const FROM = 1_000_000;
  const WINDOWS = 6;

  it("one hiccup in each of six windows still reads the whole range", async () => {
    provider.getBlockNumber.mockResolvedValue(FROM + WINDOWS * 50_000 - 1);
    const seen = new Set<number>();
    provider.getLogs.mockImplementation(async (f: unknown) => {
      const from = (f as { fromBlock: number }).fromBlock;
      if (!seen.has(from)) {
        seen.add(from);
        throw new Error("socket hang up");
      }
      return [];
    });
    await expect(getContractLogs(GAME, gameInterface, "BattleFought", [null, 1], FROM)).resolves.toEqual([]);
    expect(seen.size).toBe(WINDOWS);
  });

  it("a window that keeps failing still fails the scan", async () => {
    provider.getBlockNumber.mockResolvedValue(FROM + 10);
    provider.getLogs.mockImplementation(async () => {
      throw new Error("socket hang up");
    });
    await expect(getContractLogs(GAME, gameInterface, "BattleFought", [null, 1], FROM)).rejects.toThrow(/socket hang up/);
  });
});
