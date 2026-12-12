import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import artifact from "../../abi/ImagoGame.json";
import { rankHall } from "./hall";
import { parseWatchLog, statsFromLogs, walletCounts, type RawLog } from "./careerStats";
import { readStats, verifiedLine, walletsLine, type HistoryStats } from "./historyStats";
import { careersFromEvents } from "./watch";

const PUBLIC = fileURLToPath(new URL("../../../public/history/", import.meta.url));
const json = (f: string) => JSON.parse(readFileSync(PUBLIC + f, "utf8"));
const at = (o: Partial<HistoryStats>): HistoryStats => ({
  v: 1,
  toBlock: 100,
  generatedAt: "2026-12-12T12:00:00.000Z",
  careersFinished: 9,
  careersPublished: 6,
  careersVerifiable: 4,
  walletsPlayed: 31,
  walletsExcluded: 10,
  ...o,
});

describe("the wallets count", () => {
  it("says wallets (what the chain shows), as of the copy's day; never players or people", () => {
    expect(walletsLine(at({}))?.replace(/ /g, " ")).toBe("31 wallets played as of Dec 12");
    expect(walletsLine(at({ walletsPlayed: 1 }))?.replace(/ /g, " ")).toBe("1 wallet played as of Dec 12");
    expect(walletsLine(at({}))).not.toMatch(/player|people|live/i);
    expect(walletsLine(at({ walletsPlayed: 0 }))).toBeNull();
    expect(walletsLine(null)).toBeNull();
  });

  it("counts distinct owners of hatched eggs (seeds left out), minus the project's wallets", () => {
    const h = (owner: string, seed = false) => ({ name: "Hatched", args: { id: 1n, owner, mode: 1n, seed }, txHash: "0x", blockNumber: 1, logIndex: 0 });
    const events = [h("0xAa"), h("0xaa"), h("0xBb"), h("0xCc", true), h("0xDd"), { name: "BattleFought", args: { owner: "0xEe" }, txHash: "0x", blockNumber: 1, logIndex: 1 }];
    expect(walletCounts(events, ["0xBB", "0x99"])).toEqual({ walletsPlayed: 2, walletsExcluded: 1 });
    expect(walletCounts(events, [])).toEqual({ walletsPlayed: 3, walletsExcluded: 0 });
  });
});

describe("the verified-careers line", () => {
  it("says how many careers anyone can verify, as of the copy's day, never 'live'", () => {
    expect(verifiedLine(at({}))).toBe("4 careers anyone can verify from chain data, as of Dec 12");
    expect(verifiedLine(at({ careersVerifiable: 1, generatedAt: "2026-12-01T23:59:00Z" }))?.replace(/ /g, " ")).toBe("1 career anyone can verify from chain data, as of Dec 1");
    expect(verifiedLine(at({ careersVerifiable: 1234 }))).toMatch(/^1,234 careers /);
    expect(verifiedLine(at({}))).not.toMatch(/live/i);
  });

  it("shows nothing without a file or without a verifiable career", () => {
    expect(verifiedLine(null)).toBeNull();
    expect(verifiedLine(undefined)).toBeNull();
    expect(verifiedLine(at({ careersVerifiable: 0 }))).toBeNull();
  });

  it("reads only a well-formed file", () => {
    expect(readStats(at({}))).toEqual(at({}));
    expect(readStats(null)).toBeNull();
    expect(readStats("x")).toBeNull();
    expect(readStats({ ...at({}), v: 2 })).toBeNull();
    expect(readStats({ ...at({}), careersVerifiable: -1 })).toBeNull();
    expect(readStats({ ...at({}), careersVerifiable: "4" })).toBeNull();
    expect(readStats({ ...at({}), generatedAt: "soon" })).toBeNull();
    expect(readStats({ ...at({}), walletsPlayed: undefined })).toBeNull();
    expect(readStats({ ...at({}), walletsExcluded: 1.5 })).toBeNull();
  });
});

describe("the site's stats file (public/history/sepolia-stats.json)", () => {
  const iface = new Interface(artifact.abi);
  const copy = json("sepolia-logs.json") as { generatedAt: string; contracts: Record<string, { toBlock: number; logs: RawLog[] }> };
  const stats = readStats(json("sepolia-stats.json"));
  const game = Object.values(copy.contracts)[0]!;

  it("is well formed and belongs to the saved copy of the events (same block, same time)", () => {
    expect(stats).not.toBeNull();
    expect(stats!.toBlock).toBe(game.toBlock);
    expect(stats!.generatedAt).toBe(copy.generatedAt);
  });

  // it decodes and recomputes every finished career of the copy: seconds of work, more on a busy machine
  it("holds the Hall's own count for the copy's events: careers verified 6/6", { timeout: 60_000 }, () => {
    const careers = careersFromEvents(game.logs.map((l) => parseWatchLog(iface, l)).filter((e) => !!e));
    const hall = rankHall(careers).length;
    expect(stats!.careersVerifiable).toBe(hall);
    const project = JSON.parse(readFileSync(fileURLToPath(new URL("../../../../tools/e2e/project-wallets.json", import.meta.url)), "utf8")) as { wallets: { address: string }[] };
    expect(statsFromLogs(iface, game.logs, { toBlock: game.toBlock, generatedAt: copy.generatedAt }, project.wallets.map((w) => w.address))).toEqual(stats);
    expect(stats!.careersVerifiable).toBeLessThanOrEqual(stats!.careersPublished);
    expect(stats!.careersPublished).toBeLessThanOrEqual(stats!.careersFinished);
  });
});
