// The battle submit path must refuse every setup the rule calls invalid BEFORE anything is encrypted or sent.
import { isValidSetup } from "@imago/rules";
import { beforeEach, describe, expect, it, vi } from "vitest";

const encryptValues = vi.fn();
const getBlockNumber = vi.fn(async () => 1);
vi.mock("../fhe/api", () => ({ encryptValues: (...a: unknown[]) => encryptValues(...a) }));
vi.mock("../chain/rpc", () => ({ withRead: (fn: (p: unknown) => unknown) => fn({ getBlockNumber }), waitForReceipt: vi.fn() }));

const { startBattle, battleFlow } = await import("./battleFlow");
const { GameError } = await import("./gameError");

const wallet = { ethereum: { request: vi.fn() }, account: "0x0000000000000000000000000000000000000001" as const, chainId: 11155111 };
const input = (stats: number[], focus: number) => ({ creatureId: 1, stats, focus, evolve: { evolve: false, guessElement: 0, guessAffinity: 0 }, settlement: null });

describe("startBattle (the only way a setup is sent)", () => {
  beforeEach(() => {
    encryptValues.mockReset();
    wallet.ethereum.request.mockReset();
  });

  it("refuses invalid setups without encrypting, sending or recording anything", async () => {
    const cases: [number[], number][] = [
      [[8, 8, 0, 1], 0], // sum 17
      [[4, 4, 4, 3], 0], // sum 15
      [[9, 7, 0, 0], 0], // stat above 8
      [[4, 4, 4, 4], 4], // focus out of range
      [[4, 4, 4, 4], -1],
      [[264, 4, 4, 0], 0], // wraps to a valid byte: still refused
      [[-1, 8, 8, 1], 0],
      [[4.5, 3.5, 4, 4], 0],
    ];
    for (const [stats, focus] of cases) {
      await expect(startBattle(wallet, input(stats, focus))).rejects.toBeInstanceOf(GameError);
    }
    // fuzz: anything isValidSetup rejects is refused
    for (let k = 0; k < 500; k++) {
      const stats = Array.from({ length: 4 }, () => Math.floor(Math.random() * 12) - 1);
      const focus = Math.floor(Math.random() * 6) - 1;
      if (isValidSetup(stats, focus)) continue;
      await expect(startBattle(wallet, input(stats, focus))).rejects.toBeInstanceOf(GameError);
    }
    expect(encryptValues).not.toHaveBeenCalled();
    expect(wallet.ethereum.request).not.toHaveBeenCalled();
    expect(battleFlow.get().record).toBeNull();
  });

  it("lets a valid setup through to encryption", async () => {
    encryptValues.mockRejectedValueOnce(new Error("stop here"));
    await startBattle(wallet, input([6, 2, 4, 4], 1));
    expect(encryptValues).toHaveBeenCalledTimes(1);
    expect(encryptValues.mock.calls[0]![0].values.map((v: { value: number }) => v.value)).toEqual([6, 2, 4, 4, 1]);
    expect(battleFlow.get().record?.action.phase).toBe("failed");
  });
});
