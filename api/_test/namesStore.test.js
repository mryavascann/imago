// The names store over Upstash's REST API, checked against a fake fetch that plays a tiny Redis (the same commands
// the store in memory runs), plus what each request looks like on the wire.
import { describe, expect, it, vi } from "vitest";
import { PREFIX, STAMP_TTL_S, memoryStore, storeFromEnv, upstashStore } from "../_lib/namesStore.js";

const URL_ = "https://fake-db.upstash.io";
const TOKEN = "tok_test_123";

/** A fake Upstash: answers `/pipeline` with a memory store's raw commands; records every request. */
function fakeUpstash({ fail } = {}) {
  const calls = [];
  const data = new Map();
  const run = ([op, k, ...a]) => {
    switch (op) {
      case "MGET":
        return [k, ...a].map((x) => data.get(x) ?? null);
      case "GET":
        return data.get(k) ?? null;
      case "SET":
        if (a.includes("NX") && data.has(k)) return null;
        data.set(k, a[0]);
        return "OK";
      case "DEL":
        return data.delete(k) ? 1 : 0;
      case "INCR": {
        const v = Number(data.get(k) ?? 0) + 1;
        data.set(k, String(v));
        return v;
      }
      case "EXPIRE":
        return data.has(k) ? 1 : 0;
      default:
        return { error: `ERR unknown command '${op}'` };
    }
  };
  const fetch = vi.fn(async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (fail === "network") throw new Error(`connect ECONNREFUSED ${URL_} ${TOKEN}`);
    if (fail === "status") return new Response(JSON.stringify({ error: `WRONGPASS ${TOKEN}` }), { status: 401 });
    if (fail === "json") return new Response("<html>", { status: 200 });
    const out = JSON.parse(init.body).map((cmd) => {
      const r = run(cmd);
      return r && typeof r === "object" && !Array.isArray(r) && "error" in r ? r : { result: r };
    });
    return new Response(JSON.stringify(out), { status: 200 });
  });
  return { fetch, calls, data };
}

