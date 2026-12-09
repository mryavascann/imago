import { describe, expect, it } from "vitest";
import { feesFrom } from "./fees";

const GWEI = 1_000_000_000n;

describe("fee suggestion", () => {
  it("raises a tiny RPC tip to the floor and keeps headroom over the base fee", () => {
    const f = feesFrom(500_000n, 100n);
    expect(f.maxPriorityFeePerGas).toBe(GWEI / 100n);
    expect(f.maxFeePerGas).toBe(1_000_000n + GWEI / 100n);
  });
  it("caps an inflated tip", () => {
    expect(feesFrom(GWEI, 5n * GWEI).maxPriorityFeePerGas).toBe(GWEI / 2n);
  });
  it("keeps a battle affordable: 22M gas costs under 0.001 ETH at the floor", () => {
    const f = feesFrom(500_000n, 0n);
    expect(22_000_000n * f.maxFeePerGas < 10n ** 15n).toBe(true);
  });
});
