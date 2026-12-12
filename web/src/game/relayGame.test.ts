// The site's gas functions send a browser wallet's `publish` and `revealDice`; anything but a clear "sent" answer falls
// back to the wallet (null).
import { describe, expect, it, vi } from "vitest";
import { PUBLISH_URL, REVEAL_URL, relayPublish, relayReveal } from "./relayGame";

const HASH = "0x" + "a".repeat(64);
const CALL = { creatureIds: [59, 60], battleIds: [44], cleartexts: "0x" + "0".repeat(448), proof: "0x0102" } as const;
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const sent = (f: ReturnType<typeof answer>) => {
  const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
  return { url, method: init.method, body: JSON.parse(init.body as string) as unknown };
};

describe("relayed publish and dice reveal", () => {
  it("publish: the career, the ids, the values and the proof, nothing else (the handles stay here)", async () => {
    const f = answer({ ok: true, tx: HASH });
    expect(await relayPublish(59, { ...CALL, creatureIds: [59, 60], battleIds: [44], handles: ["0x1"] } as never, { fetch: f })).toBe(HASH);
    expect(sent(f)).toEqual({ url: PUBLISH_URL, method: "POST", body: { career: 59, ...CALL } });
  });

  it("revealDice: the battle number alone", async () => {
    const f = answer({ ok: true, tx: HASH });
    expect(await relayReveal([199], { fetch: f })).toBe(HASH);
    expect(sent(f)).toEqual({ url: REVEAL_URL, method: "POST", body: { battleId: 199 } });
    expect(await relayReveal([], { fetch: f })).toBeNull();
    expect(await relayReveal(["199"], { fetch: f })).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a refusal, a malformed answer or a network failure: null (the wallet sends it)", async () => {
    const bodies = [{ ok: false, reason: "already published" }, { ok: false, reason: "unavailable" }, { ok: true, tx: "0x12" }, { ok: true }, null];
    for (const b of bodies) {
      expect(await relayPublish(59, CALL as never, { fetch: answer(b) })).toBeNull();
      expect(await relayReveal([199], { fetch: answer(b) })).toBeNull();
    }
    expect(await relayReveal([199], { fetch: vi.fn(async () => new Response("<html>", { status: 404 })) })).toBeNull();
    expect(await relayPublish(59, CALL as never, { fetch: vi.fn(async () => Promise.reject(new Error("offline"))) })).toBeNull();
  });
});
