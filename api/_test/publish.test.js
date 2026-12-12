// /api/publish as pure functions with injected dependencies (a fake game), plus the real entry. `publish` re-emits on
// every call, so the rule under test is: the gas key pays for an id only while the chain does not show it published.
import { readFileSync } from "node:fs";
import { Interface, JsonRpcProvider, Wallet, zeroPadValue, toBeHex } from "ethers";
import { describe, expect, it, vi } from "vitest";
import { MAX_GAS, TEXT, handlePost, newState, parseBody } from "../_lib/publish.js";
import { DAILY_CAP, HOLD_MS, MAX_FEE, MIN_BALANCE, TIP } from "../_lib/relay.js";
import { GAME_ABI, LOG_NODES, makeRelayDeps, readConfig } from "../_lib/relayDeps.js";
import { POST } from "../publish.js";

const GAME = "0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db";
const THROWAWAY = Wallet.createRandom().privateKey; // generated here, never a real key
const bare = THROWAWAY.slice(2).toLowerCase();
const PROOF = "0x01" + "ab".repeat(65) + "00";
const words = (n) => "0x" + ("0".repeat(63) + "1").repeat(n);

// career 59: battles 44, 45, 46; rivals 60 (its seed setup), 61 (a seed), 70 (a player, defending with battle 30)
const CREATURES = {
  59: { status: 2, seed: false, battles: [44, 45, 46, 0, 0, 0] },
  60: { status: 2, seed: true, battles: [0, 0, 0, 0, 0, 0] },
  80: { status: 1, seed: false, battles: [50, 0, 0, 0, 0, 0] },
};
const BATTLES = {
  30: { challenger: 70, defender: 1, defenderSetup: 0, diceRevealed: false },
  44: { challenger: 59, defender: 60, defenderSetup: 0, diceRevealed: true },
  45: { challenger: 59, defender: 61, defenderSetup: 0, diceRevealed: true },
  46: { challenger: 59, defender: 70, defenderSetup: 30, diceRevealed: false },
  50: { challenger: 80, defender: 61, defenderSetup: 0, diceRevealed: false },
};
const retired = (...ids) => ids.map((id) => ({ name: "Retired", id }));
const ALL_RETIRED = retired(59, 60, 61, 70);
// 4 creatures (2 + 3 + 3 + 2 words), battles 44 and 45 with dice, 46 and 30 without: 16 words
const BODY = { career: 59, creatureIds: [59, 60, 61, 70], battleIds: [44, 45, 46, 30], cleartexts: words(16), proof: PROOF };

function fake(over = {}, events = ALL_RETIRED) {
  const logs = [];
  const d = {
    baseFee: vi.fn(async () => 10n),
    balance: vi.fn(async () => MIN_BALANCE * 3n),
    creature: vi.fn(async (id) => CREATURES[id]),
    battle: vi.fn(async (id) => BATTLES[id]),
    logNodes: [vi.fn(async () => events)],
    estimate: vi.fn(async () => ({ ok: true, gas: 640_000n })),
    pendingNonce: vi.fn(async () => 3),
    send: vi.fn(async (_fn, _args, o) => ({ hash: "0x" + String(o.nonce).padStart(64, "0") })),
    log: (line) => logs.push(line),
    ...over,
  };
  return { d, logs };
}
const post = (body, deps, state = newState(), now = Date.now) => handlePost(typeof body === "string" ? body : JSON.stringify(body), deps, state, now);
const refusal = (reason) => ({ status: 200, body: { ok: false, reason } });

