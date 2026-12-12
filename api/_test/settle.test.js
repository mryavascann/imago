// /api/settle as pure functions with injected dependencies (a fake game), plus the real Vercel entry without
// configuration. The gas key must never appear in a response, a log line or a thrown error, and no request body may
// reach a log line.
import { readFileSync } from "node:fs";
import { Interface, Wallet } from "ethers";
import { describe, expect, it, vi } from "vitest";
import { ABI, DAILY_CAP, HOLD_MS, MAX_FEE, MAX_GAS, MIN_BALANCE, TEXT, TIP, feesFor, gasLimitFor, handlePost, parseBody } from "../_lib/settle.js";
import { POST, makeDeps, readConfig } from "../settle.js";

const GAME = "0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db";
const WORD = "0".repeat(63) + "1";
const CLEAR2 = "0x" + WORD + WORD;
const CLEAR3 = "0x" + WORD + WORD + "0".repeat(62) + "0d";
const PROOF = "0x01" + "ab".repeat(65) + "00";
const BODY = { battleId: 241, cleartexts: CLEAR2, proof: PROOF };
const THROWAWAY = Wallet.createRandom().privateKey; // generated here, never a real key
const bare = THROWAWAY.slice(2).toLowerCase();

function fake(over = {}) {
  const logs = [];
  const d = {
    game: GAME,
    baseFee: vi.fn(async () => 10n),
    balance: vi.fn(async () => MIN_BALANCE * 3n),
    estimate: vi.fn(async () => ({ ok: true, gas: 1_300_000n })),
    pendingNonce: vi.fn(async () => 3),
    send: vi.fn(async (_id, _c, _p, o) => ({ hash: "0x" + String(o.nonce).padStart(64, "0") })),
    log: (line) => logs.push(line),
    ...over,
  };
  return { d, logs };
}

const post = (body, deps, busy = new Map(), now = Date.now, count = { day: "", n: 0 }) =>
  handlePost(typeof body === "string" ? body : JSON.stringify(body), deps, busy, now, count);

describe("not configured", () => {
  it("POST refuses, never a 500", async () => {
    expect(await post(BODY, null)).toEqual({ status: 200, body: { ok: false, reason: "not configured" } });
  });

  it("makeDeps needs the key variable and the game address", () => {
    expect(makeDeps({}, { game: GAME })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, {})).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { game: "0x12" })).toBeNull();
    expect(makeDeps({ DRIP_PRIVATE_KEY: "not a key" }, { game: GAME })).toBeNull();
    const deps = makeDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { game: GAME });
    expect(deps).not.toBeNull();
    expect(JSON.stringify(deps).toLowerCase()).not.toContain(bare);
    expect(deps.game).toBe(GAME);
  });

  it("the game comes from the repo's deployments/sepolia.json, never from the request", () => {
    const dep = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
    expect(readConfig().game).toBe(dep.game);
    expect(readConfig().rpcUrls.length).toBeGreaterThan(0);
  });

  it("vercel.json ships the deployment record with the function", () => {
    const v = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
    const inc = v.functions["api/settle.js"].includeFiles;
    expect(inc).toContain("deployments/sepolia.json");
    expect(inc).toContain("api/config.json");
  });

  it("the real entry without the key variable answers not configured", async () => {
    const before = process.env.DRIP_PRIVATE_KEY;
    delete process.env.DRIP_PRIVATE_KEY;
    try {
      const r = await POST(new Request("https://x/api/settle", { method: "POST", body: JSON.stringify(BODY) }));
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
      { battleId: 241, cleartexts: CLEAR2 },
      { ...BODY, to: GAME },
      { ...BODY, game: GAME },
      { ...BODY, battleId: 0 },
      { ...BODY, battleId: -1 },
      { ...BODY, battleId: 1.5 },
      { ...BODY, battleId: "0x07" },
      { ...BODY, battleId: 2 ** 32 },
      { ...BODY, battleId: "99999999999" },
      { ...BODY, battleId: null },
      { ...BODY, cleartexts: "0x" },
      { ...BODY, cleartexts: "0x" + WORD },
      { ...BODY, cleartexts: CLEAR3 + WORD },
      { ...BODY, cleartexts: CLEAR2 + "0" },
      { ...BODY, cleartexts: "zz" + CLEAR2.slice(2) },
      { ...BODY, proof: "0x" },
      { ...BODY, proof: "0xzz" },
      { ...BODY, proof: "0x" + "00".repeat(3073) },
      JSON.stringify(BODY) + " ".repeat(9000),
    ];
    for (const body of bad) {
      const r = await post(body, d);
      expect(r).toEqual({ status: 400, body: { ok: false, reason: TEXT.badRequest } });
    }
    expect(d.balance).not.toHaveBeenCalled();
    expect(d.estimate).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it("accepts two or three words of cleartexts and a decimal-string id", () => {
    expect(parseBody(JSON.stringify({ ...BODY, battleId: "12" }))?.battleId).toBe(12n);
    expect(parseBody(JSON.stringify({ ...BODY, cleartexts: CLEAR3 }))?.cleartexts).toBe(CLEAR3);
    expect(parseBody(JSON.stringify({ ...BODY, proof: PROOF.toUpperCase().replace("0X", "0x") }))?.proof).toBe(PROOF);
  });
});

