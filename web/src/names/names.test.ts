// The web side of names: batched reads with a short cache, "names unavailable" turning everything off, and a change
// signed by the guest wallet (silently) that the function's own check accepts.
import { Wallet, verifyTypedData } from "ethers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NAME_DOMAIN, NAME_TYPES } from "../../../api/_lib/nameRules.js";
import { createGuestProvider } from "../wallet/guestWallet";
import { NAME_TTL_MS, changeName, checkNames, creatureNameOf, namesStore, pencilLabel, playerNameOf, resetNames, wantNames } from "./names";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

afterEach(() => resetNames());

describe("reads", () => {
  it("names asked within a moment go out as one request; known ones are not asked again until the TTL", async () => {
    const t = { ms: 1_000_000 };
    const fetch = vi.fn(async (url: string) => {
      expect(url.startsWith("/api/names?")).toBe(true);
      return json({ ok: true, now: 1000, players: { [A]: "Ann" }, creatures: { 226: "Ember" } });
    });
    resetNames({ fetch, now: () => t.ms });
    wantNames([A], []);
    wantNames([B.toUpperCase().replace("0X", "0x")], [226]);
    wantNames([], [300, 226]);
    await wait();
    expect(fetch).toHaveBeenCalledTimes(1);
    const q = new URLSearchParams(fetch.mock.calls[0]![0].split("?")[1]);
    expect(q.get("players")!.split(",").sort()).toEqual([A, B]);
    expect(q.get("creatures")!.split(",").sort()).toEqual(["226", "300"]);
    expect(playerNameOf(A)).toBe("Ann");
    expect(playerNameOf(A.toUpperCase().replace("0X", "0x"))).toBe("Ann");
    expect(playerNameOf(B)).toBeNull();
    expect(creatureNameOf(226)).toBe("Ember");
    expect(creatureNameOf(300)).toBeNull();
    expect(namesStore.get().status).toBe("on");
    wantNames([A, B], [226, 300]);
    await wait();
    expect(fetch).toHaveBeenCalledTimes(1);
    t.ms += NAME_TTL_MS + 1;
    wantNames([A], []);
    await wait();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a long list goes out in several requests within the function's cap", async () => {
    const fetch = vi.fn(async () => json({ ok: true, now: 1, players: {}, creatures: {} }));
    resetNames({ fetch });
    wantNames([], Array.from({ length: 120 }, (_, i) => i + 1));
    await wait();
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const [url] of fetch.mock.calls as unknown as [string][]) expect(new URLSearchParams(url.split("?")[1]).get("creatures")!.split(",").length).toBeLessThanOrEqual(50);
  });

  it("'names unavailable' turns names off: nothing more is asked and nothing is shown", async () => {
    const fetch = vi.fn(async () => json({ ok: false, reason: "names unavailable" }));
    resetNames({ fetch });
    await checkNames();
    expect(namesStore.get().status).toBe("off");
    wantNames([A], [1]);
    await wait();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(playerNameOf(A)).toBeNull();
  });

  it("a failed read shows nothing new and breaks nothing", async () => {
    const fetch = vi.fn(async () => Promise.reject(new Error("offline")));
    resetNames({ fetch });
    wantNames([A], [1]);
    await wait();
    expect(playerNameOf(A)).toBeNull();
    expect(namesStore.get().status).toBe("unknown");
  });
});

describe("a change", () => {
  function memoryStorage() {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  }

  it("the guest signs it silently with the server's clock; the function's check recovers the guest; the screens update at once", async () => {
    const guest = createGuestProvider({ storage: memoryStorage(), send: async () => null });
    const serverNow = 1_765_600_000;
    let posted: Record<string, unknown> | null = null;
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posted = JSON.parse(String(init.body));
        return json({ ok: true, kind: "player", target: guest.address.toLowerCase(), name: "Ann" });
      }
      expect(init?.cache).toBe("no-store");
      return json({ ok: true, now: serverNow, players: {}, creatures: {} });
    });
    // this browser's clock is 10 minutes slow: the signature still carries the server's time
    resetNames({ fetch, now: () => (serverNow - 600) * 1000 });
    const r = await changeName({ ethereum: guest, account: guest.address }, "player", guest.address, "Ann");
    expect(r).toEqual({ ok: true, name: "Ann" });
    const p = posted as unknown as { kind: string; target: string; name: string; issuedAt: number; signature: string };
    expect(p).toMatchObject({ kind: "player", target: guest.address.toLowerCase(), name: "Ann", issuedAt: serverNow });
    const types = { Name: NAME_TYPES.Name.map((f) => ({ ...f })) };
    expect(verifyTypedData({ ...NAME_DOMAIN }, types, { kind: p.kind, target: p.target, name: p.name, issuedAt: p.issuedAt }, p.signature)).toBe(guest.address);
    expect(playerNameOf(guest.address)).toBe("Ann");
  });

  it("a rule is answered before anything is signed or sent", async () => {
    const fetch = vi.fn(async () => json({ ok: true, now: 1 }));
    resetNames({ fetch });
    const request = vi.fn();
    expect(await changeName({ ethereum: { request }, account: A }, "player", A, "Zama")).toEqual({ ok: false, reason: "That word is reserved" });
    expect(request).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the function's refusal and a rejected signature come back as one plain sentence", async () => {
    const w = new Wallet(Wallet.createRandom().privateKey);
    const signer = { account: w.address, ethereum: { request: async ({ params }: { method: string; params?: unknown[] }) => {
      const t = JSON.parse(String(params![1]));
      delete t.types.EIP712Domain;
      return w.signTypedData(t.domain, t.types, t.message);
    } } };
    resetNames({ fetch: vi.fn(async (_u: string, init?: RequestInit) => (init?.method === "POST" ? json({ ok: false, reason: "name taken" }) : json({ ok: true, now: 5 }))) });
    expect(await changeName(signer, "player", w.address, "Ember")).toEqual({ ok: false, reason: "Name taken." });
    // right after, in the same second: a later time, so the function does not see the same signature time twice
    const times: number[] = [];
    const counting = { account: w.address, ethereum: { request: async (a: { method: string; params?: unknown[] }) => {
      times.push(JSON.parse(String(a.params![1])).message.issuedAt);
      return signer.ethereum.request(a);
    } } };
    await changeName(counting, "player", w.address, "Ember Two");
    await changeName(counting, "player", w.address, "Ember Three");
    expect(times[1]).toBe(times[0]! + 1);
    const rejecting = { account: w.address, ethereum: { request: async () => Promise.reject(Object.assign(new Error("User rejected"), { code: 4001 })) } };
    expect(await changeName(rejecting, "creature", 226, "Ember")).toEqual({ ok: false, reason: "Signature rejected in the wallet." });
    resetNames({ fetch: vi.fn(async () => json({ ok: false, reason: "names unavailable" })) });
    expect(await changeName(signer, "player", w.address, "Ember")).toEqual({ ok: false, reason: "Names are not available on this site right now." });
  });
});

describe("the pencil that opens the name editor", () => {
  it("says what a press does: name it, or change the name it has", () => {
    expect(pencilLabel("creature", false)).toBe("Give it a name");
    expect(pencilLabel("creature", true)).toBe("Rename");
    expect(pencilLabel("player", false)).toBe("Set your name");
    expect(pencilLabel("player", true)).toBe("Change your name");
  });
});
