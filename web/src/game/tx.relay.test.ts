// A browser wallet's settle, publish and revealDice (anyone may send them) are sent by the site's gas functions; the
// wallet opens only when they cannot. A guest, any other call and any other contract always go through the wallet.
import { describe, expect, it, vi } from "vitest";

vi.mock("../chain/fees", () => ({ suggestedFeeFields: async () => ({}) }));
vi.mock("../chain/rpc", () => ({ withRead: vi.fn(), waitForReceipt: vi.fn(), noteAccountFunded: vi.fn() }));

const { sendOrRelay } = await import("./tx");

const HASH = "0x" + "a".repeat(64);
const WALLET_HASH = "0x" + "b".repeat(64);
const ARGS = [241, "0x" + "0".repeat(128), "0x0102"];

function wallet() {
  const request = vi.fn(async ({ method }: { method: string }) => (method === "eth_chainId" ? "0xaa36a7" : WALLET_HASH));
  return { ethereum: { request }, account: "0x0000000000000000000000000000000000000001" as const, chainId: 11155111 };
}
const sends = (w: ReturnType<typeof wallet>) => w.ethereum.request.mock.calls.filter(([a]) => a.method === "eth_sendTransaction").length;
const prepared = { data: "0x1234", gas: 500_000n };

describe("sendOrRelay", () => {
  it("a browser wallet's settle, publish or revealDice: the gas function sends it, the wallet opens no window", async () => {
    for (const fn of ["settle", "publish", "revealDice"]) {
      const w = wallet();
      const relay = vi.fn(async () => HASH);
      expect(await sendOrRelay(w, fn, ARGS, prepared, undefined, { relay, guest: false })).toEqual({ hash: HASH, relayed: true });
      expect(relay).toHaveBeenCalledWith(ARGS);
      expect(sends(w)).toBe(0);
    }
  });

  it("a publish without its career cannot be relayed: the wallet sends it", async () => {
    const w = wallet();
    expect((await sendOrRelay(w, "publish", ARGS, prepared, undefined, { guest: false })).relayed).toBe(false);
    expect(sends(w)).toBe(1);
  });

  it("the function refuses or is missing: the wallet sends it as before", async () => {
    for (const fn of ["settle", "publish", "revealDice"]) {
      const w = wallet();
      expect(await sendOrRelay(w, fn, ARGS, prepared, undefined, { relay: async () => null, guest: false })).toEqual({ hash: WALLET_HASH, relayed: false });
      expect(sends(w)).toBe(1);
    }
  });

  it("a guest, another call or another contract: never relayed", async () => {
    const relay = vi.fn(async () => HASH);
    for (const [fn, target, guest] of [
      ["settle", undefined, true],
      ["publish", undefined, true],
      ["revealDice", undefined, true],
      ["battle", undefined, false],
      ["retire", undefined, false],
      ["settle", { to: "0x0000000000000000000000000000000000000002", iface: {} }, false],
    ] as const) {
      const w = wallet();
      expect((await sendOrRelay(w, fn, ARGS, prepared, target as never, { relay, guest })).relayed).toBe(false);
      expect(sends(w)).toBe(1);
    }
    expect(relay).not.toHaveBeenCalled();
  });
});
