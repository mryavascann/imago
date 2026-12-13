// /api/names as pure functions with injected dependencies (a store in memory, a fake creature view), signed with
// throwaway wallets made here; plus the real entry without the store variables.
import { Interface, JsonRpcProvider, Wallet } from "ethers";
import { describe, expect, it, vi } from "vitest";
import { NAME_DOMAIN, NAME_TEXT, NAME_TYPES, nameTypedData } from "../_lib/nameRules.js";
import { MAX_READ, RATE, READ_CACHE, TEXT, callerKey, handleGet, handlePost, parseChange } from "../_lib/names.js";
import { memoryStore } from "../_lib/namesStore.js";
import { GET, POST, callerIp, creatureReader, makeDeps } from "../names.js";
import { GAME_ABI } from "../_lib/relayDeps.js";

const T0 = 1_765_600_000_000; // ms
const alice = Wallet.createRandom();
const bob = Wallet.createRandom();
const A = alice.address.toLowerCase();
const B = bob.address.toLowerCase();

// creature 226 is Alice's, 300 Bob's, 7 a seed; anything else does not exist
const CREATURES = { 226: { owner: alice.address, seed: false }, 300: { owner: bob.address, seed: false }, 7: { owner: alice.address, seed: true } };

function fake(over = {}) {
  const logs = [];
  const store = memoryStore({ now: () => clock.ms });
  const d = { store, creature: vi.fn(async (id) => CREATURES[id] ?? null), log: (l) => logs.push(l), ...over };
  return { d, logs, store };
}
const clock = { ms: T0 };
const now = () => clock.ms;
const secs = () => Math.floor(clock.ms / 1000);

async function signed(wallet, { kind = "player", target, name, issuedAt = secs() }) {
  const t = target ?? (kind === "player" ? wallet.address.toLowerCase() : "226");
  const message = { kind, target: t, name, issuedAt };
  const signature = await wallet.signTypedData({ ...NAME_DOMAIN }, { Name: NAME_TYPES.Name.map((f) => ({ ...f })) }, message);
  return { ...message, signature };
}
const post = (body, d, ip = "203.0.113.5") => handlePost(typeof body === "string" ? body : JSON.stringify(body), ip, d, now);
const get = (q, d) => handleGet(q, d, now);
const refused = (reason) => expect.objectContaining({ body: { ok: false, reason } });

