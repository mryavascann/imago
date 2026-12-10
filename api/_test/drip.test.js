// /api/drip as pure functions with injected dependencies (a fake GuestGas contract), plus the real Vercel entry
// without configuration. The drip key must never appear in a response, a log line or a thrown error.
import { Wallet } from "ethers";
import { describe, expect, it, vi } from "vitest";
import { Interface } from "ethers";
import { ABI, DRIP_GAS, GAS_RULE, REASONS, REVERTS, TEXT, gasRule, handleGet, handlePost, isNonceError } from "../_lib/drip.js";
import { GET, POST, makeDeps } from "../drip.js";

const ADDR = "0x00000000000000000000000000000000000000Aa";
const GG = "0x1111111111111111111111111111111111111111";
const THROWAWAY = Wallet.createRandom().privateKey; // generated here, never a real key
const bare = THROWAWAY.slice(2).toLowerCase();

function fake(over = {}) {
  const logs = [];
  let nonce = 4;
  const d = {
    baseFee: vi.fn(async () => 10_000_000n), // 0.01 gwei
    canDrip: vi.fn(async () => [true, 0n, 300_000_000_000_000n]),
    checkDrip: vi.fn(async () => ({ ok: true })),
    pendingNonce: vi.fn(async () => nonce),
    drip: vi.fn(async (_to, n) => ({ hash: "0x" + String(n).padStart(64, "0") })),
    randomAddress: () => "0x2222222222222222222222222222222222222222",
    normalize: (a) => a,
    log: (line) => logs.push(line),
    ...over,
  };
  return { d, logs, setNonce: (n) => (nonce = n) };
}

const post = (body, deps) => handlePost(typeof body === "string" ? body : JSON.stringify(body), deps);

describe("not configured", () => {
  it("GET is closed and POST refuses, never a 500", async () => {
    expect(await handleGet(null)).toEqual({ status: 200, body: { open: false, reason: "not configured" } });
    expect(await post({ address: ADDR }, null)).toEqual({ status: 200, body: { ok: false, reason: "not configured" } });
  });

  it("makeDeps needs both the key variable and the contract address", () => {
    expect(makeDeps({}, { guestGas: GG })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { guestGas: null })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: "not a key" }, { guestGas: GG })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: "0x" + "0".repeat(64) }, { guestGas: GG })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { guestGas: "0x12" })).toBeNull();
    const deps = makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { guestGas: GG });
    expect(deps).not.toBeNull();
    // the dependencies carry no key anyone could read off them
    expect(JSON.stringify(deps).toLowerCase()).not.toContain(bare);
    expect(Object.values(deps).every((v) => typeof v === "function")).toBe(true);
  });

  it("the real entry without the key variable answers closed, whatever the committed config says", async () => {
    const before = process.env.DRIP_PRIVATE_KEY;
    delete process.env.DRIP_PRIVATE_KEY;
    try {
      const g = await GET(new Request("https://x/api/drip"));
      expect(g.status).toBe(200);
      expect(g.headers.get("Cache-Control")).toBe("no-store");
      const gt = await g.text();
      expect(JSON.parse(gt)).toEqual({ open: false, reason: "not configured" });
      const p = await POST(new Request("https://x/api/drip", { method: "POST", body: JSON.stringify({ address: ADDR }) }));
      const pt = await p.text();
      expect(JSON.parse(pt)).toEqual({ ok: false, reason: "not configured" });
      expect((gt + pt).toLowerCase()).not.toContain(bare);
    } finally {
      if (before === undefined) delete process.env.DRIP_PRIVATE_KEY;
      else process.env.DRIP_PRIVATE_KEY = before;
    }
  });
});

describe("GET", () => {
  it("closed as not configured when the key is not the contract's dripper", async () => {
    expect((await handleGet(fake({ isDripper: async () => false }).d)).body).toEqual({ open: false, reason: "not configured" });
    expect((await handleGet(fake({ isDripper: async () => true }).d)).body).toEqual({ open: true, reason: "ok" });
  });

  it("open when canDrip of a fresh dummy address says ok", async () => {
    const { d } = fake();
    expect(await handleGet(d)).toEqual({ status: 200, body: { open: true, reason: "ok" } });
    expect(d.canDrip).toHaveBeenCalledWith("0x2222222222222222222222222222222222222222");
  });

  it("closed with the contract's reason, or 'unavailable' when the chain cannot be read", async () => {
    expect((await handleGet(fake({ canDrip: async () => [false, 2n, 0n] }).d)).body).toEqual({ open: false, reason: "daily cap reached" });
    expect((await handleGet(fake({ canDrip: async () => Promise.reject(new Error("timeout")) }).d)).body).toEqual({ open: false, reason: "unavailable" });
  });
});

