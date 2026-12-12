// The site's gas function sends a browser wallet's standalone settle; anything but a clear "sent" answer falls back to
// the wallet (null).
import { describe, expect, it, vi } from "vitest";
import { SETTLE_URL, relaySettle, settleArgs } from "./relaySettle";

const CLEAR = "0x" + "0".repeat(127) + "1";
const PROOF = "0x01" + "ab".repeat(65) + "00";
const HASH = "0x" + "a".repeat(64);
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("relaySettle", () => {
  it("posts exactly the battle id, the cleartexts and the proof to /api/settle; returns the hash of a sent settle", async () => {
    const f = answer({ ok: true, tx: HASH });
    expect(await relaySettle([241, CLEAR, PROOF], { fetch: f })).toBe(HASH);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SETTLE_URL);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ battleId: 241, cleartexts: CLEAR, proof: PROOF });
  });

  it("a bigint battle id is sent as a number", async () => {
    const f = answer({ ok: true, tx: HASH });
    expect(await relaySettle([241n, CLEAR, PROOF], { fetch: f })).toBe(HASH);
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).battleId).toBe(241);
  });

  it("every refusal, a malformed answer or a network failure: null (the wallet sends it)", async () => {
    for (const body of [
      { ok: false, reason: "refused" },
      { ok: false, reason: "already settled" },
      { ok: false, reason: "paused" },
      { ok: false, reason: "not configured" },
      { ok: true, tx: "0x12" },
      { ok: true },
      null,
    ])
      expect(await relaySettle([241, CLEAR, PROOF], { fetch: answer(body) })).toBeNull();
    expect(await relaySettle([241, CLEAR, PROOF], { fetch: vi.fn(async () => Promise.reject(new Error("offline"))) })).toBeNull();
    expect(await relaySettle([241, CLEAR, PROOF], { fetch: vi.fn(async () => new Response("<html>", { status: 404 })) })).toBeNull();
  });

  it("arguments that are not a settle's: nothing is asked", async () => {
    const f = answer({ ok: true, tx: HASH });
    for (const args of [[], [0, CLEAR, PROOF], [1.5, CLEAR, PROOF], ["241", CLEAR, PROOF], [241, CLEAR], [241, 5, PROOF], [241, CLEAR, PROOF, 1]])
      expect(await relaySettle(args, { fetch: f })).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(settleArgs([7, CLEAR, PROOF])).toEqual({ battleId: 7, cleartexts: CLEAR, proof: PROOF });
  });
});
