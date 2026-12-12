// Guest play: the gas endpoint's answers, the start flow (gate -> key -> gas -> funded) and the words a guest reads
// where a real wallet would be asked to confirm.
import { describe, expect, it, vi } from "vitest";
import { CHOICE_GUEST, CHOICE_WALLET, DESKTOP_NOTE, GUEST_CLOSED_TEXT, NO_WALLET_DESKTOP, noWalletWords, GUEST_FUNDING_TEXT, TOP_UP_GAP_MS, askDrip, dripAmount, gateRetryDelay, isLow, readGate, runGuestStart, topUpIfLow, walletWords, type Drip, type Gate } from "./guestFlow";

describe("topping a low guest up (GuestGasV2)", () => {
  const MIN = 300_000_000_000_000n;
  it("mirrors the contract: a full drip follows the base fee within [0.0003, 0.005] ETH; low = balance x 4 < full drip", () => {
    expect(dripAmount(0n)).toBe(MIN);
    expect(dripAmount(1_950_000n)).toBe(877_500_000_000_000n); // 450M x 1.95M wei
    expect(dripAmount(10n ** 9n)).toBe(5_000_000_000_000_000n);
    expect(isLow(74_999_999_999_999n, 26_000n)).toBe(true); // 0.0003 / 4 = 0.000075
    expect(isLow(75_000_000_000_000n, 26_000n)).toBe(false);
    expect(isLow(200_000_000_000_000n, 1_950_000n)).toBe(true); // at the expensive base fee the threshold rises
  });

  function deps(over: Partial<Parameters<typeof topUpIfLow>[2]> & { balances?: bigint[] } = {}) {
    let t = 0;
    const balances = [...(over.balances ?? [10n ** 13n, 10n ** 13n, 3n * 10n ** 14n])];
    const asked: number[] = [];
    const phases: string[] = [];
    let funded = 0;
    const d = {
      balance: vi.fn(async () => (balances.length > 1 ? balances.shift()! : balances[0]!)),
      gate: vi.fn(async (): Promise<Gate> => ({ open: true, reason: "ok" })),
      drip: vi.fn(async (): Promise<Drip> => ({ ok: true, tx: "0xt", amount: "1" })),
      sleep: async (ms: number) => void (t += ms),
      now: () => t,
      lastAskAt: null as number | null,
      onAsk: (at: number) => asked.push(at),
      onPhase: (p: string) => phases.push(p),
      onFunded: () => void funded++,
      pollMs: 3_000,
      timeoutMs: 90_000,
      ...over,
    };
    return { d, asked, phases, funded: () => funded };
  }

  it("a low guest asks once, waits until the balance rises, opens the funding window, then goes on", async () => {
    const h = deps();
    expect(await topUpIfLow(10n ** 12n, 26_000n, h.d)).toBe("topped");
    expect(h.d.drip).toHaveBeenCalledOnce();
    expect(h.asked).toHaveLength(1);
    expect(h.funded()).toBe(1);
    expect(h.phases).toEqual(["funding", "idle"]);
  });

  it("a failed first balance read does not fail the player's transaction: it goes on (cannot tell)", async () => {
    const h = deps({ balance: vi.fn(async () => Promise.reject(new Error("rpc down"))) });
    expect(await topUpIfLow(10n ** 12n, 26_000n, h.d)).toBe("enough");
    expect(h.d.drip).not.toHaveBeenCalled();
  });

  it("a guest that is not low and can pay goes straight on (no request)", async () => {
    const h = deps({ balances: [2n * 10n ** 14n] });
    expect(await topUpIfLow(10n ** 12n, 26_000n, h.d)).toBe("enough");
    expect(h.d.gate).not.toHaveBeenCalled();
    expect(h.d.drip).not.toHaveBeenCalled();
  });

  it("'address has enough' from the endpoint: goes on quietly", async () => {
    const h = deps({ drip: vi.fn(async (): Promise<Drip> => ({ ok: false, reason: "address has enough" })) });
    expect(await topUpIfLow(10n ** 15n, 26_000n, h.d)).toBe("enough");
  });

  it("no more drips / cap / gas price / empty / closed endpoint: short only when the next transaction cannot be paid", async () => {
    for (const reason of ["no more drips for this address", "daily cap reached", "gas price too high", "empty"]) {
      const pays = deps({ drip: vi.fn(async (): Promise<Drip> => ({ ok: false, reason })) });
      expect(await topUpIfLow(10n ** 12n, 26_000n, pays.d)).toBe("enough");
      const cannot = deps({ drip: vi.fn(async (): Promise<Drip> => ({ ok: false, reason })) });
      expect(await topUpIfLow(10n ** 15n, 26_000n, cannot.d)).toBe("short");
    }
    const closed = deps({ gate: vi.fn(async () => ({ open: false, reason: "not configured" })) });
    expect(await topUpIfLow(10n ** 15n, 26_000n, closed.d)).toBe("short");
    expect(closed.d.drip).not.toHaveBeenCalled();
  });

  it("at most one request per gap, never a loop; a top-up that never arrives ends after the timeout", async () => {
    const recent = deps({ lastAskAt: 0 });
    expect(await topUpIfLow(10n ** 12n, 26_000n, recent.d)).toBe("enough");
    expect(recent.d.drip).not.toHaveBeenCalled();
    const later = deps({ lastAskAt: -TOP_UP_GAP_MS });
    expect(await topUpIfLow(10n ** 12n, 26_000n, later.d)).toBe("topped");
    const never = deps({ balances: [10n ** 13n] });
    expect(await topUpIfLow(10n ** 15n, 26_000n, never.d)).toBe("short");
    expect(never.d.drip).toHaveBeenCalledOnce();
    expect((never.d.balance as ReturnType<typeof vi.fn>).mock.calls.length).toBeLessThanOrEqual(32);
  });
});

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

  it("an 'unavailable' answer (network trouble) is read again a few times with growing gaps; a real 'closed' answer stays", () => {
    const unavailable = { open: false, reason: "unavailable" };
    const delays = [0, 1, 2, 3, 4, 5].map((k) => gateRetryDelay(unavailable, k));
    const tries = delays.filter((x): x is number => x !== null);
    expect(tries.length).toBeGreaterThanOrEqual(2);
    expect(tries.length).toBeLessThanOrEqual(5);
    for (let k = 1; k < tries.length; k++) expect(tries[k]!).toBeGreaterThan(tries[k - 1]!);
    expect(delays.at(-1)).toBeNull();
    expect(gateRetryDelay({ open: false, reason: "not configured" }, 0)).toBeNull();
    expect(gateRetryDelay({ open: false, reason: "daily cap reached" }, 0)).toBeNull();
    expect(gateRetryDelay({ open: true, reason: "ok" }, 0)).toBeNull();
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
    expect(w.permitBusy).toBe("Sign the decrypt permit in your wallet (gasless)…");
    expect(w.sentForYou).toBe("The game sends this Sepolia testnet transaction for you: no wallet window, unless that fails.");
    expect(w.sentForYouEach).toBe("The game sends these Sepolia testnet transactions for you, one after the other: no wallet window, unless that fails.");
    expect(w.why("the battle")).toBe("Your wallet opens to confirm the battle: a Sepolia testnet transaction, paid in test ETH.");
    expect(w.reloadedBeforeSent).toBe("The page was reloaded before the battle was sent. If you still confirm it in the wallet, it will appear on the Nest; otherwise start again.");
    expect(w.inFlightPhase("awaiting-signature")).toBe("awaiting signature");
    expect(w.inFlightPhase("sent")).toBe("sent");
  });

  it("guest: no confirm, no wallet window", () => {
    const w = walletWords(true);
    const all = [w.stepSign, w.phaseSign, w.battleChecking, w.battleConfirm, w.arenaAwaiting, w.permitBusy, w.reloadedBeforeSent, w.inFlightPhase("awaiting-signature")];
    for (const s of all) expect(s).not.toMatch(/confirm|your wallet|in the wallet/i);
    expect(w.why("the battle")).toBeNull();
    expect(w.sentForYou).toBeNull();
    expect(w.sentForYouEach).toBeNull();
    expect(w.battleConfirm).toBe("Sending the battle…");
  });

  it("the choice says the trade-off in a few plain words, never a count of windows", () => {
    expect(CHOICE_GUEST).toBe("Guest: no wallet windows; the key stays in this browser.");
    expect(CHOICE_WALLET).toBe("Your wallet: the creature belongs to your wallet, and your wallet confirms each move.");
    for (const s of [CHOICE_GUEST, CHOICE_WALLET]) expect(s).not.toMatch(/\d|once|twice/);
  });

  it("the guest sentences are plain", () => {
    expect(GUEST_CLOSED_TEXT).toBe("Guest play is closed right now. Connect a wallet to play.");
    expect(GUEST_FUNDING_TEXT).toBe("Playing as a guest: no wallet needed. Getting a little test ETH…");
  });
});

describe("no wallet in this browser", () => {
  it("a desktop keeps its sentence", () => {
    expect(noWalletWords({ phone: false, host: "playimago.xyz", guest: true })).toBe(NO_WALLET_DESKTOP);
    expect(NO_WALLET_DESKTOP).toBe("No wallet found in this browser. On a phone, open this page in your wallet app's browser (MetaMask, Rabby, Coinbase Wallet).");
  });
  it("a phone is told where to open the site, and the guest way when it is open", () => {
    expect(noWalletWords({ phone: true, host: "playimago.xyz", guest: true })).toBe("No wallet app here. Open playimago.xyz in your wallet app's own browser (MetaMask, Phantom), or play as a guest.");
    expect(noWalletWords({ phone: true, host: "playimago.xyz", guest: false })).toBe("No wallet app here. Open playimago.xyz in your wallet app's own browser (MetaMask, Phantom).");
  });
  it("the phone sentence stays short: two lines of a narrow menu", () => {
    expect(noWalletWords({ phone: true, host: "playimago.xyz", guest: true }).length).toBeLessThanOrEqual(120);
  });
  it("the desktop note is one short line", () => {
    expect(DESKTOP_NOTE).toBe("Best on a desktop browser. On a phone, play as a guest.");
  });
});
