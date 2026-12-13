// The site's saved copy of the game's events (public/history/sepolia-logs.json): a filter with eth_getLogs topic
// semantics over it, and a missing or broken file read as "no copy".
import { describe, expect, it, vi } from "vitest";
import { copyCovers, copyNote, createSnapshotLoader, parseSnapshot, snapshotLogs, type LogSnapshot } from "./logSnapshot";

const A = "0x00000000000000000000000000000000000000aa";
const T1 = `0x${"1".repeat(64)}`;
const T2 = `0x${"2".repeat(64)}`;
const X = `0x${"a".repeat(64)}`;
const Y = `0x${"b".repeat(64)}`;

const log = (blockNumber: number, index: number, topics: string[]) => ({ blockNumber, index, transactionHash: `0x${String(blockNumber).padStart(64, "0")}`, topics, data: "0x" });

const snap: LogSnapshot = {
  v: 1,
  chainId: 11155111,
  generatedAt: "2026-12-11T00:00:00.000Z",
  contracts: {
    [A]: {
      fromBlock: 100,
      toBlock: 200,
      logs: [log(100, 0, [T1, X]), log(150, 1, [T1, Y]), log(150, 2, [T2, X, Y]), log(200, 0, [T2])],
    },
  },
};

const blocks = (ls: { blockNumber: number; index: number }[]) => ls.map((l) => `${l.blockNumber}:${l.index}`);

describe("snapshotLogs", () => {
  it("matches topics position by position: null is any, an array is any of them", () => {
    expect(blocks(snapshotLogs(snap, { address: A, topics: [T1], fromBlock: 0, toBlock: 999 }))).toEqual(["100:0", "150:1"]);
    expect(blocks(snapshotLogs(snap, { address: A, topics: [null, X], fromBlock: 0, toBlock: 999 }))).toEqual(["100:0", "150:2"]);
    expect(blocks(snapshotLogs(snap, { address: A, topics: [[T1, T2], X], fromBlock: 0, toBlock: 999 }))).toEqual(["100:0", "150:2"]);
    expect(blocks(snapshotLogs(snap, { address: A, topics: [T2, null, Y], fromBlock: 0, toBlock: 999 }))).toEqual(["150:2"]);
    expect(blocks(snapshotLogs(snap, { address: A, topics: [], fromBlock: 0, toBlock: 999 }))).toHaveLength(4);
  });

  it("a filter topic past the log's own topics does not match", () => {
    expect(blocks(snapshotLogs(snap, { address: A, topics: [T2, X], fromBlock: 0, toBlock: 999 }))).toEqual(["150:2"]);
  });

  it("topics and the address compare without case", () => {
    expect(snapshotLogs(snap, { address: A.toUpperCase().replace("0X", "0x"), topics: [T1.toUpperCase().replace("0X", "0x")], fromBlock: 0, toBlock: 999 })).toHaveLength(2);
  });

  it("both range edges are included", () => {
    expect(blocks(snapshotLogs(snap, { address: A, topics: [], fromBlock: 100, toBlock: 150 }))).toEqual(["100:0", "150:1", "150:2"]);
    expect(blocks(snapshotLogs(snap, { address: A, topics: [], fromBlock: 101, toBlock: 200 }))).toEqual(["150:1", "150:2", "200:0"]);
    expect(snapshotLogs(snap, { address: A, topics: [], fromBlock: 151, toBlock: 199 })).toEqual([]);
  });

  it("an address not in the copy has no logs and no coverage", () => {
    expect(snapshotLogs(snap, { address: "0x00000000000000000000000000000000000000bb", topics: [], fromBlock: 0, toBlock: 999 })).toEqual([]);
    expect(copyCovers(snap, "0x00000000000000000000000000000000000000bb", 100)).toBeNull();
  });
});

describe("copyCovers", () => {
  it("the copy covers a start inside its range", () => {
    expect(copyCovers(snap, A, 100)).toEqual({ fromBlock: 100, toBlock: 200 });
    expect(copyCovers(snap, A, 200)).toEqual({ fromBlock: 100, toBlock: 200 });
    expect(copyCovers(snap, A, 99)).toBeNull();
    expect(copyCovers(snap, A, 201)).toBeNull();
    expect(copyCovers(null, A, 150)).toBeNull();
  });
});

describe("parseSnapshot", () => {
  it("accepts the file's shape", () => {
    expect(parseSnapshot(JSON.parse(JSON.stringify(snap)))).toEqual(snap);
  });

  it("anything malformed is no copy", () => {
    for (const bad of [null, "x", 1, {}, { ...snap, v: 2 }, { ...snap, contracts: null }, { ...snap, contracts: { [A]: { fromBlock: 1, toBlock: 2, logs: [{ blockNumber: "x" }] } } }])
      expect(parseSnapshot(bad)).toBeNull();
  });
});

describe("createSnapshotLoader", () => {
  it("fetches once and keeps the answer", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(snap)));
    const load = createSnapshotLoader("/history/x.json", f);
    expect(await load()).toEqual(snap);
    expect(await load()).toEqual(snap);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a missing file, a failed fetch or a broken body is no copy", async () => {
    expect(await createSnapshotLoader("/x", async () => new Response("not found", { status: 404 }))()).toBeNull();
    expect(await createSnapshotLoader("/x", async () => new Response("<!doctype html>"))()).toBeNull();
    expect(
      await createSnapshotLoader("/x", async () => {
        throw new Error("offline");
      })(),
    ).toBeNull();
  });
});

describe("copyNote", () => {
  it("writes the block in English digits, whatever the browser's language", () => {
    expect(copyNote(12_330_272)).toContain("up to block 12,330,272:");
  });
});
