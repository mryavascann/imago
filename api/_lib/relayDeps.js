// The real dependencies of the relayed game calls (/api/publish, /api/reveal): the gas key of /api/drip, /api/confirm
// and /api/settle (DRIP_PRIVATE_KEY, the environment only) and the game of the repo's deployments/sepolia.json, never
// of the request.
import { readFileSync } from "node:fs";
import { Contract, FetchRequest, Interface, JsonRpcProvider, Wallet, toBeHex, zeroPadValue } from "ethers";

const SEPOLIA = 11155111;
const DEFAULT_RPCS = ["https://ethereum-sepolia-rpc.publicnode.com", "https://1rpc.io/sepolia", "https://sepolia.gateway.tenderly.co"];
/**
 * Where the publication events are read, in order. `blocks`: how far back one request reaches (null: the game's whole
 * history). Measured on 12 December 2026: the first serves the whole history in one request, the second the last
 * ~10,000 blocks ("pruned history unavailable" beyond), which covers a career finished in the last day.
 */
export const LOG_NODES = [
  { url: "https://sepolia.gateway.tenderly.co", blocks: null },
  { url: "https://ethereum-sepolia-rpc.publicnode.com", blocks: 9_900 },
];
const READ_TIMEOUT_MS = 8_000;

export const GAME_ABI = [
  "function publish(uint256[] creatureIds, uint256[] battleIds, bytes cleartexts, bytes proof)",
  "function revealDice(uint256 battleId)",
  "function getCreature(uint256 id) view returns ((address owner, uint8 mode, uint8 status, uint8 endReason, bool seed, uint8 battlesPlayed, uint8 wins, uint8 hearts, uint16 defenses, uint32 opponent, uint8 arena, bool inPool, uint8 evolvedAt, uint8 evoClass, uint8 guessElement, uint8 guessAffinity, uint8 element, uint8 form, int16 cardX2, int16 scoreX2, uint32 lastBattle, bool lastBattleSettled, uint32 setupBattle, uint64 lastActive, bool popped, uint32[6] battles, uint32[3] candidates, uint8 seedKind, uint32 reservedFor) v)",
  "function getBattle(uint256 battleId) view returns ((uint32 challenger, uint32 defender, uint32 defenderSetup, uint8 arena, uint8 battleNo, bool evolved, bool defenderEvolved, bool settled, bool challengerWins, bool diceRevealed, bool autoEvolve, uint8 weakHit, bytes32 winner, bytes32 setup, bytes32 dice))",
  "event Retired(uint256 indexed id, uint8 reason, int16 scoreX2)",
  "event CreaturePublished(uint256 indexed id, uint8 element, uint8 affinity, uint8[5] seedSetup)",
  "event BattlePublished(uint256 indexed battleId, uint8[5] setup, bool withDice, uint8[11] dice)",
  "error UnknownCreature(uint256 id)",
  "error UnknownBattle(uint256 battleId)",
  "error NotRetired(uint256 id)",
  "error NothingToPublish(uint256 id)",
  "error NotBothRetired(uint256 battleId)",
  "error DiceAlreadyRevealed(uint256 battleId)",
  "error InvalidKMSSignatures()",
];

function readJson(rel) {
  try {
    return JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
  } catch {
    return {};
  }
}

/** The functions' config: the RPCs (api/config.json), the game and its first block (deployments/sepolia.json). */
export function readConfig() {
  const dep = readJson("../../deployments/sepolia.json");
  return { rpcUrls: readJson("../config.json").rpcUrls, game: dep.game, deployBlock: dep.deployBlock };
}

const NETWORK_RE = /timeout|failed to fetch|network|ECONN|ENOTFOUND|502|503|504|429|rate limit|missing response|server response/i;
const networkFailure = (err) => NETWORK_RE.test(String(err?.shortMessage ?? err?.message ?? ""));
const revertData = (err) => {
  const raw = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  return typeof raw === "string" ? raw : null;
};