describe("not configured", () => {
  it("without the store every answer is the fixed 'names unavailable', never a 500", async () => {
    expect(await get("?players=" + A, null)).toEqual({ status: 200, body: { ok: false, reason: "names unavailable" }, cache: "no-store" });
    expect(await post(await signed(alice, { name: "Ann" }), null)).toEqual({ status: 200, body: { ok: false, reason: "names unavailable" }, cache: "no-store" });
  });

  it("makeDeps needs one complete pair of store variables (and the game's address)", () => {
    const config = { game: "0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db" };
    expect(makeDeps({}, config)).toBeNull();
    expect(makeDeps({ KV_REST_API_URL: "https://x.upstash.io" }, config)).toBeNull();
    expect(makeDeps({ UPSTASH_REDIS_REST_TOKEN: "t" }, config)).toBeNull();
    expect(makeDeps({ KV_REST_API_URL: "https://x.upstash.io", KV_REST_API_TOKEN: "t" }, config)).not.toBeNull();
    expect(makeDeps({ UPSTASH_REDIS_REST_URL: "https://x.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t" }, config)).not.toBeNull();
    expect(makeDeps({ KV_REST_API_URL: "https://x.upstash.io", KV_REST_API_TOKEN: "t" }, {})).toBeNull();
  });

  it("the real entry without the variables answers 'names unavailable' to GET and POST", async () => {
    const saved = {};
    for (const k of ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    try {
      const g = await GET(new Request("https://playimago.xyz/api/names?players=" + A));
      expect(g.status).toBe(200);
      expect(await g.json()).toEqual({ ok: false, reason: "names unavailable" });
      const p = await POST(new Request("https://playimago.xyz/api/names", { method: "POST", body: JSON.stringify(await signed(alice, { name: "Ann" })) }));
      expect(await p.json()).toEqual({ ok: false, reason: "names unavailable" });
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
    }
  });
});

describe("GET: names in a batch", () => {
  it("answers only the named players and creatures, with the server's clock and a cache of a few seconds", async () => {
    const { d } = fake();
    expect((await post(await signed(alice, { name: "Ann" }), d)).body.ok).toBe(true);
    expect((await post(await signed(alice, { kind: "creature", target: "226", name: "Ember", issuedAt: secs() + 1 }), d)).body.ok).toBe(true);
    const r = await get(`?players=${alice.address},${B}&creatures=226,300`, d);
    expect(r).toEqual({ status: 200, body: { ok: true, now: secs(), players: { [A]: "Ann" }, creatures: { 226: "Ember" } }, cache: READ_CACHE });
  });

  it("without a list: the clock alone, not cached", async () => {
    const { d } = fake();
    expect(await get("", d)).toEqual({ status: 200, body: { ok: true, now: secs(), players: {}, creatures: {} }, cache: "no-store" });
  });

  it("refuses a malformed list or too many in one request", async () => {
    const { d } = fake();
    for (const q of ["?players=0x12", "?players=" + A + ",", "?creatures=0", "?creatures=1,abc", "?creatures=01"]) expect((await get(q, d)).status).toBe(400);
    const many = Array.from({ length: MAX_READ + 1 }, (_, i) => i + 1).join(",");
    expect(await get("?creatures=" + many, d)).toEqual(refused(TEXT.tooMany));
    expect((await get("?creatures=" + many.split(",").slice(0, MAX_READ).join(","), d)).status).toBe(200);
  });

  it("a store failure is a fixed 503", async () => {
    const { d, logs } = fake();
    d.store = { ...d.store, read: async () => Promise.reject(new Error("upstream https://secret.upstash.io token=abc")) };
    expect(await get("?players=" + A, d)).toEqual({ status: 503, body: { ok: false, reason: TEXT.failed }, cache: "no-store" });
    expect(logs).toEqual(["names: read failed"]);
  });
});

describe("POST: the shape and the rules", () => {
  it("refuses anything but the app's own request", async () => {
    const { d } = fake();
    const good = await signed(alice, { name: "Ann" });
    for (const b of ["", "{", "null", "[]", {}, { ...good, extra: 1 }, { ...good, kind: "team" }, { ...good, target: alice.address }, { ...good, issuedAt: String(good.issuedAt) }, { ...good, signature: "0x12" }, { ...good, name: 5 }, JSON.stringify(good) + " ".repeat(700)]) {
      expect(await post(b, d)).toEqual(refused(TEXT.badRequest));
    }
    expect(parseChange(JSON.stringify(good))).toEqual(good);
  });

  it("answers the rule a name breaks, before anything is read or counted", async () => {
    const { d, store } = fake();
    expect(await post(await signed(alice, { name: "Zama fan" }), d)).toEqual(refused(NAME_TEXT.reserved));
    expect(await post(await signed(alice, { name: "ab" }), d)).toEqual(refused(NAME_TEXT.length));
    expect(await post(await signed(alice, { name: "x  y" }), d)).toEqual(refused(NAME_TEXT.spaces));
    expect(store.dump()).toEqual({});
  });
});

describe("POST: the signature", () => {
  it("sets and clears a player's own name", async () => {
    const { d } = fake();
    expect(await post(await signed(alice, { name: "Ann" }), d)).toEqual({ status: 200, body: { ok: true, kind: "player", target: A, name: "Ann" }, cache: "no-store" });
    clock.ms += 1000;
    expect((await post(await signed(alice, { name: "" }), d)).body).toEqual({ ok: true, kind: "player", target: A, name: "" });
    expect((await get("?players=" + A, d)).body.players).toEqual({});
  });

  it("a wrong signer: a signature of another wallet, or of other values, does not set the name", async () => {
    const { d } = fake();
    // Bob signs Alice's target: recovered as Bob, who may not name Alice
    expect(await post(await signed(bob, { target: A, name: "Ann" }), d)).toEqual(refused(TEXT.notSigner));
    // Alice's signature with the name changed afterwards recovers someone else
    const s = await signed(alice, { name: "Ann" });
    expect(await post({ ...s, name: "Annie" }, d)).toEqual(refused(TEXT.notSigner));
    // garbage of the right length does not recover at all
    expect(await post({ ...s, signature: "0x" + "11".repeat(65) }, d)).toEqual(refused(TEXT.badSignature));
    expect((await get("?players=" + A, d)).body.players).toEqual({});
  });

  it("an old timestamp (over 5 minutes) or one from the future is refused", async () => {
    const { d } = fake();
    expect(await post(await signed(alice, { name: "Ann", issuedAt: secs() - 301 }), d)).toEqual(refused(TEXT.stale));
    expect(await post(await signed(alice, { name: "Ann", issuedAt: secs() + 120 }), d)).toEqual(refused(TEXT.future));
    expect((await post(await signed(alice, { name: "Ann", issuedAt: secs() - 299 }), d)).body.ok).toBe(true);
  });

  it("a replay: the same signature twice, or an older one after a newer, is refused", async () => {
    const { d } = fake();
    const first = await signed(alice, { name: "Ann", issuedAt: secs() - 10 });
    const second = await signed(alice, { name: "Annie", issuedAt: secs() - 5 });
    expect((await post(second, d)).body.ok).toBe(true);
    expect(await post(second, d)).toEqual(refused(TEXT.replay));
    expect(await post(first, d)).toEqual(refused(TEXT.replay));
    expect((await get("?players=" + A, d)).body.players).toEqual({ [A]: "Annie" });
  });
});

describe("POST: creatures", () => {
  it("the owner names and clears its creature", async () => {
    const { d } = fake();
    expect((await post(await signed(alice, { kind: "creature", target: "226", name: "Ember" }), d)).body).toEqual({ ok: true, kind: "creature", target: "226", name: "Ember" });
    expect(d.creature).toHaveBeenCalledWith(226);
    clock.ms += 1000;
    expect((await post(await signed(alice, { kind: "creature", target: "226", name: "" }), d)).body.ok).toBe(true);
    expect((await get("?creatures=226", d)).body.creatures).toEqual({});
  });

  it("a non-owner, a seed or an unknown creature is refused (read on chain)", async () => {
    const { d } = fake();
    expect(await post(await signed(bob, { kind: "creature", target: "226", name: "Mine" }), d)).toEqual(refused(TEXT.notOwner));
    clock.ms += 1000;
    expect(await post(await signed(alice, { kind: "creature", target: "7", name: "Seedy" }), d)).toEqual(refused(TEXT.seed));
    clock.ms += 1000;
    expect(await post(await signed(alice, { kind: "creature", target: "999", name: "Ghost" }), d)).toEqual(refused(TEXT.noCreature));
    expect((await get("?creatures=226,7,999", d)).body.creatures).toEqual({});
  });

  it("a chain read that fails is a fixed 503 and names nothing", async () => {
    const { d, logs } = fake({ creature: async () => Promise.reject(new Error("rpc https://node?key=secret")) });
    expect(await post(await signed(alice, { kind: "creature", target: "226", name: "Ember" }), d)).toEqual({ status: 503, body: { ok: false, reason: TEXT.failed }, cache: "no-store" });
    expect(logs).toEqual(["names: creature read failed"]);
  });
});

describe("POST: unique player names", () => {
  it("a name held by another player is taken, case-insensitively; released when its holder changes it", async () => {
    const { d } = fake();
    expect((await post(await signed(alice, { name: "Ember" }), d)).body.ok).toBe(true);
    expect(await post(await signed(bob, { name: "EMBER" }), d)).toEqual(refused(TEXT.taken));
    clock.ms += 1000;
    // the holder may change its own name's case
    expect((await post(await signed(alice, { name: "EmBeR" }), d)).body.ok).toBe(true);
    clock.ms += 1000;
    expect((await post(await signed(alice, { name: "Ann" }), d)).body.ok).toBe(true);
    clock.ms += 1000;
    expect((await post(await signed(bob, { name: "ember" }), d)).body.ok).toBe(true);
    clock.ms += 1000;
    expect(await post(await signed(alice, { name: "Ember" }), d)).toEqual(refused(TEXT.taken));
    expect((await get(`?players=${A},${B}`, d)).body.players).toEqual({ [A]: "Ann", [B]: "ember" });
  });

  it("clearing releases the name", async () => {
    const { d } = fake();
    await post(await signed(alice, { name: "Ember" }), d);
    clock.ms += 1000;
    await post(await signed(alice, { name: "" }), d);
    expect((await post(await signed(bob, { name: "Ember" }), d)).body.ok).toBe(true);
  });

  it("creature names need not be unique", async () => {
    const { d } = fake();
    expect((await post(await signed(alice, { kind: "creature", target: "226", name: "Ember" }), d)).body.ok).toBe(true);
    expect((await post(await signed(bob, { kind: "creature", target: "300", name: "Ember" }), d)).body.ok).toBe(true);
  });
});

describe("POST: the rate", () => {
  it(`${RATE.perHour} changes an hour per address, and per caller; the next hour opens again`, async () => {
    const { d } = fake();
    clock.ms = Math.ceil(T0 / 3_600_000) * 3_600_000; // the start of an hour
    for (let i = 0; i < RATE.perHour; i++) {
      clock.ms += 1000;
      expect((await post(await signed(alice, { name: `Ann ${i}` }), d, `198.51.100.${i}`)).body.ok).toBe(true);
    }
    clock.ms += 1000;
    expect(await post(await signed(alice, { name: "Ann x" }), d, "198.51.100.99")).toEqual({ status: 429, body: { ok: false, reason: TEXT.rate }, cache: "no-store" });
    // one caller for many wallets
    for (let i = 0; i < RATE.perHour - 1; i++) {
      clock.ms += 1000;
      const w = Wallet.createRandom();
      expect((await post(await signed(w, { name: `Bo ${i}` }), d, "192.0.2.1")).body.ok).toBe(true);
    }
    clock.ms += 1000;
    expect((await post(await signed(bob, { name: "Bob" }), d, "192.0.2.1")).body.ok).toBe(true); // the 10th from this caller
    clock.ms += 1000;
    expect(await post(await signed(Wallet.createRandom(), { name: "Cy" + "d" }), d, "192.0.2.1")).toEqual(expect.objectContaining({ status: 429 }));
    clock.ms += 3_600_000;
    expect((await post(await signed(alice, { name: "Ann y" }), d, "198.51.100.99")).body.ok).toBe(true);
  });

  it("the caller is kept as a short hash, never its IP", async () => {
    const { d, store } = fake();
    await post(await signed(alice, { name: "Ann" }), d, "203.0.113.77");
    const keys = Object.keys(store.dump()).join(" ");
    expect(keys).not.toContain("203.0.113.77");
    expect(keys).toContain(callerKey("203.0.113.77"));
    expect(callerKey("203.0.113.77")).toMatch(/^[0-9a-f]{16}$/);
    expect(callerIp(new Request("https://x/", { headers: { "x-forwarded-for": "198.51.100.1, 10.0.0.1" } }))).toBe("198.51.100.1");
    expect(callerIp(new Request("https://x/", { headers: { "x-real-ip": "198.51.100.2", "x-forwarded-for": "1.1.1.1" } }))).toBe("198.51.100.2");
  });
});

describe("nothing of a request or of the store leaks", () => {
  it("no body, stored value or library error in a response or a log line", async () => {
    const secret = "https://top-secret.upstash.io?token=AXyZ";
    const leak = () => Promise.reject(new Error(secret));
    const out = [];
    const logs = [];
    for (const over of [{ lastStamp: leak }, { count: leak }, { setStamp: leak }, { setPlayer: leak }, { setCreature: leak }, { read: leak }]) {
      const f = fake();
      f.d.store = { ...f.d.store, ...over };
      clock.ms += 1000;
      out.push(JSON.stringify(await post(await signed(alice, { name: "Ann" }), f.d)));
      clock.ms += 1000;
      out.push(JSON.stringify(await post(await signed(alice, { kind: "creature", target: "226", name: "Ember" }), f.d)));
      out.push(JSON.stringify(await get("?players=" + A + "&creatures=226", f.d)));
      logs.push(...f.logs);
    }
    expect([...out, ...logs].join("\n")).not.toContain("top-secret");
    expect(new Set(logs)).toEqual(new Set(["names: store failed", "names: read failed"]));
  });

  it("the typed data the web app signs is the one the function verifies", async () => {
    const { d } = fake();
    const t = nameTypedData({ kind: "player", target: A, name: "Ann", issuedAt: secs() });
    const types = { ...t.types };
    delete types.EIP712Domain;
    const signature = await alice.signTypedData(t.domain, types, t.message);
    expect((await post({ ...t.message, signature }, d)).body.ok).toBe(true);
  });
});


describe("the creature view (read-only, the game of deployments/sepolia.json)", () => {
  it("decodes owner and seed, answers null for an unknown creature, moves to the next RPC on a network error", async () => {
    const iface = new Interface(GAME_ABI);
    const record = (owner, seed) => {
      const c = iface.getFunction("getCreature").outputs[0];
      const zero = c.components.map((p) => (p.type === "address" ? owner : p.type === "bool" ? false : p.baseType === "array" ? Array(p.arrayLength).fill(0) : 0));
      zero[c.components.findIndex((p) => p.name === "seed")] = seed;
      return iface.encodeFunctionResult("getCreature", [zero]);
    };
    const unknown = iface.encodeErrorResult("UnknownCreature", [999]);
    const seen = [];
    const original = JsonRpcProvider.prototype.call;
    JsonRpcProvider.prototype.call = async function (tx) {
      const id = Number(iface.decodeFunctionData("getCreature", tx.data)[0]);
      seen.push({ url: this._getConnection().url, id, to: tx.to });
      if (this._getConnection().url.includes("first") && id === 300) throw Object.assign(new Error("request timeout"), { code: "TIMEOUT" });
      if (id === 999) throw Object.assign(new Error("execution reverted"), { code: "CALL_EXCEPTION", data: unknown });
      return record(id === 7 ? alice.address : bob.address, id === 7);
    };
    try {
      const read = creatureReader({ game: "0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db", rpcUrls: ["https://first.example", "https://second.example"] });
      expect(await read(7)).toEqual({ owner: alice.address, seed: true });
      expect(await read(300)).toEqual({ owner: bob.address, seed: false });
      expect(await read(999)).toBeNull();
      expect(seen.filter((s) => s.id === 300).map((s) => s.url)).toEqual(["https://first.example", "https://second.example"]);
      expect(seen.every((s) => s.to === "0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db")).toBe(true);
    } finally {
      JsonRpcProvider.prototype.call = original;
    }
    expect(creatureReader({})).toBeNull();
  });
});