describe("POST: dry run, then send", () => {
  it("success: dry-runs settle, then sends it from the gas key at the pending nonce, gas capped near the estimate", async () => {
    const { d, logs } = fake();
    const r = await post(BODY, d);
    expect(r).toEqual({ status: 200, body: { ok: true, tx: "0x" + "3".padStart(64, "0") } });
    expect(d.estimate).toHaveBeenCalledWith(241n, CLEAR2, PROOF);
    const o = d.send.mock.calls[0][3];
    expect(o).toEqual({ nonce: 3, gasLimit: 1_690_000n, maxFeePerGas: 20n + TIP, maxPriorityFeePerGas: TIP });
    expect(logs.join("\n")).not.toContain(PROOF.slice(4, 40));
  });

  it("a settled battle, an unknown one or a proof that does not verify: a fixed refusal, nothing sent", async () => {
    const settled = fake({ estimate: vi.fn(async () => ({ ok: false, error: "AlreadySettled" })) });
    expect(await post(BODY, settled.d)).toEqual({ status: 200, body: { ok: false, reason: TEXT.alreadySettled } });
    for (const error of ["UnknownBattle", "InvalidKMSSignatures", null]) {
      const f = fake({ estimate: vi.fn(async () => ({ ok: false, error })) });
      expect(await post(BODY, f.d)).toEqual({ status: 200, body: { ok: false, reason: TEXT.refused } });
      expect(f.d.send).not.toHaveBeenCalled();
    }
    expect(settled.d.send).not.toHaveBeenCalled();
  });

  it("an estimate above MAX_GAS is refused; the gas limit is the estimate plus 30 %, never above MAX_GAS", async () => {
    const f = fake({ estimate: vi.fn(async () => ({ ok: true, gas: MAX_GAS + 1n })) });
    expect((await post(BODY, f.d)).body).toEqual({ ok: false, reason: TEXT.refused });
    expect(f.d.send).not.toHaveBeenCalled();
    expect(gasLimitFor(1_000_000n)).toBe(1_300_000n);
    expect(gasLimitFor(4_700_000n)).toBe(6_110_000n);
    expect(gasLimitFor(6_000_000n)).toBe(MAX_GAS);
    // a first game's last battle (measured 4.70M at most) fits
    expect(4_700_000n <= MAX_GAS).toBe(true);
  });

  it("a high base fee: refused before the dry run; the player's wallet sends instead", async () => {
    const { d } = fake({ baseFee: vi.fn(async () => MAX_FEE) });
    expect(await post(BODY, d)).toEqual({ status: 200, body: { ok: false, reason: TEXT.gasPriceTooHigh } });
    expect(d.estimate).not.toHaveBeenCalled();
    expect(feesFor((MAX_FEE - TIP) / 2n)).not.toBeNull();
    expect(feesFor((MAX_FEE - TIP) / 2n + 1n)).toBeNull();
  });

  it("the gas key below its floor keeps its balance for the drips and the ticket confirms: paused, nothing sent", async () => {
    const { d, logs } = fake({ balance: vi.fn(async () => MIN_BALANCE - 1n) });
    expect(await post(BODY, d)).toEqual({ status: 200, body: { ok: false, reason: TEXT.paused } });
    expect(d.estimate).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
    expect(logs).toEqual(["settle: refused (balance floor)"]);
  });

  it("a daily cap per instance: after DAILY_CAP sends the day is paused; the next UTC day starts again", async () => {
    const { d } = fake();
    let t = Date.parse("2026-12-12T10:00:00Z");
    const count = { day: "", n: 0 };
    const busy = new Map();
    for (let i = 0; i < DAILY_CAP; i++) expect((await post({ ...BODY, battleId: 1000 + i }, d, busy, () => t, count)).body.ok).toBe(true);
    expect(await post({ ...BODY, battleId: 5 }, d, busy, () => t, count)).toEqual({ status: 200, body: { ok: false, reason: TEXT.paused } });
    t = Date.parse("2026-12-13T00:00:01Z");
    expect((await post({ ...BODY, battleId: 5 }, d, busy, () => t, count)).body.ok).toBe(true);
  });

  it("chain unavailable: 503, nothing sent", async () => {
    for (const over of [{ baseFee: vi.fn(async () => Promise.reject(new Error("x"))) }, { balance: vi.fn(async () => Promise.reject(new Error("x"))) }, { estimate: vi.fn(async () => Promise.reject(new Error("x"))) }]) {
      const { d } = fake(over);
      expect(await post(BODY, d)).toEqual({ status: 503, body: { ok: false, reason: TEXT.unavailable } });
      expect(d.send).not.toHaveBeenCalled();
    }
  });

  it("nonce collisions with the other functions: retries with a fresh pending nonce, then gives up", async () => {
    let n = 0;
    const taken = () => Promise.reject(Object.assign(new Error("nonce too low"), { code: "NONCE_EXPIRED" }));
    const once = fake({ send: vi.fn(async (_i, _c, _p, o) => (n++ === 0 ? taken() : { hash: "0x" + String(o.nonce).padStart(64, "0") })) });
    expect((await post(BODY, once.d)).body.ok).toBe(true);
    expect(once.d.pendingNonce).toHaveBeenCalledTimes(2);
    const always = fake({ send: vi.fn(taken) });
    expect(await post(BODY, always.d)).toEqual({ status: 502, body: { ok: false, reason: TEXT.failed } });
    expect(always.d.send).toHaveBeenCalledTimes(3);
  });
});

