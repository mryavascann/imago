// The thin layer around the wallet the SDK signs with: it says when a signature window was really asked for.
import { describe, expect, it, vi } from "vitest";
import { onSignatureAsked, watchWallet } from "./walletWatch";

describe("watchWallet", () => {
  it("passes every call on to the same wallet object, and reports signature requests only", async () => {
    class Wallet {
      #secret = "sig";
      on = vi.fn();
      removeListener = vi.fn();
      async request({ method }: { method: string }) {
        return method === "eth_signTypedData_v4" ? this.#secret : method;
      }
    }
    const wallet = new Wallet();
    const asked = vi.fn();
    const off = onSignatureAsked(wallet, asked);
    const w = watchWallet(wallet);
    expect(await w.request({ method: "eth_accounts" })).toBe("eth_accounts");
    expect(asked).not.toHaveBeenCalled();
    expect(await w.request({ method: "eth_signTypedData_v4", params: [] })).toBe("sig");
    expect(asked).toHaveBeenCalledTimes(1);
    const fn = () => {};
    w.on!("accountsChanged", fn);
    w.removeListener!("accountsChanged", fn);
    expect(wallet.on).toHaveBeenCalledWith("accountsChanged", fn);
    expect(wallet.removeListener).toHaveBeenCalledWith("accountsChanged", fn);
    off();
    await w.request({ method: "eth_signTypedData_v4", params: [] });
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
