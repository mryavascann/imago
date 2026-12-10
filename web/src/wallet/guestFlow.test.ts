// Guest play: the gas endpoint's answers, the start flow (gate -> key -> gas -> funded) and the words a guest reads
// where a real wallet would be asked to confirm.
import { describe, expect, it, vi } from "vitest";
import { GUEST_CLOSED_TEXT, GUEST_FUNDING_TEXT, askDrip, readGate, runGuestStart, walletWords, type Gate } from "./guestFlow";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("the gas endpoint, read by the app", () => {
  it("open only when it says so", async () => {
    expect(await readGate(async () => json({ open: true, reason: "ok" }))).toEqual({ open: true, reason: "ok" });
    expect(await readGate(async () => json({ open: false, reason: "not configured" }))).toEqual({ open: false, reason: "not configured" });
  });

  it("anything else is closed: an HTML page (dev server), a 404, a network error, a malformed answer", async () => {
    expect((await readGate(async () => new Response("<!doctype html><html></html>", { status: 200 }))).open).toBe(false);
    expect((await readGate(async () => new Response("nope", { status: 404 }))).open).toBe(false);
    expect((await readGate(async () => Promise.reject(new TypeError("Failed to fetch")))).open).toBe(false);
    expect((await readGate(async () => json({ open: "yes" }))).open).toBe(false);
  });

  it("asks for gas with the address and nothing else", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ ok: true, tx: "0xabc", amount: "1000" }));
    const r = await askDrip("0x00000000000000000000000000000000000000aa", f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, tx: "0xabc", amount: "1000" });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("/api/drip");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ address: "0x00000000000000000000000000000000000000aa" });
  });

  it("a refusal or a failure is a plain 'not ok'", async () => {
    expect(await askDrip("0x1", async () => json({ ok: false, reason: "daily cap reached" }))).toEqual({ ok: false, reason: "daily cap reached" });
    expect((await askDrip("0x1", async () => new Response("x", { status: 502 }))).ok).toBe(false);
    expect((await askDrip("0x1", async () => Promise.reject(new Error("offline")))).ok).toBe(false);
  });
});

function deps(over: Partial<Parameters<typeof runGuestStart>[0]> = {}) {
  const phases: string[] = [];
  let t = 0;
  let balance = 0n;
  const d = {
    existing: null as string | null,
    gate: vi.fn(async (): Promise<Gate> => ({ open: true, reason: "ok" })),
    connect: vi.fn(async () => "0xG"),
    balance: vi.fn(async () => balance),
    drip: vi.fn(async () => {
      setTimeout(() => (balance = 5n), 0);
      return { ok: true as const, tx: "0xt", amount: "5" };
    }),
    sleep: vi.fn(async (ms: number) => {
      t += ms;
      await new Promise((r) => setTimeout(r, 0));
    }),
    now: () => t,
    onPhase: (p: string) => phases.push(p),
    fundTimeoutMs: 60_000,
    minBalance: 1n,
    pollMs: 3_000,
    ...over,
  };
  return { d, phases, setBalance: (b: bigint) => (balance = b) };
}

