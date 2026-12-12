// /api/reveal: the game's revealDice(battleId) from the gas key. A battle's dice open once (a second call reverts), and
// only when both its creatures are retired.
import { Interface, JsonRpcProvider, Wallet } from "ethers";
import { describe, expect, it, vi } from "vitest";
import { MAX_GAS, TEXT, handlePost, newState } from "../_lib/reveal.js";
import { HOLD_MS, MAX_FEE, MIN_BALANCE, TIP } from "../_lib/relay.js";
import { GAME_ABI, makeRelayDeps } from "../_lib/relayDeps.js";
import { POST } from "../reveal.js";

const GAME = "0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db";

function fake(over = {}) {
  const logs = [];
  const d = {
    baseFee: vi.fn(async () => 10n),
    balance: vi.fn(async () => MIN_BALANCE * 3n),
    battle: vi.fn(async () => ({ challenger: 214, defender: 5, defenderSetup: 0, diceRevealed: false })),
    estimate: vi.fn(async () => ({ ok: true, gas: 100_000n })),
    pendingNonce: vi.fn(async () => 7),
    send: vi.fn(async () => ({ hash: "0x" + "c".repeat(64) })),
    log: (line) => logs.push(line),
    ...over,
  };
  return { d, logs };
}
const post = (body, deps, state = newState(), now = Date.now) => handlePost(typeof body === "string" ? body : JSON.stringify(body), deps, state, now);
const refusal = (reason) => ({ status: 200, body: { ok: false, reason } });

