// Vercel function: /api/drip. Guest players get a small amount of Sepolia test gas, once per fresh address, from the
// GuestGas contract (its limits live on-chain). GET says whether guest play is open; POST { "address": "0x…" } sends
// the drip. The function takes only the address. The drip key comes only from the DRIP_PRIVATE_KEY environment
// variable; the contract address from ./config.json. Without either it answers "not configured" (never a 500).
import { readFileSync } from "node:fs";
import { Contract, Interface, JsonRpcProvider, Wallet, getAddress, hexlify, randomBytes } from "ethers";
import { ABI, handleGet, handlePost } from "./_lib/drip.js";

const SEPOLIA = 11155111;
/** Gas limit of the fee-carrying reads (canDrip, the drip estimate): a drip uses about 435k. */
export const CALL_GAS = 1_000_000n;
const DEFAULT_RPCS = ["https://ethereum-sepolia-rpc.publicnode.com", "https://1rpc.io/sepolia", "https://sepolia.gateway.tenderly.co"];

function readConfig() {
  try {
    return JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));
  } catch {
    return {};
  }
}

const NETWORK_RE = /timeout|failed to fetch|network|ECONN|ENOTFOUND|502|503|504|429|rate limit|missing response|server response/i;

/**
 * The real dependencies, or null when the key variable or the contract address is missing. `abi`: the dev server
 * passes the ABI of the handlers it loaded (Node caches this file's own import of them).
 */
export function makeDeps(env = process.env, config = readConfig(), abi = ABI) {
  const raw = typeof env.DRIP_PRIVATE_KEY === "string" ? env.DRIP_PRIVATE_KEY.trim() : "";
  const address = config?.guestGas;
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw) || typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
  let signer;
  try {
    signer = new Wallet(raw.startsWith("0x") ? raw : `0x${raw}`);
  } catch {
    return null;
  }
  const urls = Array.isArray(config.rpcUrls) && config.rpcUrls.length ? config.rpcUrls : DEFAULT_RPCS;
  const providers = urls.map((u) => new JsonRpcProvider(u, SEPOLIA, { staticNetwork: true, batchMaxCount: 1 }));
  // a read or a send goes to the first RPC that answers; only network-type failures move on to the next
  const withRpc = async (fn) => {
    let last;
    for (const p of providers) {
      try {
        return await fn(p);
      } catch (err) {
        last = err;
        if (!NETWORK_RE.test(String(err?.shortMessage ?? err?.message ?? ""))) throw err;
      }
    }
    throw last;
  };
  const iface = new Interface(abi);
  const latestBaseFee = () =>
    withRpc(async (p) => {
      const block = await p.getBlock("latest");
      if (!block || block.baseFeePerGas == null) throw new Error("no base fee");
      return block.baseFeePerGas;
    });
  // a view read with explicit fee fields (from = the drip key): the node then runs it at the real base fee. The gas
  // limit and the tip are explicit and small: without a limit the node prices the call at its own gas cap (tens of
  // millions) and refuses it whenever cap x fee exceeds the drip key's balance.
  const feeFields = async () => {
    const base = await latestBaseFee();
    return { from: signer.address, gasLimit: CALL_GAS, maxFeePerGas: base * 2n + 1n, maxPriorityFeePerGas: 1n };
  };
  let dripperOk; // read once per instance: the contract's dripper never changes
  return {
    isDripper: async () => (dripperOk ??= (await withRpc((p) => new Contract(address, abi, p).dripper())) === signer.address),
    baseFee: latestBaseFee,
    canDrip: async (to) => {
      const fees = await feeFields();
      return withRpc((p) => new Contract(address, abi, p).canDrip(to, fees));
    },
    // a fee-carrying call of drip(to) from the drip key: maps a revert to its reason before anything is sent (an
    // estimate would run at base fee 0, where the amount is the minimum and a top-up can look like NotLow)
    checkDrip: async (to) => {
      const fees = await feeFields();
      try {
        await withRpc((p) => p.call({ to: address, data: iface.encodeFunctionData("drip", [to]), ...fees }));
        return { ok: true };
      } catch (err) {
        const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
        let name = null;
        try {
          name = typeof data === "string" ? (iface.parseError(data)?.name ?? null) : null;
        } catch {
          name = null;
        }
        if (!name && NETWORK_RE.test(String(err?.shortMessage ?? err?.message ?? ""))) throw new Error("rpc unavailable");
        return { ok: false, error: name };
      }
    },
    pendingNonce: () => withRpc((p) => p.getTransactionCount(signer.address, "pending")),
    drip: (to, nonce, gasLimit) => withRpc((p) => new Contract(address, abi, signer.connect(p)).drip(to, { nonce, gasLimit })),
    randomAddress: () => getAddress(hexlify(randomBytes(20))),
    normalize: (a) => getAddress(a),
    log: (line) => console.log(line),
  };
}

let deps;
const getDeps = () => (deps === undefined ? (deps = makeDeps()) : deps);

const respond = ({ status, body }) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function GET() {
  return respond(await handleGet(getDeps()));
}

export async function POST(request) {
  const length = Number(request.headers.get("content-length") ?? 0);
  const text = length > 1024 ? "" : await request.text().catch(() => "");
  return respond(await handlePost(text, getDeps()));
}