describe("the shape and nothing else", () => {
  it("refuses anything but the app's own request, before any chain call", async () => {
    const { d } = fake();
    const bad = [
      "",
      "{",
      "null",
      "[]",
      {},
      { ...BODY, to: GAME },
      { ...BODY, career: undefined },
      { ...BODY, career: 0 },
      { ...BODY, career: "59" },
      { ...BODY, creatureIds: "59" },
      { ...BODY, creatureIds: [59, 59, 60, 61] },
      { ...BODY, creatureIds: [59, 60.5, 61, 70] },
      { ...BODY, creatureIds: [1, 2, 3, 4, 5, 6, 7, 8], cleartexts: words(20) },
      { ...BODY, battleIds: Array.from({ length: 13 }, (_, i) => i + 1), cleartexts: words(24) },
      { ...BODY, battleIds: [44, 2 ** 32] },
      { ...BODY, creatureIds: [], battleIds: [], cleartexts: "0x" },
      { ...BODY, cleartexts: words(16) + "00" },
      { ...BODY, cleartexts: words(11) }, // fewer values than 4 creatures and 4 battles can have
      { ...BODY, cleartexts: words(21) }, // more than they can have
      { ...BODY, cleartexts: "0xzz" + words(16).slice(4) },
      { ...BODY, proof: "0x" },
      { ...BODY, proof: "0x" + "00".repeat(3073) },
      JSON.stringify(BODY) + " ".repeat(13_000),
    ];
    for (const body of bad) expect(await post(body, d)).toEqual({ status: 400, body: { ok: false, reason: TEXT.badRequest } });
    for (const f of [d.balance, d.creature, d.battle, d.logNodes[0], d.estimate, d.send]) expect(f).not.toHaveBeenCalled();
  });

  it("a request with creatures only or battles only is fine (a later publish adds what is missing)", () => {
    expect(parseBody(JSON.stringify({ ...BODY, creatureIds: [], battleIds: [46], cleartexts: words(2) }))?.battleIds).toEqual([46]);
    expect(parseBody(JSON.stringify({ ...BODY, creatureIds: [70], battleIds: [], cleartexts: words(2) }))?.creatureIds).toEqual([70]);
  });
});

describe("only one retired creature, its rivals and its battles", () => {
  it("the app's request: checked, dry-run, then sent from the gas key with the fixed function and caps", async () => {
    const { d, logs } = fake();
    expect(await post(BODY, d)).toEqual({ status: 200, body: { ok: true, tx: "0x" + "3".padStart(64, "0") } });
    const args = [[59, 60, 61, 70], [44, 45, 46, 30], words(16), PROOF];
    expect(d.estimate).toHaveBeenCalledWith("publish", args);
    expect(d.send).toHaveBeenCalledWith("publish", args, { nonce: 3, gasLimit: 832_000n, maxFeePerGas: 20n + TIP, maxPriorityFeePerGas: TIP });
    expect(logs).toEqual([`publish: sent career 59 (tx 0x${"3".padStart(64, "0")})`]);
  });

  it("a creature still playing, a seed or an unknown id as the career: refused", async () => {
    const { d } = fake();
    expect(await post({ career: 80, creatureIds: [80], battleIds: [50], cleartexts: words(3), proof: PROOF }, d)).toEqual(refusal(TEXT.notRetired));
    expect(await post({ career: 60, creatureIds: [60], battleIds: [], cleartexts: words(3), proof: PROOF }, d)).toEqual(refusal(TEXT.refused));
    expect(await post({ career: 999, creatureIds: [999], battleIds: [], cleartexts: words(2), proof: PROOF }, fake({ creature: vi.fn(async () => null) }).d)).toEqual(refusal(TEXT.refused));
    expect(d.send).not.toHaveBeenCalled();
  });

  it("a creature or a battle of another career: refused", async () => {
    const { d } = fake();
    expect(await post({ ...BODY, creatureIds: [59, 60, 61, 71] }, d)).toEqual(refusal(TEXT.refused));
    expect(await post({ ...BODY, battleIds: [44, 45, 46, 31] }, d)).toEqual(refusal(TEXT.refused));
    expect(d.logNodes[0]).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });
});

