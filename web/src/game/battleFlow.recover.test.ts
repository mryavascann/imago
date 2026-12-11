// The battle record after things go wrong: a contract error keeps its explanation (and its actions), a transaction
// the wallet replaced ("Speed up") is still found, a guest's battle broadcast just before a reload is not declared
// interrupted while it waits in the mempool, and a record of another account is not shown to this one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const GUEST = "0x00000000000000000000000000000000000000aa";
const encryptValues = vi.fn();
const nonces = { pending: 0, latest: 0 };
const provider = {
  getBlockNumber: vi.fn(async () => 1),
  getTransactionCount: vi.fn(async (_a: string, tag: string) => (tag === "pending" ? nonces.pending : nonces.latest)),
};
const confirm = vi.fn();
const findBattlesOf = vi.fn();

vi.mock("../fhe/api", () => ({ encryptValues: (...a: unknown[]) => encryptValues(...a) }));
vi.mock("../chain/rpc", () => ({ withRead: (fn: (p: unknown) => unknown) => fn(provider), waitForReceipt: vi.fn(), noteOwnBlock: vi.fn() }));
vi.mock("../sound/engine", () => ({ playSound: vi.fn() }));
vi.mock("../wallet/guestWallet", async (orig) => ({ ...(await orig<typeof import("../wallet/guestWallet")>()), guestAccount: () => GUEST }));
vi.mock("./tx", () => ({
  confirm: (...a: unknown[]) => confirm(...a),
  ensureSepolia: vi.fn(),
  prepareGameTx: vi.fn(),
  sendPrepared: vi.fn(),
  receiptEvents: (_r: unknown, name: string) => (name === "BattleFought" ? [{ battleId: 7n }] : []),
}));
vi.mock("./chain", async (orig) => ({
  ...(await orig<typeof import("./chain")>()),
  findBattlesOf: (...a: unknown[]) => findBattlesOf(...a),
  noteCreatedId: vi.fn(),
  noteOwnReceipt: vi.fn(),
}));

const { battleFlow, confirmBattle, recordFor, resumeBattle, startBattle } = await import("./battleFlow");
const { GameError } = await import("./gameError");
const { advance, startAction } = await import("../tx/status");
type Record = NonNullable<ReturnType<typeof battleFlow.get>["record"]>;

let n = 0;
const rec = (over: Partial<Record> = {}): Record => ({
  id: `r${++n}`,
  creatureId: 3,
  player: GUEST,
  fromBlock: 1,
  stats: [4, 4, 4, 4],
  focus: 0,
  evolve: { evolve: false, guessElement: 0, guessAffinity: 0 },
  settles: 0,
  action: startAction("awaiting-signature"),
  ...over,
});
const receipt = { blockNumber: 9, logs: [] };
/** A receipt that never comes for this hash (until the wait is aborted). */
const never = (_h: string, o?: { signal?: AbortSignal }) => new Promise((_, rej) => o?.signal?.addEventListener("abort", () => rej(new Error("aborted"))));

beforeEach(() => {
  confirm.mockReset();
  findBattlesOf.mockReset();
  encryptValues.mockReset();
  battleFlow.set({ record: null, busy: false });
});
afterEach(() => void vi.useRealTimers());

describe("a failed battle keeps what the error means", () => {
  it("a contract error keeps its code and actions in the record (Pick a new rival, Reload, Get test ETH)", async () => {
    encryptValues.mockRejectedValueOnce(new GameError("NoOpponent"));
    const wallet = { ethereum: { request: vi.fn() }, account: GUEST as `0x${string}`, chainId: 11155111 };
    await startBattle(wallet, { creatureId: 3, stats: [4, 4, 4, 4], focus: 0, evolve: { evolve: false, guessElement: 0, guessAffinity: 0 }, settlement: null });
    const r = battleFlow.get().record!;
    expect(r.action.phase).toBe("failed");
    expect(r.explained?.code).toBe("NoOpponent");
    expect(r.explained?.actions).toContain("rematch");
  });
});

describe("a replaced transaction (wallet 'Speed up')", () => {
  it("is found by its BattleFought event while the old hash never gets a receipt", async () => {
    vi.useFakeTimers();
    battleFlow.set({ record: rec({ action: advance(startAction("encrypting"), "sent", { txHash: "0xold" }) }), busy: false });
    confirm.mockImplementation((h: string, o?: { signal?: AbortSignal }) => (h === "0xnew" ? Promise.resolve(receipt) : never(h, o)));
    findBattlesOf.mockResolvedValue([{ battleId: 7, txHash: "0xnew", blockNumber: 9 }]);
    let got: number | null | undefined;
    void confirmBattle().then((x) => (got = x));
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(got).toBe(7);
    const r = battleFlow.get().record!;
    expect(r.battleId).toBe(7);
    expect(r.action.txHash).toBe("0xnew");
    expect(r.action.phase).toBe("confirmed");
  });

  it("the usual case: the receipt of its own hash", async () => {
    battleFlow.set({ record: rec({ action: advance(startAction("encrypting"), "sent", { txHash: "0xmine" }) }), busy: false });
    confirm.mockResolvedValue(receipt);
    expect(await confirmBattle()).toBe(7);
    expect(battleFlow.get().record!.action.txHash).toBe("0xmine");
  });
});

describe("a guest reloaded right after the broadcast, before the hash was stored", () => {
  it("is not declared interrupted while its pending nonce is ahead; the battle is found once mined", async () => {
    vi.useFakeTimers();
    nonces.pending = 5;
    nonces.latest = 4;
    findBattlesOf.mockResolvedValueOnce([]).mockImplementation(async () => {
      nonces.latest = 5;
      return [{ battleId: 7, txHash: "0xg", blockNumber: 9 }];
    });
    confirm.mockResolvedValue(receipt);
    battleFlow.set({ record: rec(), busy: false });
    const done = resumeBattle();
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    const r = battleFlow.get().record!;
    expect(r.action.phase).not.toBe("failed");
    expect(r.action.txHash).toBe("0xg");
    expect(r.battleId).toBe(7);
  });

  it("nothing in the mempool and nothing found: interrupted at once, as before", async () => {
    nonces.pending = 4;
    nonces.latest = 4;
    findBattlesOf.mockResolvedValue([]);
    battleFlow.set({ record: rec(), busy: false });
    await resumeBattle();
    const r = battleFlow.get().record!;
    expect(r.action.phase).toBe("failed");
    expect(r.action.errorKind).toBe("interrupted");
  });
});

describe("a record belongs to the account that started it", () => {
  it("is shown to that account (any case) and while no wallet is connected yet, never to another account", () => {
    const r = rec({ player: "0x00000000000000000000000000000000000000AA" as `0x${string}` });
    expect(recordFor(r, GUEST)).toBe(r);
    expect(recordFor(r, undefined)).toBe(r);
    expect(recordFor(r, "0x00000000000000000000000000000000000000bb")).toBeNull();
    expect(recordFor(null, GUEST)).toBeNull();
  });
});