describe("one send per battle", () => {
  it("a second request for the same battle while the first is in flight is refused as busy", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const { d } = fake({ estimate: vi.fn(async () => (await gate, { ok: true, gas: 400_000n })) });
    const busy = new Map();
    const first = post(BODY, d, busy);
    expect(await post(BODY, d, busy)).toEqual({ status: 409, body: { ok: false, reason: TEXT.busy } });
    expect((await post({ ...BODY, battleId: 242 }, fake().d, busy)).body.ok).toBe(true);
    release();
    expect((await first).body.ok).toBe(true);
    expect(d.send).toHaveBeenCalledTimes(1);
  });

  it("after a send the battle stays busy for HOLD_MS; after a refusal it is free at once", async () => {
    const { d } = fake();
    const busy = new Map();
    let t = 1_000_000;
    expect((await post(BODY, d, busy, () => t)).body.ok).toBe(true);
    t += HOLD_MS - 1;
    expect((await post(BODY, d, busy, () => t)).status).toBe(409);
    t += 2;
    expect((await post(BODY, d, busy, () => t)).body.ok).toBe(true);
    const refused = fake({ estimate: vi.fn(async () => ({ ok: false, error: null })) });
    expect((await post({ ...BODY, battleId: 9 }, refused.d, busy, () => t)).body.ok).toBe(false);
    expect(busy.has("9")).toBe(false);
  });
});

describe("the real dry run", () => {
  it("estimates from the gas key against the game and maps AlreadySettled; other reverts carry no text", async () => {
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
        const data = mode === "settled" ? iface.encodeErrorResult("AlreadySettled", [7n]) : "0x08c379a0";
        throw Object.assign(new Error("execution reverted"), { code: 3, data });
      }
      throw new Error(`unexpected ${method}`);
    };
    try {
      const key = Wallet.createRandom();
      const deps = makeDeps({ DRIP_PRIVATE_KEY: key.privateKey }, { game: GAME, rpcUrls: ["http://127.0.0.1:1"] });
      expect(await deps.estimate(7n, CLEAR2, PROOF)).toEqual({ ok: true, gas: 500_000n });
      const tx = seen.find((c) => c.method === "eth_estimateGas").params[0];
      expect(tx.from.toLowerCase()).toBe(key.address.toLowerCase());
      expect(tx.to.toLowerCase()).toBe(GAME.toLowerCase());
      expect(tx.data).toBe(iface.encodeFunctionData("settle", [7n, CLEAR2, PROOF]));
      mode = "settled";
      expect(await deps.estimate(8n, CLEAR2, PROOF)).toEqual({ ok: false, error: "AlreadySettled" });
      mode = "other";
      expect(await deps.estimate(9n, CLEAR2, PROOF)).toEqual({ ok: false, error: null });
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
      fake({ balance: leak }),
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
    const all = (out.join("\n") + "\n" + logs.join("\n")).toLowerCase();
    expect(all).not.toContain(bare);
    expect(all).not.toContain(PROOF.slice(4, 40));
    for (const line of logs) expect(line).toMatch(/^settle: /);
  });
});
