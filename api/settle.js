// Vercel function: /api/settle. POST { "battleId", "cleartexts", "proof" } sends the game's
// `settle(battleId, cleartexts, proof)` from the site's gas key (the one /api/drip and /api/confirm send from), so a
// browser-wallet player does not sign the transaction that writes a battle's result. Anyone may call `settle` and the
// game checks the KMS proof; the function dry-runs it first and sends nothing that would revert. The key comes only
// from the DRIP_PRIVATE_KEY environment variable; the game address from the repo's own deployments/sepolia.json
// (`game`), never from the request. Without either it answers "not configured" (never a 500).
import { readFileSync } from "node:fs";
import { Contract, Interface, JsonRpcProvider, Wallet } from "ethers";
import { ABI, MAX_BODY, handlePost } from "./_lib/settle.js";

const SEPOLIA = 11155111;
const DEFAULT_RPCS = ["https://ethereum-sepolia-rpc.publicnode.com", "https://1rpc.io/sepolia", "https://sepolia.gateway.tenderly.co"];
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function readJson(rel) {
  try {
    return JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
  } catch {
    return {};
  }
}

/** The function's own config: the RPCs (api/config.json) and the game (deployments/sepolia.json). */
export function readConfig() {
  const api = readJson("./config.json");
  const dep = readJson("../deployments/sepolia.json");
  return { rpcUrls: api.rpcUrls, game: dep.game };
}

const NETWORK_RE = /timeout|failed to fetch|network|ECONN|ENOTFOUND|502|503|504|429|rate limit|missing response|server response/i;

/** The real dependencies, or null when the key variable or the game address is missing. */
export function makeDeps(env = process.env, config = readConfig(), abi = ABI) {
  const raw = typeof env.DRIP_PRIVATE_KEY === "string" ? env.DRIP_PRIVATE_KEY.trim() : "";
  const game = config?.game;
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw) || typeof game !== "string" || !ADDRESS_RE.test(game)) return null;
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
  return {
    game,
    baseFee: () =>
      withRpc(async (p) => {
        const block = await p.getBlock("latest");
        if (!block || block.baseFeePerGas == null) throw new Error("no base fee");
        return block.baseFeePerGas;
      }),
    balance: () => withRpc((p) => p.getBalance(signer.address)),
    // the dry run from the gas key: a revert comes back as the game's error name (or null), a network failure throws
    estimate: async (id, cleartexts, proof) => {
      const data = iface.encodeFunctionData("settle", [id, cleartexts, proof]);
      try {
        const gas = await withRpc((p) => p.estimateGas({ from: signer.address, to: game, data }));
        return { ok: true, gas };
      } catch (err) {
        const raw = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
        let name = null;
        try {
          name = typeof raw === "string" ? (iface.parseError(raw)?.name ?? null) : null;
        } catch {
          name = null;
        }
        if (!name && NETWORK_RE.test(String(err?.shortMessage ?? err?.message ?? ""))) throw new Error("rpc unavailable");
        return { ok: false, error: name };
      }
    },
    pendingNonce: () => withRpc((p) => p.getTransactionCount(signer.address, "pending")),
    send: (id, cleartexts, proof, o) => withRpc((p) => new Contract(game, abi, signer.connect(p)).settle(id, cleartexts, proof, o)),
    log: (line) => console.log(line),
  };
}

let deps;
const getDeps = () => (deps === undefined ? (deps = makeDeps()) : deps);

const respond = ({ status, body }) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function POST(request) {
  const length = Number(request.headers.get("content-length") ?? 0);
  const text = length > MAX_BODY ? "" : await request.text().catch(() => "");
  return respond(await handlePost(text, getDeps()));
}
