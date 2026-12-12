// /api/confirm as pure functions with injected dependencies (a fake season vault), plus the real Vercel entry without
// configuration. The gas key must never appear in a response, a log line or a thrown error, and no request body may
// reach a log line.
import { readFileSync } from "node:fs";
import { Interface, Wallet } from "ethers";
import { describe, expect, it, vi } from "vitest";
import { ABI, HOLD_MS, MAX_FEE, MAX_GAS, TEXT, TIP, feesFor, gasLimitFor, handlePost, parseBody } from "../_lib/confirm.js";
import { POST, makeDeps, readConfig, vaultsFrom } from "../confirm.js";

const VAULT = "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027";
const TRIAL = "0xd05b13Cb04e1167f7bd97C343888804343bB3e48";
const CLEAR = "0x" + "0".repeat(63) + "1";
const PROOF = "0x01" + "ab".repeat(65) + "00";
const BODY = { depositId: 7, cleartexts: CLEAR, proof: PROOF };
const THROWAWAY = Wallet.createRandom().privateKey; // generated here, never a real key
const bare = THROWAWAY.slice(2).toLowerCase();

function fake(over = {}) {
  const logs = [];
  const d = {
    vaults: [VAULT],
    baseFee: vi.fn(async () => 10n),
    estimate: vi.fn(async () => ({ ok: true, gas: 600_000n })),
    pendingNonce: vi.fn(async () => 3),
    send: vi.fn(async (_v, _id, _c, _p, o) => ({ hash: "0x" + String(o.nonce).padStart(64, "0") })),
    log: (line) => logs.push(line),
    ...over,
  };
  return { d, logs };
}

const post = (body, deps, busy = new Map(), now) => handlePost(typeof body === "string" ? body : JSON.stringify(body), deps, busy, now);

describe("not configured", () => {
  it("POST refuses, never a 500", async () => {
    expect(await post(BODY, null)).toEqual({ status: 200, body: { ok: false, reason: "not configured" } });
  });

  it("makeDeps needs the key variable and a vault address", () => {
    expect(makeDeps({}, { vaults: [VAULT] })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { vaults: [] })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { vaults: [undefined] })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: "not a key" }, { vaults: [VAULT] })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { vaults: ["0x12"] })).toBeNull();
    const deps = makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { vaults: [VAULT] });
    expect(deps).not.toBeNull();
    expect(JSON.stringify(deps).toLowerCase()).not.toContain(bare);
    expect(deps.vaults).toEqual([VAULT]);
  });

  it("the vault comes from the repo's deployments/sepolia.json", () => {
    const dep = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
    expect(readConfig().vaults).toEqual(vaultsFrom(dep));
    expect(readConfig().vaults[0]).toBe(dep.seasonVault);
    expect(readConfig().rpcUrls.length).toBeGreaterThan(0);
  });

  it("before the switch: the V2 vault only; the entry-limit keys change nothing", () => {
    const before = { seasonVault: VAULT, seasonDeployBlock: 12315876, seasonLastIndex: 0, seasonNextOpensAt: 1797170400 };
    expect(vaultsFrom(before)).toEqual([VAULT]);
  });

  it("after the switch (the keys --publish writes): the V3 vault first, and a pending deposit of the V2 vault can still be relayed", async () => {
    const V3 = "0x8C4baF814f5008138dffD3a0222125b7cD19f1B3";
    const after = { seasonVault: V3, seasonDeployBlock: 12322202, seasonVaultKind: "call", seasonNumberOffset: 1, seasonEarlier: [{ vault: VAULT, deployBlock: 12315876, numberOffset: 0 }] };
    const vaults = vaultsFrom(after);
    expect(vaults).toEqual([V3, VAULT]);
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { vaults }).vaults).toEqual([V3, VAULT]);
    // the default (no vault in the body) is the V3 vault; the V2 vault when named
    const { d } = fake({ vaults });
    expect((await post(BODY, d)).body.ok).toBe(true);
    expect(d.estimate.mock.calls[0][0]).toBe(V3);
    expect((await post({ ...BODY, depositId: 8, vault: VAULT.toLowerCase() }, d)).body.ok).toBe(true);
    expect(d.estimate.mock.calls[1][0]).toBe(VAULT);
    // any other vault is still refused
    expect((await post({ ...BODY, depositId: 9, vault: TRIAL }, d)).status).toBe(400);
    // malformed earlier entries and repeats are left out
    expect(vaultsFrom({ ...after, seasonEarlier: [{ vault: "nope" }, null, { vault: V3 }, { vault: VAULT }, { vault: VAULT }] })).toEqual([V3, VAULT]);
    expect(vaultsFrom({ ...after, seasonEarlier: "x" })).toEqual([V3]);
  });

  it("vercel.json ships the deployment record with the function", () => {
    const v = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
    const inc = v.functions["api/confirm.js"].includeFiles;
    expect(inc).toContain("deployments/sepolia.json");
    expect(inc).toContain("api/config.json");
  });

  it("the real entry without the key variable answers not configured", async () => {
    const before = process.env.DRIP_PRIVATE_KEY;
    delete process.env.DRIP_PRIVATE_KEY;
    try {
      const r = await POST(new Request("https://x/api/confirm", { method: "POST", body: JSON.stringify(BODY) }));
      expect(r.headers.get("Cache-Control")).toBe("no-store");
      expect(await r.json()).toEqual({ ok: false, reason: "not configured" });
    } finally {
      if (before === undefined) delete process.env.DRIP_PRIVATE_KEY;
      else process.env.DRIP_PRIVATE_KEY = before;
    }
  });
});

