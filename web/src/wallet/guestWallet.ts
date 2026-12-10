// The guest wallet: an EIP-1193 provider that runs in this browser. Its key is made on first use
// (`Wallet.createRandom()`) and kept in localStorage; it signs transactions, typed data (the decryption permit) and
// messages locally, so a guest plays without any wallet window. Reads and the signed raw transaction go to the
// app's public RPC list (`send`, see wallet/guest.ts). Sepolia only.
//
// The key never leaves this module: the provider object exposes only the address, no request carries the key, and
// every error is rebuilt from a short message (with the key's hex scrubbed, should anything ever echo it).
import { Transaction, Wallet, getAddress, getBytes, isHexString, type Eip1193Provider } from "ethers";

export const GUEST_STORAGE_KEY = "imago:guest-wallet";
const SEPOLIA = 11155111;
const SEPOLIA_HEX = "0xaa36a7";
/** The gas estimate gets the same margin the app gives a wallet (game/tx.ts). */
const GAS_MARGIN = (g: bigint) => (g * 13n) / 10n;

/** Read-only methods forwarded to the public RPC (some SDKs read through the wallet). */
const FORWARD = new Set([
  "eth_call",
  "eth_blockNumber",
  "eth_getBalance",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_getTransactionCount",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getCode",
  "eth_getLogs",
  "net_version",
]);

export type KV = Pick<Storage, "getItem" | "setItem">;
export type RpcSend = (method: string, params: unknown[]) => Promise<unknown>;
type Listener = (...args: never[]) => void;

export type GuestProvider = Eip1193Provider & {
  readonly isGuest: true;
  readonly address: `0x${string}`;
  on(event: string, fn: Listener): void;
  removeListener(event: string, fn: Listener): void;
};

type RpcError = Error & { code: number };
const rpcError = (code: number, message: string): RpcError => Object.assign(new Error(message), { code });

const validKey = (k: string | null): k is string => !!k && /^0x[0-9a-fA-F]{64}$/.test(k);

/** A guest key is stored in this browser. */
export function hasGuestKey(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): boolean {
  try {
    return validKey(storage?.getItem(GUEST_STORAGE_KEY) ?? null);
  } catch {
    return false;
  }
}

/** The stored guest's address (null when this browser has no guest key). */
export function guestAccount(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): `0x${string}` | null {
  const k = storage?.getItem(GUEST_STORAGE_KEY) ?? null;
  return validKey(k) ? (new Wallet(k).address as `0x${string}`) : null;
}

function loadOrCreate(storage: KV): Wallet {
  const k = storage.getItem(GUEST_STORAGE_KEY);
  if (validKey(k)) return new Wallet(k);
  const fresh = Wallet.createRandom();
  storage.setItem(GUEST_STORAGE_KEY, fresh.privateKey);
  return new Wallet(fresh.privateKey);
}

/** The guest's tip bounds: 0.0001 gwei (far above Sepolia's going 2 wei, still a rounding error) to 0.01 gwei. */
export const GUEST_TIP = { min: 100_000n, max: 10_000_000n } as const;

/** The guest's EIP-1559 fees: headroom of twice the base fee, plus the going tip within GUEST_TIP. */
export function guestFees(baseFee: bigint, rpcTip: bigint): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const tip = rpcTip < GUEST_TIP.min ? GUEST_TIP.min : rpcTip > GUEST_TIP.max ? GUEST_TIP.max : rpcTip;
  return { maxPriorityFeePerGas: tip, maxFeePerGas: baseFee * 2n + tip };
}

/** What a guest transaction may cost at most, checked before it is signed (a low guest is topped up first). */
export type BeforeSend = (x: { address: string; need: bigint; baseFee: bigint | null }) => Promise<void>;
let beforeSend: BeforeSend | null = null;
/** Installed once by the app (wallet/guest.ts): the provider itself knows nothing of the gas endpoint. */
export function setGuestBeforeSend(fn: BeforeSend | null): void {
  beforeSend = fn;
}

const NONCE_RE = /nonce too low|nonce has already been used|replacement transaction underpriced|nonce.*(expired|too small)/i;
const KNOWN_RE = /already known|known transaction|already imported/i;
const message = (err: unknown) => String((err as { shortMessage?: string })?.shortMessage ?? (err as Error)?.message ?? err);

/**
 * Creates (or loads) this browser's guest key and returns its provider. `send` reaches the public RPC.
 */