describe("never twice", () => {
  const published = [...ALL_RETIRED, { name: "CreaturePublished", id: 59 }, { name: "CreaturePublished", id: 60 }, { name: "BattlePublished", id: 44, withDice: true }, { name: "BattlePublished", id: 46, withDice: false }];

  it("the same request again: the chain shows it published, refused, nothing sent", async () => {
    const all = [...ALL_RETIRED, ...[59, 60, 61, 70].map((id) => ({ name: "CreaturePublished", id })), ...[44, 45, 46, 30].map((id) => ({ name: "BattlePublished", id, withDice: true }))];
    const { d, logs } = fake({}, all);
    expect(await post(BODY, d)).toEqual(refusal(TEXT.alreadyPublished));
    expect(d.estimate).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
    expect(logs).toEqual(["publish: refused (already published)"]);
  });

  it("one published id among new ones: refused too (new ids cannot carry old ones along)", async () => {
    const { d } = fake({}, published);
    expect(await post({ ...BODY, creatureIds: [59, 70], battleIds: [45], cleartexts: words(6) }, d)).toEqual(refusal(TEXT.alreadyPublished));
    expect(await post({ ...BODY, creatureIds: [70], battleIds: [44], cleartexts: words(4) }, d)).toEqual(refusal(TEXT.alreadyPublished));
    expect(d.send).not.toHaveBeenCalled();
  });

  it("a later publish of what was missing goes through: a rival that retired since, a battle whose dice opened since", async () => {
    const { d } = fake({}, published);
    expect((await post({ ...BODY, creatureIds: [70], battleIds: [45], cleartexts: words(4) }, d)).body.ok).toBe(true);
    // battle 46 was published without its dice; they are open now
    const open = fake({ battle: vi.fn(async (id) => (id === 46 ? { ...BATTLES[46], diceRevealed: true } : BATTLES[id])) }, published);
    expect((await post({ ...BODY, creatureIds: [], battleIds: [46], cleartexts: words(2) }, open.d)).body.ok).toBe(true);
    // and while they are sealed, publishing it again would add nothing
    expect(await post({ ...BODY, creatureIds: [], battleIds: [46], cleartexts: words(1) }, d)).toEqual(refusal(TEXT.alreadyPublished));
  });

  it("an event with the same number but the other kind is not a publication of it", async () => {
    const { d } = fake({}, [...ALL_RETIRED, { name: "BattlePublished", id: 59, withDice: true }, { name: "CreaturePublished", id: 44 }]);
    expect((await post(BODY, d)).body.ok).toBe(true);
  });

  it("a node that does not show every creature's retirement has no full history: the next node is asked", async () => {
    const pruned = vi.fn(async () => retired(60, 61, 70)); // the career's own retirement is missing
    const down = vi.fn(async () => Promise.reject(new Error("pruned history unavailable")));
    const full = vi.fn(async () => [...ALL_RETIRED, { name: "CreaturePublished", id: 59 }]);
    const { d } = fake({ logNodes: [down, pruned, full] });
    expect(await post(BODY, d)).toEqual(refusal(TEXT.alreadyPublished));
    expect(full).toHaveBeenCalledTimes(1);
  });

  it("no node can answer: unavailable, nothing sent (the player's wallet then sends)", async () => {
    for (const logNodes of [[vi.fn(async () => [])], [vi.fn(async () => Promise.reject(new Error("down")))], []]) {
      const { d } = fake({ logNodes });
      expect(await post(BODY, d)).toEqual({ status: 503, body: { ok: false, reason: TEXT.unavailable } });
      expect(d.send).not.toHaveBeenCalled();
    }
  });

  it("the retirement of the rival whose own battle is published is asked for too", async () => {
    const { d } = fake({}, retired(59)); // battle 30 is rival 70's: 70's retirement is not shown
    expect((await post({ ...BODY, creatureIds: [59], battleIds: [30], cleartexts: words(3) }, d)).status).toBe(503);
    expect((await post({ ...BODY, creatureIds: [59], battleIds: [44], cleartexts: words(4) }, d)).body.ok).toBe(true);
  });

  it("one send per career at a time; after a send its ids stay busy for HOLD_MS, other ids of the career do not", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const { d } = fake({ estimate: vi.fn(async () => (await gate, { ok: true, gas: 640_000n })) });
    const state = newState();
    let t = 1_000_000;
    const first = post({ ...BODY, creatureIds: [59], battleIds: [44], cleartexts: words(4) }, d, state, () => t);
    expect(await post(BODY, d, state, () => t)).toEqual({ status: 409, body: { ok: false, reason: TEXT.busy } });
    release();
    expect((await first).body.ok).toBe(true);
    t += HOLD_MS - 1;
    expect((await post(BODY, d, state, () => t)).status).toBe(409);
    expect((await post({ ...BODY, creatureIds: [], battleIds: [46], cleartexts: words(1) }, d, state, () => t)).body.ok).toBe(true);
    // the same battle once its dice are open is another publication
    const open = fake({ battle: vi.fn(async (id) => ({ ...BATTLES[id], diceRevealed: true })) });
    expect((await post({ ...BODY, creatureIds: [], battleIds: [46], cleartexts: words(2) }, open.d, state, () => t)).body.ok).toBe(true);
    t += 2;
    expect((await post({ ...BODY, creatureIds: [59], battleIds: [44], cleartexts: words(4) }, d, state, () => t)).body.ok).toBe(true);
  });
});