describe("POST: the shape and nothing else", () => {
  it("refuses a missing, malformed, oversized or extra-field body before any chain call", async () => {
    const { d } = fake();
    const bad = [
      "",
      "{",
      "null",
      "[]",
      {},
      { depositId: 7, cleartexts: CLEAR },
      { ...BODY, to: VAULT },
      { ...BODY, depositId: 0 },
      { ...BODY, depositId: -1 },
      { ...BODY, depositId: 1.5 },
      { ...BODY, depositId: "0x07" },
      { ...BODY, depositId: "99999999999999999999" },
      { ...BODY, cleartexts: "0x" },
      { ...BODY, cleartexts: "0x1" },
      { ...BODY, cleartexts: "zz" },
      { ...BODY, cleartexts: "0x" + "00".repeat(65) },
      { ...BODY, proof: "0xzz" },
      { ...BODY, proof: "0x" + "00".repeat(3073) },
      { ...BODY, vault: "0x12" },
      { ...BODY, vault: TRIAL },
      { ...BODY, vault: 5 },
      JSON.stringify(BODY) + " ".repeat(9000),
    ];
    for (const body of bad) {
      const r = await post(body, d);
      expect(r).toEqual({ status: 400, body: { ok: false, reason: TEXT.badRequest } });
    }
    expect(d.estimate).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it("accepts a decimal-string id; a vault only when the server knows it", () => {
    expect(parseBody(JSON.stringify({ ...BODY, depositId: "12" }), [VAULT])?.depositId).toBe(12n);
    expect(parseBody(JSON.stringify(BODY), [VAULT, TRIAL])?.vault).toBe(VAULT);
    expect(parseBody(JSON.stringify({ ...BODY, vault: TRIAL.toLowerCase() }), [VAULT, TRIAL])?.vault).toBe(TRIAL);
    expect(parseBody(JSON.stringify({ ...BODY, vault: TRIAL }), [VAULT])).toBeNull();
  });
});

describe("POST: dry run, then send", () => {
  it("success: dry-runs confirm, then sends it from the gas key at the pending nonce, gas capped near the estimate", async () => {
    const { d, logs } = fake();
    const r = await post(BODY, d);
    expect(r).toEqual({ status: 200, body: { ok: true, tx: "0x" + "3".padStart(64, "0") } });
    expect(d.estimate).toHaveBeenCalledWith(VAULT, 7n, CLEAR, PROOF);
    expect(d.send).toHaveBeenCalledWith(VAULT, 7n, CLEAR, PROOF, { nonce: 3, gasLimit: 780_000n, maxFeePerGas: 20n + TIP, maxPriorityFeePerGas: TIP });
    expect(logs.join("\n")).toContain("sent deposit 7");
  });

  it("an unknown or resolved deposit, or a proof that does not verify: a fixed refusal, nothing sent", async () => {
    const unknown = fake({ estimate: vi.fn(async () => ({ ok: false, error: "UnknownDeposit" })) });
    expect(await post(BODY, unknown.d)).toEqual({ status: 200, body: { ok: false, reason: "unknown deposit" } });
    const bad = fake({ estimate: vi.fn(async () => ({ ok: false, error: null })) });
    expect(await post(BODY, bad.d)).toEqual({ status: 200, body: { ok: false, reason: "refused" } });
    const other = fake({ estimate: vi.fn(async () => ({ ok: false, error: "execution reverted: InvalidKMSSignatures 0xdead" })) });
    expect(await post(BODY, other.d)).toEqual({ status: 200, body: { ok: false, reason: "refused" } });
    const big = fake({ estimate: vi.fn(async () => ({ ok: true, gas: MAX_GAS + 1n })) });
    expect(await post(BODY, big.d)).toEqual({ status: 200, body: { ok: false, reason: "refused" } });
    for (const f of [unknown, bad, other, big]) expect(f.d.send).not.toHaveBeenCalled();
    // no chain text in a log line either
    expect(other.logs.join("\n")).not.toContain("InvalidKMS");
  });

  it("a high base fee: refused before the dry run; the player's wallet sends instead", async () => {
    const { d } = fake({ baseFee: vi.fn(async () => MAX_FEE) });
    expect(await post(BODY, d)).toEqual({ status: 200, body: { ok: false, reason: "gas price too high" } });
    expect(d.estimate).not.toHaveBeenCalled();
    expect(feesFor((MAX_FEE - TIP) / 2n)).toEqual({ maxFeePerGas: MAX_FEE, maxPriorityFeePerGas: TIP });
    expect(feesFor((MAX_FEE - TIP) / 2n + 1n)).toBeNull();
    // the most one confirm can cost the gas key
    expect(MAX_GAS * MAX_FEE).toBe(120_000_000_000_000n);
  });

  it("the gas limit is the estimate plus 30 %, never above MAX_GAS", () => {
    expect(gasLimitFor(500_000n)).toBe(650_000n);
    expect(gasLimitFor(1_000_000n)).toBe(MAX_GAS);
  });

  it("chain unavailable: 503, nothing sent", async () => {
    const { d } = fake({ estimate: vi.fn(async () => Promise.reject(new Error("timeout"))) });
    expect(await post(BODY, d)).toEqual({ status: 503, body: { ok: false, reason: "unavailable" } });
    expect(d.send).not.toHaveBeenCalled();
  });

  it("nonce collisions with the drip function: retries with a fresh pending nonce, then gives up", async () => {
    let calls = 0;
    const h = fake({
      send: vi.fn(async (_v, _i, _c, _p, o) => {
        if (calls++ < 2) throw Object.assign(new Error("nonce too low"), { code: "NONCE_EXPIRED" });
        return { hash: "0x" + String(o.nonce).padStart(64, "0") };
      }),
    });
    h.d.pendingNonce = vi.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(4).mockResolvedValueOnce(5);
    expect((await post(BODY, h.d)).body).toEqual({ ok: true, tx: "0x" + "5".padStart(64, "0") });
    const always = fake({ send: vi.fn(async () => Promise.reject(Object.assign(new Error("x"), { code: "NONCE_EXPIRED" }))) });
    expect(await post(BODY, always.d)).toEqual({ status: 502, body: { ok: false, reason: "failed" } });
    expect(always.d.send).toHaveBeenCalledTimes(3);
  });
});

describe("one send per deposit", () => {
  it("a second request for the same deposit while the first is in flight is refused as busy", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const { d } = fake({ estimate: vi.fn(async () => (await gate, { ok: true, gas: 500_000n })) });
    const busy = new Map();
    const first = post(BODY, d, busy);
    expect(await post(BODY, d, busy)).toEqual({ status: 409, body: { ok: false, reason: "busy" } });
    // another deposit is not blocked
    const other = post({ ...BODY, depositId: 8 }, d, busy);
    release();
    expect((await first).body.ok).toBe(true);
    expect((await other).body.ok).toBe(true);
    expect(d.send).toHaveBeenCalledTimes(2);
  });

  it("after a send the deposit stays busy for HOLD_MS; after a refusal it is free at once", async () => {
    let t = 1_000;
    const now = () => t;
    const busy = new Map();
    const { d } = fake();
    expect((await post(BODY, d, busy, now)).body.ok).toBe(true);
    t += HOLD_MS - 1;
    expect((await post(BODY, d, busy, now)).body).toEqual({ ok: false, reason: "busy" });
    t += 2;
    expect((await post(BODY, d, busy, now)).body.ok).toBe(true);
    const refused = fake({ estimate: vi.fn(async () => ({ ok: false, error: null })) });
    const b2 = new Map();
    await post(BODY, refused.d, b2, now);
    await post(BODY, refused.d, b2, now);
    expect(refused.d.estimate).toHaveBeenCalledTimes(2);
  });
});

describe("the real dry run", () => {
  it("estimates from the gas key and maps UnknownDeposit; other reverts carry no text", async () => {
    const { JsonRpcProvider } = await import("ethers");
    const iface = new Interface(ABI);
    const seen = [];
    let mode = "ok";
    const original = JsonRpcProvider.prototype.send;
    JsonRpcProvider.prototype.send = async function (method, params) {
      seen.push({ method, params });
      if (method === "eth_chainId") return "0xaa36a7";
      if (method === "eth_estimateGas") {
        if (mode === "ok") return "0x7a120";
        const data = mode === "unknown" ? iface.encodeErrorResult("UnknownDeposit", [7n]) : "0x08c379a0";
        throw Object.assign(new Error("execution reverted"), { code: 3, data });
      }
      throw new Error(`unexpected ${method}`);
    };
    try {
      const key = Wallet.createRandom();
      const deps = makeDeps({ DRIP_PRIVATE_KEY: key.privateKey }, { vaults: [VAULT], rpcUrls: ["http://127.0.0.1:1"] });
      expect(await deps.estimate(VAULT, 7n, CLEAR, PROOF)).toEqual({ ok: true, gas: 500_000n });
      const tx = seen.find((c) => c.method === "eth_estimateGas").params[0];
      expect(tx.from.toLowerCase()).toBe(key.address.toLowerCase());
      expect(tx.to.toLowerCase()).toBe(VAULT.toLowerCase());
      expect(tx.data).toBe(iface.encodeFunctionData("confirm", [7n, CLEAR, PROOF]));
      // (another id each time: ethers caches an identical request for a moment)
      mode = "unknown";
      expect(await deps.estimate(VAULT, 8n, CLEAR, PROOF)).toEqual({ ok: false, error: "UnknownDeposit" });
      mode = "other";
      expect(await deps.estimate(VAULT, 9n, CLEAR, PROOF)).toEqual({ ok: false, error: null });
    } finally {
      JsonRpcProvider.prototype.send = original;
    }
  });
});

describe("the key and the request never leave the function", () => {
  it("not in any response, log line or thrown error, even when a library error echoes it", async () => {
    const leak = () => Promise.reject(new Error(`boom ${THROWAWAY} ${bare}`));
    const out = [];
    const logs = [];
    const cases = [
      fake({ baseFee: leak }),
      fake({ estimate: leak }),
      fake({ estimate: async () => ({ ok: false, error: THROWAWAY }) }),
      fake({ pendingNonce: leak }),
      fake({ send: leak }),
      fake({ send: async () => Promise.reject(Object.assign(new Error(`nonce too low ${THROWAWAY}`), { code: "NONCE_EXPIRED" })) }),
      fake(),
    ];
    for (const c of cases) {
      let threw = null;
      try {
        out.push(JSON.stringify(await post(BODY, c.d)));
        out.push(JSON.stringify(await post({ ...BODY, proof: "0x" + bare }, c.d)));
      } catch (err) {
        threw = err;
      }
      expect(threw).toBeNull();
      logs.push(...c.logs);
    }
    const all = [...out, ...logs].join("\n").toLowerCase();
    expect(all).not.toContain(bare);
    // no request body in a log line
    expect(logs.join("\n").toLowerCase()).not.toContain(PROOF.slice(2, 40));
  });
});
