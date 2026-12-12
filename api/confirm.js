// Vercel function: /api/confirm. POST { "depositId", "cleartexts", "proof" } sends the season vault's
// `confirm(depositId, cleartexts, proof)` from the site's gas key (the same one /api/drip sends from), so a
// browser-wallet player does not sign that last ticket transaction. Anyone may call `confirm` and the vault checks
// the KMS proof; the function dry-runs it first and sends nothing that would revert. The key comes only from the
// DRIP_PRIVATE_KEY environment variable; the vault addresses from the repo's own deployments/sepolia.json
// (`seasonVault`, then the earlier vaults of `seasonEarlier`), never from the request (a request may only pick one of them). Without either it answers "not configured" (never a 500).
import { readFileSync } from "node:fs";
import { Contract, Interface, JsonRpcProvider, Wallet } from "ethers";
import { ABI, MAX_BODY, handlePost } from "./_lib/confirm.js";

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

/**
 * The vaults this function confirms for, from deployments/sepolia.json: `seasonVault` first (the default), then the
 * earlier vaults of `seasonEarlier` (after a switch a pending deposit of the earlier vault can still be relayed).
 * Malformed earlier entries and repeats are left out.
 */
export function vaultsFrom(dep) {
  const earlier = Array.isArray(dep?.seasonEarlier) ? dep.seasonEarlier.map((e) => e?.vault).filter((v) => typeof v === "string" && ADDRESS_RE.test(v)) : [];
  const out = [dep?.seasonVault];
  for (const v of earlier) if (!out.some((x) => typeof x === "string" && x.toLowerCase() === v.toLowerCase())) out.push(v);
  return out;
}

/** The function's own config: the RPCs (api/config.json) and the vaults (deployments/sepolia.json). */
export function readConfig() {
  const api = readJson("./config.json");
  const dep = readJson("../deployments/sepolia.json");
  return { rpcUrls: api.rpcUrls, vaults: vaultsFrom(dep) };
}

const NETWORK_RE = /timeout|failed to fetch|network|ECONN|ENOTFOUND|502|503|504|429|rate limit|missing response|server response/i;

/**
 * The real dependencies, or null when the key variable or a vault address is missing. `config.vaults`: the vaults
 * this server confirms for (the first is the default; the dev server adds its trial vault). `abi`: the dev server
 * passes the ABI of the handlers it loaded.
 */
export function makeDeps(env = process.env, config = readConfig(), abi = ABI) {
  const raw = typeof env.DRIP_PRIVATE_KEY === "string" ? env.DRIP_PRIVATE_KEY.trim() : "";
  const vaults = Array.isArray(config?.vaults) ? config.vaults : [];
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw) || vaults.length === 0 || !vaults.every((v) => typeof v === "string" && ADDRESS_RE.test(v))) return null;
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
    vaults: [...vaults],
    baseFee: () =>
      withRpc(async (p) => {
        const block = await p.getBlock("latest");
        if (!block || block.baseFeePerGas == null) throw new Error("no base fee");
        return block.baseFeePerGas;
      }),
    // the dry run from the gas key: a revert comes back as the vault's error name (or null), a network failure throws
    estimate: async (vault, id, cleartexts, proof) => {
      const data = iface.encodeFunctionData("confirm", [id, cleartexts, proof]);
      try {
        const gas = await withRpc((p) => p.estimateGas({ from: signer.address, to: vault, data }));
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
    send: (vault, id, cleartexts, proof, o) => withRpc((p) => new Contract(vault, abi, signer.connect(p)).confirm(id, cleartexts, proof, o)),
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
