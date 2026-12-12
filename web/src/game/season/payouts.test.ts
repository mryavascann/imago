import { describe, expect, it } from "vitest";
import { payoutScanFrom, payoutTxs, SLOT_SECONDS } from "./payouts";

describe("payoutScanFrom: where a closed season's payouts can start", () => {
  it("goes back from the head by the time since the season ended, with a margin", () => {
    // ended an hour ago: 300 slots back, then 600 blocks of margin
    expect(payoutScanFrom({ head: 1_000_000, headTime: 50_000, end: 50_000 - 3600, deployBlock: 1 })).toBe(1_000_000 - 300 - 600);
  });
  it("never before the vault's deploy block", () => {
    expect(payoutScanFrom({ head: 2_000, headTime: 10_000_000, end: 1, deployBlock: 1_500 })).toBe(1_500);
  });
  it("a season that has not ended reads from about the head", () => {
    expect(payoutScanFrom({ head: 10_000, headTime: 100, end: 500, deployBlock: 1 })).toBe(10_000 - 600);
  });
  it("assumes one block per 12 s slot (missed slots only make it read earlier)", () => {
    expect(SLOT_SECONDS).toBe(12);
  });
});

describe("payoutTxs: the transactions that closed and paid a season", () => {
  const log = (name: string, args: Record<string, unknown>, txHash: string, blockNumber = 1, logIndex = 0) => ({ name, args, txHash, blockNumber, logIndex });
  it("links the finalize and each rank's payment", () => {
    const t = payoutTxs(5, [
      log("Finalized", { season: 5n }, "0xf1"),
      log("PrizePaid", { season: 5n, rank: 1n, wallet: "0xA" }, "0xp1"),
      log("PrizePaid", { season: 5n, rank: 2n, wallet: "0xB" }, "0xp2"),
    ]);
    expect(t.finalized).toBe("0xf1");
    expect(t.paid.get(1)).toBe("0xp1");
    expect(t.paid.get(2)).toBe("0xp2");
  });
  it("ignores other seasons' events and keeps the first finalize", () => {
    const t = payoutTxs(5, [log("Finalized", { season: 4n }, "0xold"), log("PrizePaid", { season: 6n, rank: 1n }, "0xx"), log("Finalized", { season: 5n }, "0xf1", 2), log("Finalized", { season: 5n }, "0xf2", 3)]);
    expect(t.finalized).toBe("0xf1");
    expect(t.paid.size).toBe(0);
  });
  it("is empty when nothing was found", () => {
    const t = payoutTxs(5, []);
    expect(t.finalized).toBeNull();
    expect(t.paid.size).toBe(0);
  });
});