describe("caps", () => {
  it("a proof that does not verify, or gas above the cap: refused", async () => {
    for (const est of [{ ok: false, error: "InvalidKMSSignatures" }, { ok: false, error: null }, { ok: true, gas: MAX_GAS + 1n }]) {
      const { d } = fake({ estimate: vi.fn(async () => est) });
      expect(await post(BODY, d)).toEqual(refusal(TEXT.refused));
      expect(d.send).not.toHaveBeenCalled();
    }
  });

  it("the balance floor, the fee cap and the daily cap", async () => {
    expect(await post(BODY, fake({ balance: vi.fn(async () => MIN_BALANCE - 1n) }).d)).toEqual(refusal(TEXT.paused));
    expect(await post(BODY, fake({ baseFee: vi.fn(async () => MAX_FEE) }).d)).toEqual(refusal(TEXT.gasPriceTooHigh));
    const { d } = fake();
    const t = Date.parse("2026-12-12T10:00:00Z");
    const state = { busy: new Map(), count: { day: "2026-12-12", n: DAILY_CAP } };
    expect(await post(BODY, d, state, () => t)).toEqual(refusal(TEXT.paused));
    expect((await post(BODY, d, state, () => t + 86_400_000)).body.ok).toBe(true);
    expect(state.count.n).toBe(1);
  });

  it("a failed chain read: unavailable", async () => {
    for (const k of ["balance", "baseFee", "creature", "battle", "estimate"]) {
      const { d } = fake({ [k]: vi.fn(async () => Promise.reject(new Error("x"))) });
      expect(await post(BODY, d)).toEqual({ status: 503, body: { ok: false, reason: TEXT.unavailable } });
      expect(d.send).not.toHaveBeenCalled();
    }
  });
});

