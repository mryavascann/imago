// The saved copy of the game's events as a last resort: the RPC is asked first, exactly as before; only when its scan
// fails is the old part of the range taken from the copy and the rest (recent blocks) read from the chain. After such
// a failure the next scans go straight to "copy + rest" for a minute. The copy's use is recorded for the screens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const provider = { getBlockNumber: vi.fn(async () => 0), getLogs: vi.fn(async (_f?: unknown): Promise<unknown[]> => []) };
vi.mock("../chain/rpc", () => ({ withRead: (fn: (p: unknown) => unknown) => fn(provider), withLogRead: (fn: (p: unknown) => unknown) => fn(provider), noteOwnBlock: vi.fn() }));
vi.mock("../lib/time", async (orig) => ({ ...(await orig<typeof import("../lib/time")>()), sleep: async () => {} }));

const { getContractLogs, gameInterface } = await import("./chain");
const { GAME, DEPLOYMENT } = await import("./deployment");
const { scanWatchEvents } = await import("./watchData");
const { logCopyUsed, resetLogCopyForTests, PREFER_COPY_MS } = await import("../chain/logSnapshot");

const DEPLOY = DEPLOYMENT.deployBlock;
const COPY_TO = DEPLOY + 20_000;
const HEAD = COPY_TO + 300;
const pruned = Object.assign(new Error("could not coalesce error"), { error: { code: 4444, message: "pruned history unavailable" } });

function fought(battleId: number, challenger: number, blockNumber: number, index = 0) {
  const ev = gameInterface.getEvent("BattleFought")!;
  const { topics, data } = gameInterface.encodeEventLog(ev, [battleId, challenger, 99, 1, 0, 0, false, false]);
  return { blockNumber, index, transactionHash: `0x${String(blockNumber * 10 + index).padStart(64, "0")}`, topics, data };
}

// the copy: battles 1 and 2 of challenger 7, battle 3 of challenger 8
const copy = {
  v: 1,
  chainId: 11155111,
  generatedAt: "2026-12-11T00:00:00.000Z",
  contracts: { [GAME.toLowerCase()]: { fromBlock: DEPLOY, toBlock: COPY_TO, logs: [fought(1, 7, DEPLOY + 10), fought(2, 7, DEPLOY + 500), fought(3, 8, COPY_TO)] } },
};
const fetchCopy = vi.fn(async () => new Response(JSON.stringify(copy)));
vi.stubGlobal("fetch", fetchCopy);

/** A pruning node: refuses any range that starts at or before the copy's end; serves the recent blocks. */
function pruningNode(recent: unknown[] = []) {
  provider.getLogs.mockImplementation(async (f: unknown) => {
    const from = (f as { fromBlock: number }).fromBlock;
    if (from <= COPY_TO) throw pruned;
    return recent;
  });
}

let now = 1_000_000;
beforeEach(() => {
  resetLogCopyForTests();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  provider.getBlockNumber.mockResolvedValue(HEAD);
  globalThis.localStorage?.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("getContractLogs with the saved copy", () => {
  it("the RPC answers: the copy is not read and not recorded", async () => {
    provider.getLogs.mockResolvedValue([]);
    await expect(getContractLogs(GAME, gameInterface, "BattleFought", [null, 7], DEPLOY)).resolves.toEqual([]);
    expect(logCopyUsed.get()).toBeNull();
  });

  it("the history fails: the copy's matching logs up to its end, then the rest from the chain", async () => {
    const recent = fought(4, 7, COPY_TO + 100);
    pruningNode([{ ...recent, index: recent.index }]);
    const logs = await getContractLogs(GAME, gameInterface, "BattleFought", [null, 7], DEPLOY);
    expect(logs.map((l) => Number(l.args.battleId))).toEqual([1, 2, 4]);
    expect(logs[0]!.blockNumber).toBe(DEPLOY + 10);
    // the rest is asked from the block after the copy's end
    const lastAsk = provider.getLogs.mock.calls.at(-1)![0] as { fromBlock: number };
    expect(lastAsk.fromBlock).toBe(COPY_TO + 1);
    expect(logCopyUsed.get()).toEqual({ toBlock: COPY_TO, uses: 1 });
  });

  it("only the range from the requested start is taken from the copy", async () => {
    pruningNode();
    const logs = await getContractLogs(GAME, gameInterface, "BattleFought", [null, 7], DEPLOY + 100);
    expect(logs.map((l) => Number(l.args.battleId))).toEqual([2]);
  });

  it("if the rest fails too, the scan fails as before", async () => {
    provider.getLogs.mockRejectedValue(pruned);
    await expect(getContractLogs(GAME, gameInterface, "BattleFought", [null, 7], DEPLOY)).rejects.toThrow();
    expect(logCopyUsed.get()).toBeNull();
  });

  it("a start the copy does not cover fails as before", async () => {
    provider.getLogs.mockRejectedValue(pruned);
    await expect(getContractLogs(GAME, gameInterface, "BattleFought", [null, 7], COPY_TO + 1)).rejects.toThrow();
  });

  it("after one failure the next scans skip the RPC-only try for a minute, then try it again", async () => {
    pruningNode();
    await getContractLogs(GAME, gameInterface, "BattleFought", [null, 7], DEPLOY);
    const asks = () => provider.getLogs.mock.calls.length;
    let before = asks();
    await getContractLogs(GAME, gameInterface, "BattleFought", [null, 8], DEPLOY);
    // one request: the rest after the copy
    expect(asks() - before).toBe(1);
    expect(logCopyUsed.get()?.uses).toBe(2);
    now += PREFER_COPY_MS + 1;
    before = asks();
    await getContractLogs(GAME, gameInterface, "BattleFought", [null, 8], DEPLOY);
    expect(asks() - before).toBeGreaterThan(1);
  });
});

describe("scanWatchEvents with the saved copy", () => {
  it("the RPC answers: no copy", async () => {
    provider.getLogs.mockResolvedValue([]);
    const r = await scanWatchEvents();
    expect(r.copyTo).toBeNull();
  });

  it("the history fails: events from the copy and the recent blocks, marked as read from the copy", async () => {
    pruningNode([fought(5, 9, COPY_TO + 200)]);
    const r = await scanWatchEvents();
    expect(r.events.map((e) => Number(e.args.battleId))).toEqual([1, 2, 3, 5]);
    expect(r.copyTo).toBe(COPY_TO);
    expect(r.head).toBe(HEAD);
  });
});
