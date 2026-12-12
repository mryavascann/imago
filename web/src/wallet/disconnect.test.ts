// Disconnect wipes this browser's decryption permit of a real wallet's account, while the wallet still answers with
// that account (before the permission is revoked). A guest keeps its permit with its key.
import { beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const clearPermits = vi.fn(async () => {
  order.push("clear");
});
vi.mock("../fhe/api", () => ({ clearPermits: (...a: unknown[]) => clearPermits(...(a as [])) }));

const mem = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});

const { disconnect, walletStore, GUEST_RDNS } = await import("./wallet");

function select(rdns: string) {
  const provider = {
    request: vi.fn(async ({ method }: { method: string }) => {
      order.push(method);
      return null;
    }),
  };
  walletStore.set((s) => ({ ...s, selected: { info: { uuid: rdns, name: rdns, icon: "", rdns }, provider }, account: "0x0000000000000000000000000000000000000001", chainId: 11155111 }));
  return provider;
}

describe("disconnect", () => {
  beforeEach(() => {
    order.length = 0;
    clearPermits.mockClear();
  });

  it("a real wallet: the app forgets it at once, the permit is wiped, then the wallet's permission is revoked", async () => {
    const p = select("io.metamask");
    const done = disconnect();
    expect(walletStore.get().account).toBeUndefined();
    await done;
    expect(clearPermits).toHaveBeenCalledWith(p);
    expect(order).toEqual(["clear", "wallet_revokePermissions"]);
  });

  it("a guest keeps its permit (its key stays in this browser)", async () => {
    select(GUEST_RDNS);
    await disconnect();
    expect(clearPermits).not.toHaveBeenCalled();
    expect(order).toEqual(["wallet_revokePermissions"]);
  });
});
