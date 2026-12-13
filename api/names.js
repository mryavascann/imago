// Vercel function: /api/names. Display names of players and creatures, kept by the site in Upstash Redis (never on
// chain, no transaction). GET `?players=0x..,0x..&creatures=12,34` reads names in a batch; POST
// `{ kind, target, name, issuedAt, signature }` sets or clears one, signed by the wallet (EIP-712, _lib/nameRules.js).
// For a creature the game is read (read-only, the RPCs of api/config.json, the game of deployments/sepolia.json): the
// signer must own it and it must not be a seed. The store's URL and token come only from the environment
// (KV_REST_API_URL / KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN); without them every
// answer is { ok: false, reason: "names unavailable" } and the web app shows addresses as before.
import { Interface, JsonRpcProvider } from "ethers";
import { handleGet, handlePost, MAX_BODY } from "./_lib/names.js";
import { storeFromEnv } from "./_lib/namesStore.js";
import { GAME_ABI, readConfig } from "./_lib/relayDeps.js";

const SEPOLIA = 11155111;
const DEFAULT_RPCS = ["https://ethereum-sepolia-rpc.publicnode.com", "https://1rpc.io/sepolia", "https://sepolia.gateway.tenderly.co"];
const NETWORK_RE = /timeout|failed to fetch|network|ECONN|ENOTFOUND|502|503|504|429|rate limit|missing response|server response/i;

/**
 * The creature view of the game (owner and seed flag), or null without a game address. Read-only: no key.
 * @param {{ rpcUrls?: string[], game?: string }} config
 */
export function creatureReader(config) {
  const game = config?.game;
  if (typeof game !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(game)) return null;
  const urls = Array.isArray(config.rpcUrls) && config.rpcUrls.length ? config.rpcUrls : DEFAULT_RPCS;
  const providers = urls.map((u) => new JsonRpcProvider(u, SEPOLIA, { staticNetwork: true, batchMaxCount: 1 }));
  const iface = new Interface(GAME_ABI);
  return async (id) => {
    const data = iface.encodeFunctionData("getCreature", [id]);
    let last;
    for (const p of providers) {
      try {
        const c = iface.decodeFunctionResult("getCreature", await p.call({ to: game, data }))[0];
        return { owner: c.owner, seed: c.seed };
      } catch (err) {
        // a revert (UnknownCreature) is an answer: there is no such creature
        const raw = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
        if (typeof raw === "string" && raw.length > 2) return null;
        last = err;
        if (!NETWORK_RE.test(String(err?.shortMessage ?? err?.message ?? ""))) throw new Error("read failed");
      }
    }
    throw last ? new Error("read failed") : new Error("no rpc");
  };
}

/**
 * The real dependencies, or null when the store variables (or the game's address) are missing. `over.store`: the dev
 * server passes its store in memory.
 */
export function makeDeps(env = process.env, config = readConfig(), over = {}) {
  const store = over.store ?? storeFromEnv(env);
  const creature = over.creature ?? creatureReader(config);
  if (!store || !creature) return null;
  return { store, creature, log: (line) => console.log(line) };
}

let deps;
const getDeps = () => (deps === undefined ? (deps = makeDeps()) : deps);

const respond = ({ status, body, cache }) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": cache } });

/** The caller's IP as Vercel passes it (only its hash is kept, in a rate counter). */
export function callerIp(request) {
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim();
  const fwd = request.headers.get("x-forwarded-for");
  return fwd ? fwd.split(",")[0].trim() : "";
}

export async function GET(request) {
  return respond(await handleGet(new URL(request.url).search, getDeps()));
}

export async function POST(request) {
  const length = Number(request.headers.get("content-length") ?? 0);
  const text = length > MAX_BODY ? "" : await request.text().catch(() => "");
  return respond(await handlePost(text, callerIp(request), getDeps()));
}