describe("the real dependencies", () => {
  it("need the key variable and the game of deployments/sepolia.json (never the request's)", () => {
    const cfg = readConfig();
    const dep = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
    expect(cfg.game).toBe(dep.game);
    expect(cfg.deployBlock).toBe(dep.deployBlock);
    expect(makeRelayDeps({}, cfg)).toBeNull();
    expect(makeRelayDeps({ DRIP_PRIVATE_KEY: "no" }, cfg)).toBeNull();
    expect(makeRelayDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { ...cfg, game: "0x12" })).toBeNull();
    expect(makeRelayDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { ...cfg, deployBlock: undefined })).toBeNull();
    const deps = makeRelayDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, cfg);
    expect(JSON.stringify(deps).toLowerCase()).not.toContain(bare);
    const abi = JSON.parse(readFileSync(new URL("../../web/src/abi/ImagoGame.json", import.meta.url), "utf8")).abi;
    const real = new Interface(abi);
    const own = new Interface(GAME_ABI);
    for (const f of ["publish", "revealDice", "getCreature", "getBattle"]) expect(own.getFunction(f).selector).toBe(real.getFunction(f).selector);
    for (const f of ["getCreature", "getBattle"]) expect(own.getFunction(f).outputs[0].format("sighash")).toBe(real.getFunction(f).outputs[0].format("sighash"));
    for (const e of ["Retired", "CreaturePublished", "BattlePublished"]) expect(own.getEvent(e).format("sighash")).toBe(real.getEvent(e).format("sighash"));
    for (const e of ["NotRetired", "NotBothRetired", "DiceAlreadyRevealed", "NothingToPublish"]) expect(own.getError(e).selector).toBe(real.getError(e).selector);
  });

  it("vercel.json ships the config and the deployment record with both functions", () => {
    const v = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
    for (const f of ["api/publish.js", "api/reveal.js"]) {
      expect(v.functions[f].includeFiles).toContain("deployments/sepolia.json");
      expect(v.functions[f].includeFiles).toContain("api/config.json");
    }
  });

  it("reads the publication events of exactly these ids: the whole history on the first node, the recent blocks on the next", async () => {
    const iface = new Interface(GAME_ABI);
    const seen = [];
    const original = JsonRpcProvider.prototype.send;
    JsonRpcProvider.prototype.send = async function (method, params) {
      seen.push({ method, params });
      if (method === "eth_chainId") return "0xaa36a7";
      if (method === "eth_blockNumber") return toBeHex(1_000_000);
      if (method === "eth_getLogs") {
        const ev = iface.encodeEventLog("BattlePublished", [44, [1, 2, 3, 4, 5], true, Array(11).fill(0)]);
        const re = iface.encodeEventLog("Retired", [59, 1, 0]);
        const base = { address: GAME, blockNumber: "0x10", blockHash: zeroPadValue("0x01", 32), transactionHash: zeroPadValue("0x02", 32), transactionIndex: "0x0", removed: false };
        return [re, ev].map((l, i) => ({ ...base, ...l, logIndex: toBeHex(i) }));
      }
      throw new Error(`unexpected ${method}`);
    };
    try {
      const deps = makeRelayDeps({ DRIP_PRIVATE_KEY: THROWAWAY }, { game: GAME, deployBlock: 500, rpcUrls: ["http://127.0.0.1:1"] });
      expect(deps.logNodes).toHaveLength(LOG_NODES.length);
      expect(await deps.logNodes[0]([59, 44])).toEqual([{ name: "Retired", id: 59 }, { name: "BattlePublished", id: 44, withDice: true }]);
      const q = seen.find((c) => c.method === "eth_getLogs").params[0];
      expect(q.address.toLowerCase()).toBe(GAME.toLowerCase());
      expect(BigInt(q.fromBlock)).toBe(500n);
      expect(q.toBlock).toBe("latest");
      expect(q.topics.map((t) => [...t].sort())).toEqual([["Retired", "CreaturePublished", "BattlePublished"].map((e) => iface.getEvent(e).topicHash).sort(), [44, 59].map((x) => zeroPadValue(toBeHex(x), 32))]);
      seen.length = 0;
      await deps.logNodes[1]([59]);
      expect(BigInt(seen.find((c) => c.method === "eth_getLogs").params[0].fromBlock)).toBe(BigInt(1_000_000 - LOG_NODES[1].blocks));
    } finally {
      JsonRpcProvider.prototype.send = original;
    }
  });

  it("the entry without the key variable answers not configured", async () => {
    const before = process.env.DRIP_PRIVATE_KEY;
    delete process.env.DRIP_PRIVATE_KEY;
    try {
      const r = await POST(new Request("https://x/api/publish", { method: "POST", body: JSON.stringify(BODY) }));
      expect(r.headers.get("Cache-Control")).toBe("no-store");
      expect(await r.json()).toEqual({ ok: false, reason: "not configured" });
    } finally {
      if (before !== undefined) process.env.DRIP_PRIVATE_KEY = before;
    }
  });
});

describe("the key and the request never leave the function", () => {
  it("not in any response or log line, even when a library error echoes them", async () => {
    const leak = () => Promise.reject(new Error(`boom ${THROWAWAY} ${bare} ${PROOF}`));
    const out = [];
    for (const over of [{ baseFee: leak }, { balance: leak }, { creature: leak }, { battle: leak }, { logNodes: [leak] }, { estimate: leak }, { estimate: async () => ({ ok: false, error: THROWAWAY }) }, { pendingNonce: leak }, { send: leak }, {}]) {
      const c = fake(over);
      out.push(JSON.stringify(await post(BODY, c.d)), ...c.logs);
      for (const line of c.logs) expect(line).toMatch(/^publish: /);
    }
    const all = out.join("\n").toLowerCase();
    expect(all).not.toContain(bare);
    expect(all).not.toContain(PROOF.slice(4, 40));
  });
});
