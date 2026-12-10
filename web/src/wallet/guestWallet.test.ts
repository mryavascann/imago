// The guest wallet: an EIP-1193 provider that signs in the browser with a key kept in localStorage. Driven here
// through its methods with the network stubbed; the key must never leave it (no request, no error text).
import { Transaction, TypedDataEncoder, Wallet, getAddress, hexlify, toUtf8Bytes, verifyMessage, verifyTypedData } from "ethers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUEST_STORAGE_KEY, GUEST_TIP, createGuestProvider, guestAccount, guestFees, hasGuestKey, setGuestBeforeSend } from "./guestWallet";

const SEPOLIA_HEX = "0xaa36a7";
const GWEI = 1_000_000_000n;

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    map: m,
  };
}

type Call = { method: string; params: unknown[] };

/** A fake public RPC: answers the reads the provider needs, records every call. */
function fakeRpc(over: Partial<Record<string, (params: unknown[]) => unknown>> = {}) {
  const calls: Call[] = [];
  let pending = 7;
  const sent: string[] = [];
  const answers: Record<string, (params: unknown[]) => unknown> = {
    eth_getTransactionCount: () => "0x" + pending.toString(16),
    eth_estimateGas: () => "0x186a0", // 100 000
    eth_getBlockByNumber: () => ({ number: "0x10", baseFeePerGas: "0x" + (2n * GWEI).toString(16) }),
    eth_maxPriorityFeePerGas: () => "0x" + (GWEI / 1000n).toString(16),
    eth_sendRawTransaction: (p) => {
      sent.push(p[0] as string);
      pending++;
      return Transaction.from(p[0] as string).hash;
    },
    eth_call: () => "0x",
    eth_blockNumber: () => "0x10",
    ...over,
  };
  const send = async (method: string, params: unknown[]) => {
    calls.push({ method, params });
    const a = answers[method];
    if (!a) throw new Error(`unexpected ${method}`);
    return a(params);
  };
  return { send, calls, sent, setPending: (n: number) => (pending = n) };
}