describe("POST: the address and nothing else", () => {
  it("refuses a missing, malformed or extra-field body", async () => {
    const { d } = fake();
    for (const body of ["", "{", "null", "[]", "\"0xabc\"", {}, { address: ADDR, key: "x" }, { address: ADDR, signature: "0x" }, { to: ADDR }]) {
      const r = await post(body, d);
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ ok: false, reason: TEXT.badRequest });
    }
    expect(d.drip).not.toHaveBeenCalled();
  });

  it("refuses an invalid address", async () => {
    const { d } = fake();
    for (const address of ["0x12", 42, "0xZZ00000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000", "0x00000000000000000000000000000000000000AA00"]) {
      const r = await post({ address }, d);
      expect(r).toEqual({ status: 400, body: { ok: false, reason: TEXT.badAddress } });
    }
    expect(d.drip).not.toHaveBeenCalled();
  });

  it("a long body is refused before it is parsed", async () => {
    const r = await post(JSON.stringify({ address: ADDR }) + " ".repeat(2000), fake().d);
    expect(r.status).toBe(400);
  });

  it("maps each canDrip reason to its fixed string and sends nothing", async () => {
    for (const [code, text] of Object.entries(REASONS)) {
      if (code === "0") continue;
      const { d } = fake({ canDrip: async () => [false, BigInt(code), 0n] });
      expect(await post({ address: ADDR }, d)).toEqual({ status: 200, body: { ok: false, reason: text } });
      expect(d.drip).not.toHaveBeenCalled();
    }
    expect(REASONS).toEqual({ 0: "ok", 1: "gas price too high", 2: "daily cap reached", 3: "empty", 4: "no more drips for this address", 5: "address has enough" });
    const odd = fake({ canDrip: async () => [false, 9n, 0n] });
    expect((await post({ address: ADDR }, odd.d)).body).toEqual({ ok: false, reason: "closed" });
  });

  it("success: sends drip(address) from the drip key at the pending nonce, with the fixed gas limit", async () => {
    const { d, logs } = fake();
    const r = await post({ address: ADDR }, d);
    expect(r).toEqual({ status: 200, body: { ok: true, tx: "0x" + "4".padStart(64, "0"), amount: "300000000000000" } });
    expect(d.drip).toHaveBeenCalledWith(ADDR, 4, DRIP_GAS);
    expect(DRIP_GAS).toBe(600_000n);
    expect(logs.join("\n")).toContain("sent");
  });

  it("a top-up: an address that holds a little gets what is missing up to one full drip (the amount answered is that)", async () => {
    // canDrip read with real fees: a full drip is 0.0003 ETH, the address holds 0.00006, so 0.00024 is sent
    const { d } = fake({ canDrip: vi.fn(async () => [true, 0n, 240_000_000_000_000n]) });
    const r = await post({ address: ADDR }, d);
    expect(r.body).toEqual({ ok: true, tx: "0x" + "4".padStart(64, "0"), amount: "240000000000000" });
    expect(d.checkDrip).toHaveBeenCalledWith(ADDR);
    expect(d.drip).toHaveBeenCalledWith(ADDR, 4, DRIP_GAS);
  });

  it("nonce collisions between parallel invocations: retries with a fresh pending nonce", async () => {
    let calls = 0;
    const h = fake({
      drip: vi.fn(async (_to, n) => {
        if (calls++ < 2) throw Object.assign(new Error("nonce has already been used"), { code: "NONCE_EXPIRED" });
        return { hash: "0x" + String(n).padStart(64, "0") };
      }),
    });
    h.d.pendingNonce = vi.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(5).mockResolvedValueOnce(6);
    const r = await post({ address: ADDR }, h.d);
    expect(r.body).toMatchObject({ ok: true, tx: "0x" + "6".padStart(64, "0") });
    expect(h.d.pendingNonce).toHaveBeenCalledTimes(3);
  });

  it("gives up after a few nonce collisions, and other send errors are not retried", async () => {
    const always = fake({ drip: vi.fn(async () => Promise.reject(Object.assign(new Error("replacement transaction underpriced"), { code: "REPLACEMENT_UNDERPRICED" }))) });
    expect(await post({ address: ADDR }, always.d)).toEqual({ status: 502, body: { ok: false, reason: TEXT.failed } });
    expect(always.d.drip).toHaveBeenCalledTimes(3);
    const revert = fake({ drip: vi.fn(async () => Promise.reject(new Error("execution reverted"))) });
    expect((await post({ address: ADDR }, revert.d)).body).toEqual({ ok: false, reason: TEXT.failed });
    expect(revert.d.drip).toHaveBeenCalledTimes(1);
  });

  it("recognises nonce errors by code or text", () => {
    expect(isNonceError({ code: "NONCE_EXPIRED" })).toBe(true);
    expect(isNonceError(new Error("nonce too low"))).toBe(true);
    expect(isNonceError(new Error("insufficient funds"))).toBe(false);
  });
});