export function createGuestProvider({ storage, send }: { storage: KV; send: RpcSend }): GuestProvider {
  const wallet = loadOrCreate(storage);
  const self = wallet.address as `0x${string}`;
  const bare = wallet.privateKey.slice(2).toLowerCase();
  const scrub = (text: string) => text.replace(new RegExp(`(0x)?${bare}`, "gi"), "[hidden]");
  const listeners = new Map<string, Set<Listener>>();
  const mine = (a: unknown) => {
    try {
      return typeof a === "string" && getAddress(a) === self;
    } catch {
      return false;
    }
  };

  // one send at a time: the next nonce is never handed out twice, even while the node lags behind
  let queue: Promise<unknown> = Promise.resolve();
  let nextNonce: number | null = null;

  // The guest pays from a small drip, so it sets its own fee instead of the app's wallet suggestion (whose 0.01 gwei
  // tip floor is ten times Sepolia's base fee and would spend a drip in four battles): twice the base fee plus the
  // network's going tip, kept between GUEST_TIP.min and GUEST_TIP.max. The app's fields are the fallback only.
  let lastBaseFee: bigint | null = null;
  async function fees(tx: TxIn): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    try {
      const [block, tipHex] = await Promise.all([
        send("eth_getBlockByNumber", ["latest", false]) as Promise<{ baseFeePerGas?: string } | null>,
        send("eth_maxPriorityFeePerGas", []) as Promise<string>,
      ]);
      if (block?.baseFeePerGas) {
        lastBaseFee = BigInt(block.baseFeePerGas);
        return guestFees(lastBaseFee, BigInt(tipHex));
      }
    } catch {
      /* fall back to the app's suggestion below */
    }
    if (tx.maxFeePerGas) {
      const max = BigInt(tx.maxFeePerGas);
      const tip = tx.maxPriorityFeePerGas ? BigInt(tx.maxPriorityFeePerGas) : GUEST_TIP.min;
      return { maxFeePerGas: max, maxPriorityFeePerGas: tip > max ? max : tip };
    }
    throw rpcError(-32603, "Guest wallet: the network gave no base fee.");
  }

  async function sendOnce(tx: TxIn): Promise<string> {
    const to = tx.to ? getAddress(tx.to) : null;
    const value = tx.value ? BigInt(tx.value) : 0n;
    const data = tx.data ?? "0x";
    const gasLimit = tx.gas ? BigInt(tx.gas) : GAS_MARGIN(BigInt((await send("eth_estimateGas", [{ from: self, to, data, value: "0x" + value.toString(16) }])) as string));
    const fee = await fees(tx);
    // a low guest is topped up before it signs (wallet/guest.ts; at most one request per few minutes)
    await beforeSend?.({ address: self, need: gasLimit * fee.maxFeePerGas + value, baseFee: lastBaseFee });
    for (let attempt = 0; ; attempt++) {
      const pending = Number(BigInt((await send("eth_getTransactionCount", [self, "pending"])) as string));
      const nonce = nextNonce === null ? pending : Math.max(pending, nextNonce);
      const raw = await wallet.signTransaction({ type: 2, chainId: SEPOLIA, nonce, to, data, value, gasLimit, ...fee });
      const hash = Transaction.from(raw).hash!;
      try {
        await send("eth_sendRawTransaction", [raw]);
      } catch (err) {
        const text = message(err);
        if (KNOWN_RE.test(text)) {
          nextNonce = nonce + 1;
          return hash;
        }
        if (NONCE_RE.test(text) && attempt < 2) {
          // the nonce is taken: if by this very transaction (an earlier broadcast that did go through), it is done;
          // only otherwise sign again at a fresh nonce (never a second copy of the same action)
          const known = await send("eth_getTransactionByHash", [hash]).catch(() => null);
          if (known) {
            nextNonce = nonce + 1;
            return hash;
          }
          nextNonce = null;
          continue;
        }
        throw err;
      }
      nextNonce = nonce + 1;
      return hash;
    }
  }

  async function handle(method: string, params: unknown[]): Promise<unknown> {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [self];
      case "eth_chainId":
        return SEPOLIA_HEX;
      case "net_version":
        return String(SEPOLIA);
      case "wallet_switchEthereumChain": {
        const id = (params[0] as { chainId?: string } | undefined)?.chainId;
        if (!id || Number(BigInt(id)) !== SEPOLIA) throw rpcError(4902, "Guest wallet: Sepolia only.");
        return null;
      }
      case "wallet_revokePermissions":
      case "wallet_requestPermissions":
        return null;
      case "eth_sendTransaction": {
        const tx = params[0] as TxIn | undefined;
        if (!tx || !mine(tx.from)) throw rpcError(4100, "Guest wallet: unknown sender.");
        if (tx.chainId && Number(BigInt(tx.chainId)) !== SEPOLIA) throw rpcError(4901, "Guest wallet: Sepolia only.");
        const run = queue.then(() => sendOnce(tx));
        queue = run.catch(() => undefined);
        return run;
      }
      case "eth_signTypedData_v4": {
        const [addr, raw] = params as [string, string | object];
        if (!mine(addr)) throw rpcError(4100, "Guest wallet: unknown signer.");
        let parsed: { domain: Record<string, unknown>; types: Record<string, { name: string; type: string }[]>; message: Record<string, unknown> };
        try {
          parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as typeof parsed;
        } catch {
          throw rpcError(-32602, "Guest wallet: the typed data is not valid JSON.");
        }
        const types = { ...parsed.types };
        delete types.EIP712Domain;
        return wallet.signTypedData(parsed.domain, types, parsed.message);
      }
      case "personal_sign": {
        const [msg, addr] = params as [string, string];
        if (!mine(addr)) throw rpcError(4100, "Guest wallet: unknown signer.");
        return wallet.signMessage(isHexString(msg) ? getBytes(msg) : msg);
      }
      default:
        if (FORWARD.has(method)) return send(method, params);
        throw rpcError(4200, `Guest wallet: ${method} is not supported.`);
    }
  }

  const provider: GuestProvider = {
    isGuest: true,
    address: self,
    async request({ method, params }: { method: string; params?: unknown[] | Record<string, unknown> }) {
      try {
        return await handle(method, Array.isArray(params) ? params : params ? [params] : []);
      } catch (err) {
        // rebuilt from a short message: no stack or nested object of the signer travels on
        const code = typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : -32603;
        const data = (err as { data?: unknown }).data ?? (err as { info?: { error?: { data?: unknown } } }).info?.error?.data;
        const out = rpcError(code, scrub(message(err)).slice(0, 400));
        if (typeof data === "string" && isHexString(data)) Object.assign(out, { data: scrub(data) });
        out.stack = `${out.name}: ${out.message}`;
        throw out;
      }
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeListener(event, fn) {
      listeners.get(event)?.delete(fn);
    },
  };
  return provider;
}

type TxIn = {
  from?: string;
  to?: string;
  data?: string;
  gas?: string;
  value?: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
  chainId?: string;
};