describe("storeFromEnv", () => {
  it("takes either pair of Upstash variables, and nothing incomplete", () => {
    const f = vi.fn();
    expect(storeFromEnv({}, f)).toBeNull();
    expect(storeFromEnv({ KV_REST_API_URL: URL_ }, f)).toBeNull();
    expect(storeFromEnv({ KV_REST_API_TOKEN: TOKEN }, f)).toBeNull();
    expect(storeFromEnv({ KV_REST_API_URL: "http://plain.example", KV_REST_API_TOKEN: TOKEN }, f)).toBeNull();
    expect(storeFromEnv({ KV_REST_API_URL: URL_, KV_REST_API_TOKEN: TOKEN }, f)).not.toBeNull();
    expect(storeFromEnv({ UPSTASH_REDIS_REST_URL: URL_, UPSTASH_REDIS_REST_TOKEN: TOKEN }, f)).not.toBeNull();
    expect(storeFromEnv({ KV_REST_API_URL: URL_, UPSTASH_REDIS_REST_TOKEN: TOKEN }, f)).toBeNull();
  });

  it("calls the URL of the environment (trailing slash dropped) with the bearer token", async () => {
    const up = fakeUpstash();
    const s = storeFromEnv({ UPSTASH_REDIS_REST_URL: ` ${URL_}/ `, UPSTASH_REDIS_REST_TOKEN: ` ${TOKEN} ` }, up.fetch);
    await s.read(["0xabc"], []);
    expect(up.calls[0].url).toBe(`${URL_}/pipeline`);
    expect(up.calls[0].init.method).toBe("POST");
    expect(up.calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });
});

describe("the Upstash store", () => {
  const A = "0x" + "a".repeat(40);
  const B = "0x" + "b".repeat(40);

  it("reads players and creatures in one MGET", async () => {
    const up = fakeUpstash();
    const s = upstashStore({ url: URL_, token: TOKEN, fetch: up.fetch });
    up.data.set(`${PREFIX}p:${A}`, "Ann");
    up.data.set(`${PREFIX}c:226`, "Ember");
    expect(await s.read([A, B], [226, 300])).toEqual({ players: { [A]: "Ann" }, creatures: { 226: "Ember" } });
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].body).toEqual([["MGET", `${PREFIX}p:${A}`, `${PREFIX}p:${B}`, `${PREFIX}c:226`, `${PREFIX}c:300`]]);
    // nothing asked: no request
    expect(await s.read([], [])).toEqual({ players: {}, creatures: {} });
    expect(up.calls).toHaveLength(1);
  });

  it("a player name is reserved under its lower case and released on change", async () => {
    const up = fakeUpstash();
    const s = upstashStore({ url: URL_, token: TOKEN, fetch: up.fetch });
    expect(await s.setPlayer(A, "Ember")).toBe("ok");
    expect(up.data.get(`${PREFIX}pn:ember`)).toBe(A);
    expect(await s.setPlayer(B, "EMBER")).toBe("taken");
    expect(up.data.get(`${PREFIX}p:${B}`)).toBeUndefined();
    expect(await s.setPlayer(A, "Ann")).toBe("ok");
    expect(up.data.has(`${PREFIX}pn:ember`)).toBe(false);
    expect(await s.setPlayer(B, "EMBER")).toBe("ok");
    expect(await s.setPlayer(B, "")).toBe("ok");
    expect([...up.data.keys()].sort()).toEqual([`${PREFIX}p:${A}`, `${PREFIX}pn:ann`]);
  });

  it("creature names, the signer's stamp (with its expiry) and the counters", async () => {
    const up = fakeUpstash();
    const s = upstashStore({ url: URL_, token: TOKEN, fetch: up.fetch });
    await s.setCreature(226, "Ember");
    expect(up.data.get(`${PREFIX}c:226`)).toBe("Ember");
    await s.setCreature(226, "");
    expect(up.data.has(`${PREFIX}c:226`)).toBe(false);
    expect(await s.lastStamp(A)).toBe(0);
    await s.setStamp(A, 1765600000);
    expect(up.calls.at(-1).body).toEqual([["SET", `${PREFIX}ts:${A}`, "1765600000", "EX", String(STAMP_TTL_S)]]);
    expect(await s.lastStamp(A)).toBe(1765600000);
    expect(await s.count(["a:x:1", "i:y:1"], 3600)).toEqual([1, 1]);
    expect(await s.count(["a:x:1", "i:y:1"], 3600)).toEqual([2, 2]);
    expect(up.calls.at(-1).body).toEqual([
      ["INCR", `${PREFIX}rl:a:x:1`],
      ["EXPIRE", `${PREFIX}rl:a:x:1`, "3600"],
      ["INCR", `${PREFIX}rl:i:y:1`],
      ["EXPIRE", `${PREFIX}rl:i:y:1`, "3600"],
    ]);
  });

  it("a network error, a refused request, a broken answer or a command error is the fixed 'store failed'", async () => {
    for (const fail of ["network", "status", "json"]) {
      const up = fakeUpstash({ fail });
      const s = upstashStore({ url: URL_, token: TOKEN, fetch: up.fetch });
      const err = await s.read([A], []).catch((e) => e);
      expect(err.message).toBe("store failed");
      expect(String(err.stack)).not.toContain(TOKEN);
    }
    const bad = vi.fn(async () => new Response(JSON.stringify([{ error: "ERR wrong type" }]), { status: 200 }));
    await expect(upstashStore({ url: URL_, token: TOKEN, fetch: bad }).lastStamp(A)).rejects.toThrow("store failed");
    const short = vi.fn(async () => new Response(JSON.stringify([]), { status: 200 }));
    await expect(upstashStore({ url: URL_, token: TOKEN, fetch: short }).lastStamp(A)).rejects.toThrow("store failed");
  });

  it("only the basic commands the memory store also runs", async () => {
    const up = fakeUpstash();
    const s = upstashStore({ url: URL_, token: TOKEN, fetch: up.fetch });
    await s.setPlayer(A, "Ember");
    await s.setPlayer(A, "Ann");
    await s.setPlayer(A, "");
    await s.setCreature(1, "Bo");
    await s.read([A], [1]);
    await s.count(["a"], 60);
    await s.setStamp(A, 1);
    await s.lastStamp(A);
    const ops = new Set(up.calls.flatMap((c) => c.body.map((cmd) => cmd[0])));
    expect([...ops].sort()).toEqual(["DEL", "EXPIRE", "GET", "INCR", "MGET", "SET"]);
  });
});

describe("the store in memory", () => {
  it("behaves like the Upstash store, with expiring stamps", async () => {
    const t = { ms: 0 };
    const s = memoryStore({ now: () => t.ms });
    const A = "0x" + "a".repeat(40);
    expect(await s.setPlayer(A, "Ember")).toBe("ok");
    expect(await s.setPlayer("0x" + "b".repeat(40), "ember")).toBe("taken");
    await s.setStamp(A, 5);
    expect(await s.lastStamp(A)).toBe(5);
    t.ms += STAMP_TTL_S * 1000;
    expect(await s.lastStamp(A)).toBe(0);
    expect(await s.count(["k"], 10)).toEqual([1]);
    t.ms += 10_000;
    expect(await s.count(["k"], 10)).toEqual([1]);
  });
});