describe("the gas-price rule and the estimate before sending", () => {
  it("applies GuestGas's rule to the real base fee (amount clamped, closed above one game's worth)", () => {
    expect(GAS_RULE).toEqual({ GAMES_GAS: 450_000_000n, ONE_GAME_GAS: 150_000_000n, MIN_DRIP: 3n * 10n ** 14n, MAX_DRIP: 5n * 10n ** 15n });
    expect(gasRule(0n)).toEqual({ tooHigh: false, amount: 3n * 10n ** 14n }); // a base-fee-0 read: minimum
    expect(gasRule(10_000_000n)).toEqual({ tooHigh: false, amount: 4_500_000_000_000_000n });
    expect(gasRule(33_333_333n).tooHigh).toBe(false);
    expect(gasRule(33_333_334n)).toEqual({ tooHigh: true, amount: 5n * 10n ** 15n });
  });

  it("closed for a high base fee even when the view (read at base fee 0) says ok; nothing is sent", async () => {
    const { d } = fake({ baseFee: vi.fn(async () => 50_000_000n) });
    expect((await handleGet(d)).body).toEqual({ open: false, reason: "gas price too high" });
    expect(await post({ address: ADDR }, d)).toEqual({ status: 200, body: { ok: false, reason: "gas price too high" } });
    expect(d.drip).not.toHaveBeenCalled();
    const down = fake({ baseFee: vi.fn(async () => Promise.reject(new Error("timeout"))) });
    expect((await handleGet(down.d)).body).toEqual({ open: false, reason: "unavailable" });
    expect((await post({ address: ADDR }, down.d)).body).toEqual({ ok: false, reason: "unavailable" });
  });

  it("a reverting check (a fee-carrying call of drip) is answered with the custom error's fixed reason and not sent", async () => {
    expect(REVERTS).toEqual({
      GasPriceTooHigh: "gas price too high",
      DailyCapReached: "daily cap reached",
      Underfunded: "empty",
      DripsUsed: "no more drips for this address",
      NotLow: "address has enough",
      NotDripper: "not configured",
    });
    for (const [name, text] of Object.entries(REVERTS)) {
      const { d } = fake({ checkDrip: vi.fn(async () => ({ ok: false, error: name })) });
      expect(await post({ address: ADDR }, d)).toEqual({ status: 200, body: { ok: false, reason: text } });
      expect(d.drip).not.toHaveBeenCalled();
    }
    const other = fake({ checkDrip: vi.fn(async () => ({ ok: false, error: null })) });
    expect(await post({ address: ADDR }, other.d)).toEqual({ status: 502, body: { ok: false, reason: "failed" } });
    expect(other.d.drip).not.toHaveBeenCalled();
  });

  it("the ABI decodes every GuestGas custom error the map knows", () => {
    const iface = new Interface(ABI);
    const args = { NotDripper: [], GasPriceTooHigh: [1n], DailyCapReached: [2n], Underfunded: [3n, 4n], DripsUsed: [GG], NotLow: [GG, 5n] };
    for (const name of Object.keys(REVERTS)) {
      const data = iface.encodeErrorResult(name, args[name]);
      expect(iface.parseError(data)?.name).toBe(name);
    }
  });
});

