// DEV ONLY. A Sepolia-only test wallet for end-to-end play in `vite dev`: the browser side (src/wallet/devWallet.ts,
// imported only under import.meta.env.DEV) announces an EIP-1193 provider "Dev wallet" through EIP-6963 and sends
// every request here. This middleware signs with a TEST key read on the server from the repo-root .env
// (PLAYER6_PRIVATE_KEY, PLAYER7_PRIVATE_KEY, PLAYER8_PRIVATE_KEY). The key never reaches the browser bundle and is never logged.
// It answers only loopback clients, implements only what the app needs and refuses any chain but Sepolia.
// `apply: "serve"`: a production build never loads this plugin (and vite.config.ts fails the build if a trace of
// the dev wallet ends up in the output).
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import { JsonRpcProvider, Wallet, getAddress, toBeHex } from "ethers";
import type { Plugin } from "vite";

export const DEV_WALLET_PATH = "/__dev-wallet/rpc";
const SEPOLIA = 11155111;
const SEPOLIA_HEX = "0xaa36a7";
/** Wallet slots the browser may pick: slot n signs with PLAYER<n>_PRIVATE_KEY. */
const SLOTS = [6, 7, 8] as const;
/** Read-only methods forwarded to the public Sepolia RPC (some SDKs read through the wallet). */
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
  "eth_getCode",
  "eth_getLogs",
  "net_version",
]);

type RpcError = Error & { code?: number };
const rpcError = (code: number, message: string): RpcError => Object.assign(new Error(message), { code });

function loopback(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? "";
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let s = "";
    req.on("data", (c) => {
      s += c;
      if (s.length > 1_000_000) reject(rpcError(-32600, "Request too large."));
    });
    req.on("end", () => resolve(s));
    req.on("error", reject);
  });
}

export function devWallet(envFile: string): Plugin {
  let wallets: Map<number, Wallet> | null = null;
  let provider: JsonRpcProvider | null = null;
  const load = () => {
    if (wallets) return wallets;
    if (!existsSync(envFile)) throw rpcError(4900, "Dev wallet: the repo-root .env is missing.");
    // parsed into a local object: the keys are not copied into process.env
    const env = parseEnv(readFileSync(envFile, "utf8"));
    provider = new JsonRpcProvider(env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com", SEPOLIA, { staticNetwork: true });
    wallets = new Map();
    for (const n of SLOTS) {
      const key = env[`PLAYER${n}_PRIVATE_KEY`];
      if (key) wallets.set(n, new Wallet(key, provider));
    }
    return wallets;
  };

  async function handle(slot: number, method: string, params: unknown[]): Promise<unknown> {
    const w = load().get(slot);
    if (!w) throw rpcError(4900, `Dev wallet ${slot}: PLAYER${slot}_PRIVATE_KEY is not set in .env.`);
    const self = w.address;
    const mine = (a: unknown) => typeof a === "string" && getAddress(a) === self;
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [self];
      case "eth_chainId":
        return SEPOLIA_HEX;
      case "wallet_switchEthereumChain": {
        const id = (params[0] as { chainId?: string } | undefined)?.chainId;
        if (!id || Number(BigInt(id)) !== SEPOLIA) throw rpcError(4902, "Dev wallet: Sepolia only.");
        return null;
      }
      case "wallet_revokePermissions":
        return null;
      case "eth_sendTransaction": {
        const tx = params[0] as { from?: string; to?: string; data?: string; gas?: string; value?: string; maxFeePerGas?: string; maxPriorityFeePerGas?: string; chainId?: string };
        if (!tx || !mine(tx.from)) throw rpcError(4100, "Dev wallet: unknown sender.");
        if (tx.chainId && Number(BigInt(tx.chainId)) !== SEPOLIA) throw rpcError(4901, "Dev wallet: Sepolia only.");
        const sent = await w.sendTransaction({
          to: tx.to,
          data: tx.data,
          value: tx.value ? BigInt(tx.value) : 0n,
          gasLimit: tx.gas ? BigInt(tx.gas) : undefined,
          maxFeePerGas: tx.maxFeePerGas ? BigInt(tx.maxFeePerGas) : undefined,
          maxPriorityFeePerGas: tx.maxPriorityFeePerGas ? BigInt(tx.maxPriorityFeePerGas) : undefined,
          chainId: SEPOLIA,
        });
        return sent.hash;
      }
      case "eth_signTypedData_v4": {
        const [addr, raw] = params as [string, string | object];
        if (!mine(addr)) throw rpcError(4100, "Dev wallet: unknown signer.");
        const data = (typeof raw === "string" ? JSON.parse(raw) : raw) as { domain: Record<string, unknown>; types: Record<string, unknown[]>; message: Record<string, unknown> };
        const types = { ...data.types } as Record<string, { name: string; type: string }[]>;
        delete types.EIP712Domain;
        return w.signTypedData(data.domain, types, data.message);
      }
      case "personal_sign": {
        const [msg, addr] = params as [string, string];
        if (!mine(addr)) throw rpcError(4100, "Dev wallet: unknown signer.");
        return w.signMessage(msg.startsWith("0x") ? Buffer.from(msg.slice(2), "hex") : msg);
      }
      default:
        if (FORWARD.has(method)) return provider!.send(method, params);
        throw rpcError(4200, `Dev wallet: ${method} is not supported.`);
    }
  }

  return {
    name: "imago-dev-wallet",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(DEV_WALLET_PATH, (req: IncomingMessage, res: ServerResponse) => {
        const reply = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        };
        if (!loopback(req) || req.method !== "POST") return reply(403, { error: { code: 4100, message: "Dev wallet: localhost only." } });
        void (async () => {
          let id: unknown = null;
          try {
            const body = JSON.parse(await readBody(req)) as { id?: unknown; slot?: number; method?: string; params?: unknown[] };
            id = body.id ?? null;
            const slot = Number(body.slot);
            if (!SLOTS.includes(slot as 6)) throw rpcError(4100, "Dev wallet: unknown slot.");
            const result = await handle(slot, String(body.method), Array.isArray(body.params) ? body.params : []);
            reply(200, { id, result: typeof result === "bigint" ? toBeHex(result) : result });
          } catch (err) {
            const e = err as RpcError & { shortMessage?: string };
            // the message of an ethers error never contains the key; keep it short
            reply(200, { id, error: { code: typeof e.code === "number" ? e.code : -32000, message: e.shortMessage ?? e.message ?? "Dev wallet error." } });
          }
        })();
      });
    },
  };
}