describe("starting as a guest", () => {
  it("new visitor: gate open -> key + connect -> gas asked -> waits until funded", async () => {
    const { d, phases } = deps();
    expect(await runGuestStart(d)).toBe("ready");
    expect(d.connect).toHaveBeenCalledOnce();
    expect(d.drip).toHaveBeenCalledWith("0xG");
    expect(phases).toEqual(["checking", "funding", "ready"]);
  });

  it("gate closed: no key is made, nothing is connected", async () => {
    const { d, phases } = deps({ gate: vi.fn(async () => ({ open: false, reason: "daily cap reached" })) });
    expect(await runGuestStart(d)).toBe("closed");
    expect(d.connect).not.toHaveBeenCalled();
    expect(phases.at(-1)).toBe("closed");
  });

  it("a returning guest with gas goes straight on (no gate, no drip)", async () => {
    const { d, setBalance } = deps({ existing: "0xG" });
    setBalance(10n);
    expect(await runGuestStart(d)).toBe("ready");
    expect(d.gate).not.toHaveBeenCalled();
    expect(d.drip).not.toHaveBeenCalled();
  });

  it("a returning guest with an empty balance asks again only when the endpoint allows it", async () => {
    const closed = deps({ existing: "0xG", gate: vi.fn(async () => ({ open: false, reason: "closed" })) });
    expect(await runGuestStart(closed.d)).toBe("closed");
    expect(closed.d.drip).not.toHaveBeenCalled();
    const open = deps({ existing: "0xG" });
    expect(await runGuestStart(open.d)).toBe("ready");
    expect(open.d.drip).toHaveBeenCalledOnce();
  });

  it("the drip refused or the gas never arriving: closed", async () => {
    const refused = deps({ drip: vi.fn(async () => ({ ok: false as const, reason: "address not fresh" })) });
    expect(await runGuestStart(refused.d)).toBe("closed");
    const slow = deps({ drip: vi.fn(async () => ({ ok: true as const, tx: "0x", amount: "1" })) });
    expect(await runGuestStart(slow.d)).toBe("closed");
    expect((slow.d.balance as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(5);
  });

  it("'already dripped' or 'address not fresh': goes on if the balance pays for a transaction, else closed", async () => {
    for (const reason of ["already dripped", "address not fresh"]) {
      const rich = deps({ minBalance: 100n, drip: vi.fn(async () => ({ ok: false as const, reason })) });
      rich.d.balance = vi.fn().mockResolvedValueOnce(0n).mockResolvedValue(150n);
      expect(await runGuestStart(rich.d)).toBe("ready");
      const poor = deps({ minBalance: 100n, drip: vi.fn(async () => ({ ok: false as const, reason })) });
      poor.d.balance = vi.fn().mockResolvedValueOnce(0n).mockResolvedValue(50n);
      expect(await runGuestStart(poor.d)).toBe("closed");
    }
    // any other refusal is closed whatever the balance
    const cap = deps({ minBalance: 1n, drip: vi.fn(async () => ({ ok: false as const, reason: "daily cap reached" })) });
    cap.d.balance = vi.fn().mockResolvedValueOnce(0n).mockResolvedValue(10n ** 18n);
    expect(await runGuestStart(cap.d)).toBe("closed");
  });

  it("a returning guest goes straight on only with enough for a transaction; the drip itself is awaited as any balance > 0", async () => {
    const dust = deps({ existing: "0xG", minBalance: 100n });
    dust.setBalance(3n);
    // 3 wei is not enough: the gate is asked, the drip is asked, and any increase (> 0) counts as arrived
    expect(await runGuestStart(dust.d)).toBe("ready");
    expect(dust.d.drip).toHaveBeenCalledOnce();
  });

  it("a thrown error anywhere ends closed, never unhandled", async () => {
    const { d } = deps({ connect: vi.fn(async () => Promise.reject(new Error("storage full"))) });
    expect(await runGuestStart(d)).toBe("closed");
  });
});

describe("words: a real wallet reads today's text, a guest is never asked to confirm", () => {
  it("real wallets: unchanged", () => {
    const w = walletWords(false);
    expect(w.stepSign).toBe("Sign");
    expect(w.phaseSign).toBe("Awaiting signature");
    expect(w.battleChecking).toBe("Checking the transaction, then opening your wallet…");
    expect(w.battleConfirm).toBe("Confirm the battle in your wallet…");
    expect(w.arenaAwaiting).toBe("Waiting for you to confirm the battle in your wallet…");
    expect(w.arenaDecrypt).toBe("Decrypting your battle signs (your wallet may ask for the decrypt permit once)…");
    expect(w.permitBusy).toBe("Sign the decrypt permit in your wallet (gasless)…");
    expect(w.permitAsk).toBe(true);
    expect(w.reloadedBeforeSent).toBe("The page was reloaded before the battle was sent. If you still confirm it in the wallet, it will appear on the Nest; otherwise start again.");
    expect(w.inFlightPhase("awaiting-signature")).toBe("awaiting signature");
    expect(w.inFlightPhase("sent")).toBe("sent");
  });

  it("guest: no confirm, no wallet window", () => {
    const w = walletWords(true);
    const all = [w.stepSign, w.phaseSign, w.battleChecking, w.battleConfirm, w.arenaAwaiting, w.arenaDecrypt, w.permitBusy, w.reloadedBeforeSent, w.inFlightPhase("awaiting-signature")];
    for (const s of all) expect(s).not.toMatch(/confirm|your wallet|in the wallet/i);
    expect(w.permitAsk).toBe(false);
    expect(w.battleConfirm).toBe("Sending the battle…");
  });

  it("the guest sentences are plain", () => {
    expect(GUEST_CLOSED_TEXT).toBe("Guest play is closed right now. Connect a wallet to play.");
    expect(GUEST_FUNDING_TEXT).toBe("Playing as a guest: no wallet needed. Getting a little test ETH…");
  });
});
