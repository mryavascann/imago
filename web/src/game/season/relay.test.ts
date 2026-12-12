// The browser wallet's relayed confirm: one POST to /api/confirm with the proof; a hash back, or null (the wallet
// sends it as before). "unknown deposit" right after our own buy is a lagging node: asked again a few times.
import { describe, expect, it, vi } from "vitest";
import { CONFIRM_URL, LAG_TRIES, relayConfirm } from "./relay";

const VAULT = "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027" as const;
const HASH = "0x" + "ab".repeat(32);
const P = { cleartexts: "0x01" as const, proof: "0x02" as const };
const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("relayConfirm", () => {
  it("posts the deposit, the proof and the vault; returns the transaction hash", async () => {
    const fetch = vi.fn((_u: string, _i: RequestInit) => answer({ ok: true, tx: HASH }));
    expect(await relayConfirm(VAULT, { depositId: 9 }, P, { fetch })).toBe(HASH);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(CONFIRM_URL);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ depositId: 9, cleartexts: "0x01", proof: "0x02", vault: VAULT });
  });

  it("null when refused, busy, not configured, unavailable, malformed or unreachable", async () => {
    for (const f of [
      () => answer({ ok: false, reason: "refused" }),
      () => answer({ ok: false, reason: "busy" }, 409),
      () => answer({ ok: false, reason: "not configured" }),
      () => answer({ ok: false, reason: "unavailable" }, 503),
      () => answer({ ok: true, tx: "0x12" }),
      () => Promise.resolve(new Response("<html>", { status: 404 })),
      () => Promise.reject(new Error("offline")),
    ]) {
      const fetch = vi.fn(f);
      expect(await relayConfirm(VAULT, { depositId: 9 }, P, { fetch, wait: async () => {} })).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it("'unknown deposit' (a node without our buy block yet) is asked again, a few times at most", async () => {
    const wait = vi.fn(async () => {});
    const once = vi.fn().mockImplementationOnce(() => answer({ ok: false, reason: "unknown deposit" })).mockImplementation(() => answer({ ok: true, tx: HASH }));
    expect(await relayConfirm(VAULT, { depositId: 9 }, P, { fetch: once, wait })).toBe(HASH);
    expect(once).toHaveBeenCalledTimes(2);
    const always = vi.fn(() => answer({ ok: false, reason: "unknown deposit" }));
    expect(await relayConfirm(VAULT, { depositId: 9 }, P, { fetch: always, wait })).toBeNull();
    expect(always).toHaveBeenCalledTimes(LAG_TRIES);
  });
});