describe("the real reads carry a small explicit gas limit and real fee fields", () => {
  it("canDrip and the drip check: from = drip key, gas = CALL_GAS, maxFeePerGas = 2 x base fee + 1, tip 1 wei", async () => {
    const { JsonRpcProvider, AbiCoder, Wallet: W } = await import("ethers");
    const { CALL_GAS } = await import("../drip.js");
    const DRIP_SELECTOR = new Interface(ABI).getFunction("drip").selector;
    const seen = [];
    const base = 28_935n;
    const original = JsonRpcProvider.prototype.send;
    JsonRpcProvider.prototype.send = async function (method, params) {
      seen.push({ method, params });
      if (method === "eth_chainId") return "0xaa36a7";
      if (method === "eth_getBlockByNumber")
        return {
          hash: "0x" + "11".repeat(32), parentHash: "0x" + "22".repeat(32), number: "0x10", timestamp: "0x1", nonce: "0x0000000000000000",
          difficulty: "0x0", gasLimit: "0x1c9c380", gasUsed: "0x0", miner: "0x" + "00".repeat(20), extraData: "0x",
          baseFeePerGas: "0x" + base.toString(16), transactions: [],
        };
      if (method === "eth_call") return params[0].data.startsWith(DRIP_SELECTOR) ? "0x" : AbiCoder.defaultAbiCoder().encode(["bool", "uint8", "uint256"], [true, 0, 300_000_000_000_000n]);
      throw new Error(`unexpected ${method}`);
    };
    try {
      const key = W.createRandom();
      const deps = makeDeps({ DRIP_PRIVATE_KEY: key.privateKey }, { guestGas: GG, rpcUrls: ["http://127.0.0.1:1"] });
      const r = await deps.canDrip(ADDR.toLowerCase());
      expect(r[0]).toBe(true);
      expect(await deps.checkDrip(ADDR.toLowerCase())).toEqual({ ok: true });
      expect(seen.some((c) => c.method === "eth_estimateGas")).toBe(false);
      const calls = seen.filter((c) => c.method === "eth_call").map((c) => c.params[0]);
      expect(calls).toHaveLength(2);
      for (const tx of calls) {
        expect(tx.from.toLowerCase()).toBe(key.address.toLowerCase());
        expect(BigInt(tx.gas)).toBe(CALL_GAS);
        expect(BigInt(tx.maxFeePerGas)).toBe(base * 2n + 1n);
        expect(BigInt(tx.maxPriorityFeePerGas)).toBe(1n);
      }
      // what the node checks against the key's balance stays tiny (here 0.00000006 ETH)
      expect(CALL_GAS * (base * 2n + 1n)).toBeLessThan(10n ** 14n);
    } finally {
      JsonRpcProvider.prototype.send = original;
    }
  });
});

describe("the key never leaves the function", () => {
  it("not in any response, log line or thrown error, even when a library error echoes it", async () => {
    const leak = () => Promise.reject(new Error(`boom ${THROWAWAY} ${bare}`));
    const out = [];
    const logs = [];
    const cases = [
      fake({ canDrip: leak }),
      fake({ baseFee: leak }),
      fake({ checkDrip: leak }),
      fake({ checkDrip: async () => ({ ok: false, error: THROWAWAY }) }),
      fake({ pendingNonce: leak }),
      fake({ drip: leak }),
      fake({ drip: async () => Promise.reject(Object.assign(new Error(`nonce too low ${THROWAWAY}`), { code: "NONCE_EXPIRED" })) }),
      fake({ normalize: () => { throw new Error(`bad ${THROWAWAY}`); } }),
    ];
    for (const c of cases) {
      let threw = null;
      try {
        out.push(JSON.stringify(await handleGet(c.d)));
        out.push(JSON.stringify(await post({ address: ADDR }, c.d)));
        out.push(JSON.stringify(await post(`{"address":"${THROWAWAY}"}`, c.d)));
      } catch (err) {
        threw = err;
      }
      expect(threw).toBeNull();
      logs.push(...c.logs);
    }
    expect(out.length).toBe(cases.length * 3);
    expect([...out, ...logs].join("\n").toLowerCase()).not.toContain(bare);
  });
});