describe("/api/reveal", () => {
  it("not configured without the key; the entry says so", async () => {
    expect(await post({ battleId: 199 }, null)).toEqual(refusal(TEXT.notConfigured));
    const before = process.env.DRIP_PRIVATE_KEY;
    delete process.env.DRIP_PRIVATE_KEY;
    try {
      const r = await POST(new Request("https://x/api/reveal", { method: "POST", body: '{"battleId":199}' }));
      expect(await r.json()).toEqual({ ok: false, reason: "not configured" });
    } finally {
      if (before !== undefined) process.env.DRIP_PRIVATE_KEY = before;
    }
  });

  it("takes a battle number and nothing else", async () => {
    const { d } = fake();
    for (const body of ["", "{", "null", "[199]", {}, { battleId: 0 }, { battleId: "199" }, { battleId: 1.5 }, { battleId: 2 ** 32 }, { battleId: 199, to: GAME }, `{"battleId":199}${" ".repeat(600)}`])
      expect(await post(body, d)).toEqual({ status: 400, body: { ok: false, reason: TEXT.badRequest } });
    expect(d.balance).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it("dry-runs revealDice, then sends it", async () => {
    const { d, logs } = fake();
    expect(await post({ battleId: 199 }, d)).toEqual({ status: 200, body: { ok: true, tx: "0x" + "c".repeat(64) } });
    expect(d.estimate).toHaveBeenCalledWith("revealDice", [199]);
    expect(d.send).toHaveBeenCalledWith("revealDice", [199], { nonce: 7, gasLimit: 130_000n, maxFeePerGas: 20n + TIP, maxPriorityFeePerGas: TIP });
    expect(logs).toEqual([`reveal: sent battle 199 (tx 0x${"c".repeat(64)})`]);
  });

  it("dice already open (the view, or the dry run when it happened meanwhile): refused, nothing sent", async () => {
    const view = fake({ battle: vi.fn(async () => ({ diceRevealed: true })) });
    expect(await post({ battleId: 199 }, view.d)).toEqual(refusal(TEXT.alreadyRevealed));
    expect(view.d.estimate).not.toHaveBeenCalled();
    const run = fake({ estimate: vi.fn(async () => ({ ok: false, error: "DiceAlreadyRevealed" })) });
    expect(await post({ battleId: 199 }, run.d)).toEqual(refusal(TEXT.alreadyRevealed));
    expect(run.d.send).not.toHaveBeenCalled();
  });

  it("a creature still playing, an unknown battle, gas above the cap, the floor, the fee cap: refused", async () => {
    for (const [over, reason] of [
      [{ estimate: async () => ({ ok: false, error: "NotBothRetired" }) }, TEXT.notRetired],
      [{ battle: async () => null }, TEXT.refused],
      [{ estimate: async () => ({ ok: false, error: null }) }, TEXT.refused],
      [{ estimate: async () => ({ ok: true, gas: MAX_GAS + 1n }) }, TEXT.refused],
      [{ balance: async () => MIN_BALANCE - 1n }, TEXT.paused],
      [{ baseFee: async () => MAX_FEE }, TEXT.gasPriceTooHigh],
    ]) {
      const { d } = fake(over);
      expect(await post({ battleId: 199 }, d)).toEqual(refusal(reason));
      expect(d.send).not.toHaveBeenCalled();
    }
  });

  it("one send per battle: busy while in flight and for HOLD_MS after; other battles go on one after the other", async () => {
    const { d } = fake();
    const state = newState();
    let t = 1_000_000;
    expect((await post({ battleId: 199 }, d, state, () => t)).body.ok).toBe(true);
    expect((await post({ battleId: 199 }, d, state, () => t)).status).toBe(409);
    for (const battleId of [63, 64, 66]) expect((await post({ battleId }, d, state, () => t)).body.ok).toBe(true);
    t += HOLD_MS + 1;
    expect((await post({ battleId: 199 }, d, state, () => t)).body.ok).toBe(true);
  });

  it("nonce taken by another function: retried with a fresh one, then given up", async () => {
    let n = 0;
    const taken = () => Promise.reject(Object.assign(new Error("nonce too low"), { code: "NONCE_EXPIRED" }));
    const once = fake({ send: vi.fn(async () => (n++ === 0 ? taken() : { hash: "0x" + "d".repeat(64) })) });
    expect((await post({ battleId: 199 }, once.d)).body.ok).toBe(true);
    const always = fake({ send: vi.fn(taken) });
    expect(await post({ battleId: 199 }, always.d)).toEqual({ status: 502, body: { ok: false, reason: TEXT.failed } });
    expect(always.d.send).toHaveBeenCalledTimes(3);
  });

  it("the real dry run: from the gas key to the game, the contract's error by name; a view that reverts is an unknown id", async () => {
    const iface = new Interface(GAME_ABI);
    const seen = [];
    const original = JsonRpcProvider.prototype.send;
    JsonRpcProvider.prototype.send = async function (method, params) {
      seen.push({ method, params });
      if (method === "eth_chainId") return "0xaa36a7";
      if (method === "eth_estimateGas") throw Object.assign(new Error("execution reverted"), { code: 3, data: iface.encodeErrorResult("NotBothRetired", [199]) });
      if (method === "eth_call") throw Object.assign(new Error("execution reverted"), { code: 3, data: "0x12345678" });
      throw new Error(`unexpected ${method}`);
    };
    try {
      const key = Wallet.createRandom();
      const deps = makeRelayDeps({ DRIP_PRIVATE_KEY: key.privateKey }, { game: GAME, deployBlock: 1, rpcUrls: ["http://127.0.0.1:1"] });
      expect(await deps.estimate("revealDice", [199])).toEqual({ ok: false, error: "NotBothRetired" });
      const tx = seen.find((c) => c.method === "eth_estimateGas").params[0];
      expect(tx.from.toLowerCase()).toBe(key.address.toLowerCase());
      expect(tx.to.toLowerCase()).toBe(GAME.toLowerCase());
      expect(tx.data).toBe(iface.encodeFunctionData("revealDice", [199]));
      expect(await deps.battle(9999)).toBeNull();
    } finally {
      JsonRpcProvider.prototype.send = original;
    }
  });
});