let fetchCalls: string[] = [];
beforeEach(() => {
  fetchCalls = [];
  vi.stubGlobal("fetch", async (url: unknown, init?: { headers?: unknown; body?: unknown }) => {
    fetchCalls.push(`${String(url)} ${JSON.stringify(init?.headers ?? {})} ${String(init?.body ?? "")}`);
    return new Response("{}", { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

function setup(over?: Parameters<typeof fakeRpc>[0]) {
  const storage = memoryStorage();
  const rpc = fakeRpc(over);
  const provider = createGuestProvider({ storage, send: rpc.send });
  const key = storage.map.get(GUEST_STORAGE_KEY)!;
  return { storage, rpc, provider, key, address: new Wallet(key).address };
}

describe("guest key", () => {
  it("is created once, kept in localStorage under imago:, and reused", () => {
    const storage = memoryStorage();
    expect(hasGuestKey(storage)).toBe(false);
    expect(guestAccount(storage)).toBeNull();
    const a = createGuestProvider({ storage, send: fakeRpc().send });
    expect(GUEST_STORAGE_KEY.startsWith("imago:")).toBe(true);
    expect(hasGuestKey(storage)).toBe(true);
    const b = createGuestProvider({ storage, send: fakeRpc().send });
    expect(a.address).toBe(b.address);
    expect(guestAccount(storage)).toBe(a.address);
  });

  it("a broken stored value is replaced by a new key", () => {
    const storage = memoryStorage({ [GUEST_STORAGE_KEY]: "nonsense" });
    expect(hasGuestKey(storage)).toBe(false);
    const p = createGuestProvider({ storage, send: fakeRpc().send });
    expect(getAddress(p.address)).toBe(p.address);
    expect(hasGuestKey(storage)).toBe(true);
  });

  it("the provider object carries no key (only the address)", () => {
    const { provider, key } = setup();
    const seen = JSON.stringify(provider, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    expect(seen.toLowerCase()).not.toContain(key.slice(2).toLowerCase());
    expect(Object.keys(provider)).not.toContain("privateKey");
  });
});

describe("guest provider: accounts and chain", () => {
  it("answers accounts, Sepolia only", async () => {
    const { provider, address } = setup();
    expect(await provider.request({ method: "eth_requestAccounts" })).toEqual([address]);
    expect(await provider.request({ method: "eth_accounts" })).toEqual([address]);
    expect(await provider.request({ method: "eth_chainId" })).toBe(SEPOLIA_HEX);
    expect(await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] })).toBeNull();
    await expect(provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x1" }] })).rejects.toMatchObject({ code: 4902 });
    expect(await provider.request({ method: "wallet_revokePermissions", params: [] })).toBeNull();
  });

  it("forwards reads to the public RPC and refuses what it does not know", async () => {
    const { provider, rpc } = setup();
    expect(await provider.request({ method: "eth_blockNumber" })).toBe("0x10");
    expect(rpc.calls.at(-1)).toEqual({ method: "eth_blockNumber", params: [] });
    await expect(provider.request({ method: "eth_sign", params: [] })).rejects.toMatchObject({ code: 4200 });
  });

  it("keeps event listeners (accountsChanged, chainChanged)", () => {
    const { provider } = setup();
    const fn = vi.fn();
    provider.on("accountsChanged", fn);
    provider.removeListener("accountsChanged", fn);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("guest provider: signatures", () => {
  it("signs EIP-712 typed data (v4) that verifies against the guest address", async () => {
    const { provider, address } = setup();
    const domain = { name: "Decryption", version: "1", chainId: 11155111, verifyingContract: "0x0000000000000000000000000000000000000001" };
    const types = { Permit: [{ name: "user", type: "address" }, { name: "start", type: "uint256" }] };
    const message = { user: address, start: 5 };
    const payload = JSON.stringify({ domain, types: { EIP712Domain: [], ...types }, primaryType: "Permit", message });
    const sig = (await provider.request({ method: "eth_signTypedData_v4", params: [address, payload] })) as string;
    expect(verifyTypedData(domain, types, message, sig)).toBe(address);
    expect(TypedDataEncoder.hash(domain, types, message)).toMatch(/^0x/);
    await expect(provider.request({ method: "eth_signTypedData_v4", params: ["0x0000000000000000000000000000000000000002", payload] })).rejects.toMatchObject({ code: 4100 });
  });

  it("personal_sign (hex or text) verifies against the guest address", async () => {
    const { provider, address } = setup();
    const hex = hexlify(toUtf8Bytes("hello imago"));
    const s1 = (await provider.request({ method: "personal_sign", params: [hex, address] })) as string;
    expect(verifyMessage("hello imago", s1)).toBe(address);
    const s2 = (await provider.request({ method: "personal_sign", params: ["plain text", address] })) as string;
    expect(verifyMessage("plain text", s2)).toBe(address);
  });
});

describe("guest provider: transactions", () => {
  const TO = "0x00000000000000000000000000000000000000aa";

  it("fills nonce, gas (+30 %) and EIP-1559 fees, signs locally, sends the raw transaction", async () => {
    const { provider, rpc, address } = setup();
    const hash = await provider.request({ method: "eth_sendTransaction", params: [{ from: address, to: TO, data: "0x1234" }] });
    expect(rpc.sent).toHaveLength(1);
    const tx = Transaction.from(rpc.sent[0]!);
    expect(tx.hash).toBe(hash);
    expect(tx.from).toBe(address);
    expect(tx.chainId).toBe(11155111n);
    expect(tx.type).toBe(2);
    expect(tx.nonce).toBe(7);
    expect(tx.gasLimit).toBe(130_000n);
    // base fee 2 gwei: twice the base fee plus the going tip (0.001 gwei here, inside the guest's bounds)
    expect(tx.maxPriorityFeePerGas).toBe(GWEI / 1000n);
    expect(tx.maxFeePerGas).toBe(4n * GWEI + GWEI / 1000n);
    expect(tx.data).toBe("0x1234");
  });

  it("uses the gas the app passes but sets its own fees (the app's are the fallback when the network gives none)", async () => {
    const { provider, rpc, address } = setup();
    const appTx = { from: address, to: TO, data: "0x", gas: "0x5208", maxFeePerGas: "0x3b9aca00", maxPriorityFeePerGas: "0x989680", value: "0x1" };
    await provider.request({ method: "eth_sendTransaction", params: [appTx] });
    const tx = Transaction.from(rpc.sent[0]!);
    expect(tx.gasLimit).toBe(21_000n);
    expect(tx.maxFeePerGas).toBe(4n * GWEI + GWEI / 1000n);
    expect(tx.maxPriorityFeePerGas).toBe(GWEI / 1000n);
    expect(tx.value).toBe(1n);
    expect(rpc.calls.some((c) => c.method === "eth_estimateGas")).toBe(false);
    const down = setup({ eth_getBlockByNumber: () => Promise.reject(new Error("timeout")) });
    await down.provider.request({ method: "eth_sendTransaction", params: [{ ...appTx, from: down.address }] });
    const fallback = Transaction.from(down.rpc.sent[0]!);
    expect(fallback.maxFeePerGas).toBe(GWEI);
    expect(fallback.maxPriorityFeePerGas).toBe(10_000_000n);
  });

  it("guest fees: the going tip within 0.0001-0.01 gwei; a whole first game fits in the smallest drip", () => {
    expect(GUEST_TIP).toEqual({ min: 100_000n, max: 10_000_000n });
    const base = 850_000n; // Sepolia, 2026-12-11: about 0.00085 gwei
    expect(guestFees(base, 2n)).toEqual({ maxPriorityFeePerGas: 100_000n, maxFeePerGas: 1_800_000n });
    expect(guestFees(base, 5_000_000n).maxPriorityFeePerGas).toBe(5_000_000n);
    expect(guestFees(base, GWEI).maxPriorityFeePerGas).toBe(10_000_000n);
    // measured: hatch 3.4M gas, a battle 10.1-11.1M; with settle and publish a first game stays under 100M gas
    const game = 100_000_000n;
    const minDrip = 300_000_000_000_000n; // GuestGas MIN_DRIP 0.0003 ETH
    expect(game * (base + guestFees(base, 2n).maxPriorityFeePerGas)).toBeLessThan(minDrip / 2n);
    // the app's wallet suggestion (0.01 gwei tip floor) would not: 0.00109 ETH
    expect(game * (base + 10_000_000n)).toBeGreaterThan(minDrip);
  });

  it("sequential and parallel sends never reuse a nonce, even while the node still reports the old pending count", async () => {
    const { provider, rpc, address } = setup({ eth_getTransactionCount: () => "0x7" });
    const send = () => provider.request({ method: "eth_sendTransaction", params: [{ from: address, to: TO, data: "0x" }] });
    await send();
    await Promise.all([send(), send()]);
    expect(rpc.sent.map((r) => Transaction.from(r).nonce)).toEqual([7, 8, 9]);
  });

  it("retries with a fresh pending nonce when the node says the nonce is too low", async () => {
    let n = 0;
    const { provider, rpc, address } = setup({
      eth_getTransactionCount: () => (n === 0 ? "0x3" : "0x5"),
      eth_sendRawTransaction: (p) => {
        if (n++ === 0) throw Object.assign(new Error("nonce too low"), { code: -32000 });
        rpc.sent.push(p[0] as string);
        return Transaction.from(p[0] as string).hash;
      },
    });
    await provider.request({ method: "eth_sendTransaction", params: [{ from: address, to: TO, data: "0x" }] });
    expect(Transaction.from(rpc.sent.at(-1)!).nonce).toBe(5);
  });

  it("before signing, asks the app's hook with what the transaction may cost (a low guest is topped up first)", async () => {
    const order: string[] = [];
    const seen: { need: bigint; baseFee: bigint | null; address: string }[] = [];
    setGuestBeforeSend(async (x) => {
      order.push("hook");
      seen.push(x);
    });
    try {
      const { provider, address } = setup({
        eth_sendRawTransaction: (p) => {
          order.push("send");
          return Transaction.from(p[0] as string).hash;
        },
      });
      await provider.request({ method: "eth_sendTransaction", params: [{ from: address, to: TO, data: "0x", gas: "0x5208", value: "0x2" }] });
      expect(order).toEqual(["hook", "send"]);
      expect(seen[0]).toEqual({ address, need: 21_000n * (4n * GWEI + GWEI / 1000n) + 2n, baseFee: 2n * GWEI });
      // a hook that fails stops the transaction before anything is signed or sent
      setGuestBeforeSend(async () => {
        throw new Error("insufficient funds for this transaction");
      });
      const again = setup({ eth_sendRawTransaction: () => order.push("send2") });
      await expect(again.provider.request({ method: "eth_sendTransaction", params: [{ from: again.address, to: TO, data: "0x", gas: "0x5208" }] })).rejects.toThrow("insufficient funds");
      expect(order).not.toContain("send2");
    } finally {
      setGuestBeforeSend(null);
    }
  });

  it("'nonce too low' for a transaction that did go through (an earlier broadcast): its hash, never a second copy", async () => {
    const raws: string[] = [];
    const { provider, address } = setup({
      eth_getTransactionCount: () => "0x3",
      eth_sendRawTransaction: (p) => {
        raws.push(p[0] as string);
        throw Object.assign(new Error("nonce too low: next nonce 4, tx nonce 3"), { code: -32000 });
      },
      eth_getTransactionByHash: (p) => ({ hash: p[0] }),
    });
    const hash = await provider.request({ method: "eth_sendTransaction", params: [{ from: address, to: TO, data: "0x" }] });
    expect(raws).toHaveLength(1);
    expect(hash).toBe(Transaction.from(raws[0]!).hash);
  });

  it("an 'already known' answer still returns the transaction hash", async () => {
    const { provider, address } = setup({
      eth_sendRawTransaction: () => {
        throw new Error("already known");
      },
    });
    const hash = await provider.request({ method: "eth_sendTransaction", params: [{ from: address, to: TO, data: "0x" }] });
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("refuses another sender and another chain", async () => {
    const { provider, address } = setup();
    await expect(provider.request({ method: "eth_sendTransaction", params: [{ from: "0x0000000000000000000000000000000000000002", to: TO }] })).rejects.toMatchObject({ code: 4100 });
    await expect(provider.request({ method: "eth_sendTransaction", params: [{ from: address, to: TO, chainId: "0x1" }] })).rejects.toMatchObject({ code: 4901 });
  });
});

describe("the key never leaves the provider", () => {
  it("no request (RPC call or fetch: url, headers, body) and no error text contains it", async () => {
    const { provider, rpc, key, address } = setup({
      eth_estimateGas: (p) => {
        throw new Error(`execution reverted ${JSON.stringify(p)}`);
      },
    });
    const errors: string[] = [];
    const attempt = async (method: string, params: unknown[]) => {
      try {
        await provider.request({ method, params });
      } catch (err) {
        const e = err as Error & { code?: number; data?: unknown };
        errors.push(`${e.message} ${String(e.stack)} ${JSON.stringify(e.data ?? null)} ${String(e)}`);
      }
    };
    await attempt("eth_requestAccounts", []);
    await attempt("eth_chainId", []);
    await attempt("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
    await attempt("eth_signTypedData_v4", [address, JSON.stringify({ domain: { name: "x", chainId: 11155111 }, types: { M: [{ name: "a", type: "uint256" }] }, primaryType: "M", message: { a: 1 } })]);
    await attempt("eth_signTypedData_v4", [address, "{not json"]);
    await attempt("personal_sign", ["0x68656c6c6f", address]);
    await attempt("personal_sign", ["0x68656c6c6f", "0x0000000000000000000000000000000000000002"]);
    await attempt("eth_sendTransaction", [{ from: address, to: "0x00000000000000000000000000000000000000aa", data: "0x" }]); // estimate fails
    await attempt("eth_sendTransaction", [{ from: address, to: "0x00000000000000000000000000000000000000aa", data: "0x", gas: "0x5208" }]);
    await attempt("eth_sendTransaction", [{ from: address, to: "not an address", gas: "0x5208" }]);
    await attempt("eth_getBalance", [address, "latest"]); // unknown to the fake: throws
    await attempt("eth_sign", [address, "0x00"]);
    expect(errors.length).toBeGreaterThan(4);
    const bare = key.slice(2).toLowerCase();
    const outgoing = [...rpc.calls.map((c) => JSON.stringify(c)), ...rpc.sent, ...fetchCalls].join("\n").toLowerCase();
    expect(outgoing).not.toContain(bare);
    expect(errors.join("\n").toLowerCase()).not.toContain(bare);
  });
});