/** The real dependencies, or null when the key variable or the game's record is missing. */
export function makeRelayDeps(env = process.env, config = readConfig()) {
  const raw = typeof env.DRIP_PRIVATE_KEY === "string" ? env.DRIP_PRIVATE_KEY.trim() : "";
  const { game, deployBlock } = config ?? {};
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw) || typeof game !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(game) || !Number.isSafeInteger(deployBlock)) return null;
  let signer;
  try {
    signer = new Wallet(raw.startsWith("0x") ? raw : `0x${raw}`);
  } catch {
    return null;
  }
  const options = { staticNetwork: true, batchMaxCount: 1 };
  const urls = Array.isArray(config.rpcUrls) && config.rpcUrls.length ? config.rpcUrls : DEFAULT_RPCS;
  const providers = urls.map((u) => new JsonRpcProvider(u, SEPOLIA, options));
  // a read or a send goes to the first RPC that answers; only network-type failures move on to the next
  const withRpc = async (fn) => {
    let last;
    for (const p of providers) {
      try {
        return await fn(p);
      } catch (err) {
        last = err;
        if (!networkFailure(err)) throw err;
      }
    }
    throw last;
  };
  const iface = new Interface(GAME_ABI);
  const errorName = (err) => {
    try {
      return iface.parseError(revertData(err))?.name ?? null;
    } catch {
      return null;
    }
  };
  /** A view of one id; null when the game reverts (there is no such id). */
  const view = async (fn, id) => {
    const data = iface.encodeFunctionData(fn, [id]);
    try {
      return iface.decodeFunctionResult(fn, await withRpc((p) => p.call({ to: game, data })))[0];
    } catch (err) {
      if (revertData(err)) return null;
      throw err;
    }
  };
  const events = ["Retired", "CreaturePublished", "BattlePublished"];
  const logNodes = LOG_NODES.map(({ url, blocks }) => {
    // one quick try per node: a rate limit moves on to the next node instead of waiting inside ethers
    const request = new FetchRequest(url);
    request.timeout = READ_TIMEOUT_MS;
    request.setThrottleParams({ maxAttempts: 1 });
    const p = new JsonRpcProvider(request, SEPOLIA, options);
    return async (ids) => {
      const fromBlock = blocks === null ? deployBlock : Math.max(deployBlock, (await p.getBlockNumber()) - blocks);
      const topics = [events.map((e) => iface.getEvent(e).topicHash), ids.map((id) => zeroPadValue(toBeHex(id), 32))];
      const logs = await p.getLogs({ address: game, topics, fromBlock, toBlock: "latest" });
      return logs.map((l) => {
        const e = iface.parseLog(l);
        return { name: e.name, id: Number(e.args[0]), ...(e.name === "BattlePublished" ? { withDice: e.args.withDice } : {}) };
      });
    };
  });
  return {
    baseFee: () =>
      withRpc(async (p) => {
        const block = await p.getBlock("latest");
        if (!block || block.baseFeePerGas == null) throw new Error("no base fee");
        return block.baseFeePerGas;
      }),
    balance: () => withRpc((p) => p.getBalance(signer.address)),
    creature: async (id) => {
      const c = await view("getCreature", id);
      return c && { status: Number(c.status), seed: c.seed, battles: [...c.battles].map(Number) };
    },
    battle: async (id) => {
      const b = await view("getBattle", id);
      return b && { challenger: Number(b.challenger), defender: Number(b.defender), defenderSetup: Number(b.defenderSetup), diceRevealed: b.diceRevealed };
    },
    logNodes,
    // the dry run from the gas key: a revert comes back as the game's error name (or null), a network failure throws
    estimate: async (fn, args) => {
      const data = iface.encodeFunctionData(fn, args);
      try {
        return { ok: true, gas: await withRpc((p) => p.estimateGas({ from: signer.address, to: game, data })) };
      } catch (err) {
        const name = errorName(err);
        if (!name && networkFailure(err)) throw new Error("rpc unavailable");
        return { ok: false, error: name };
      }
    },
    pendingNonce: () => withRpc((p) => p.getTransactionCount(signer.address, "pending")),
    send: (fn, args, o) => withRpc((p) => new Contract(game, GAME_ABI, signer.connect(p))[fn](...args, o)),
    log: (line) => console.log(line),
  };
}

/** A Vercel POST handler around `handlePost`; the dependencies are made at the first request. */
export function relayEntry(handlePost) {
  let deps;
  return async (request) => {
    const length = Number(request.headers.get("content-length") ?? 0);
    const text = length > 16_384 ? "" : await request.text().catch(() => "");
    const { status, body } = await handlePost(text, deps === undefined ? (deps = makeRelayDeps()) : deps);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  };
}
