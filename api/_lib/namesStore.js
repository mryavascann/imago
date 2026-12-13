// Where /api/names keeps the names: Upstash Redis over its REST API (plain fetch, no client library), or a store in
// memory (the dev server and the tests). Both offer the same few operations; the handlers (names.js) know nothing else.
// Keys: `imago:names:p:<address>` a player's name, `imago:names:pn:<name in lower case>` the address holding that
// player name (uniqueness), `imago:names:c:<id>` a creature's name, `imago:names:ts:<address>` the signer's last used
// issued-at time (kept a little longer than a signature stays valid), `imago:names:rl:<who>:<hour>` change counters.
// Only basic commands (GET, MGET, SET with NX or EX, DEL, INCR, EXPIRE), so any Redis-compatible REST store serves.
// No URL, token or stored value ever reaches an error message: a failure is the fixed Error("store failed").
import { nameKey } from "./nameRules.js";

export const PREFIX = "imago:names:";
const K = {
  player: (a) => `${PREFIX}p:${a}`,
  holder: (name) => `${PREFIX}pn:${nameKey(name)}`,
  creature: (id) => `${PREFIX}c:${id}`,
  stamp: (a) => `${PREFIX}ts:${a}`,
  count: (who) => `${PREFIX}rl:${who}`,
};
/** Seconds a signer's last issued-at time is kept: longer than a signature is valid, then it has nothing to stop. */
export const STAMP_TTL_S = 900;

const failed = () => new Error("store failed");

/**
 * The Upstash store from the environment: `KV_REST_API_URL` / `KV_REST_API_TOKEN` (Vercel's Upstash integration) or
 * `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`. Null when neither pair is complete.
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} [fetchFn]
 */
export function storeFromEnv(env = {}, fetchFn = globalThis.fetch) {
  const pick = (u, t) => {
    const url = typeof env[u] === "string" ? env[u].trim() : "";
    const token = typeof env[t] === "string" ? env[t].trim() : "";
    return /^https:\/\/[^\s/]+/.test(url) && token ? { url: url.replace(/\/+$/, ""), token } : null;
  };
  const c = pick("KV_REST_API_URL", "KV_REST_API_TOKEN") ?? pick("UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN");
  return c && typeof fetchFn === "function" ? upstashStore({ ...c, fetch: fetchFn }) : null;
}

/**
 * The store over Upstash's REST API: one command is `POST <url>` with `["CMD", ...args]`, several are
 * `POST <url>/pipeline` with a list of them (one round trip, answered in order).
 * @param {{ url: string, token: string, fetch: typeof fetch, timeoutMs?: number }} o
 */
export function upstashStore({ url, token, fetch: fetchFn, timeoutMs = 5000 }) {
  const call = async (path, body) => {
    let res;
    try {
      res = await fetchFn(`${url}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw failed();
    }
    if (!res.ok) throw failed();
    try {
      return await res.json();
    } catch {
      throw failed();
    }
  };
  /** Several commands in one request; each answer's `result` (an answer with `error` fails the whole call). */
  const pipeline = async (cmds) => {
    const out = await call("/pipeline", cmds);
    if (!Array.isArray(out) || out.length !== cmds.length || out.some((r) => !r || typeof r !== "object" || "error" in r)) throw failed();
    return out.map((r) => r.result);
  };
  const one = async (cmd) => (await pipeline([cmd]))[0];
  return rawStore({ pipeline, one });
}

/**
 * The operations over any Redis-like command runner (Upstash above; the commands are plain Redis 6.2).
 * @param {{ pipeline: (cmds: string[][]) => Promise<unknown[]>, one: (cmd: string[]) => Promise<unknown> }} r
 */
function rawStore({ pipeline, one }) {
  const text = (v) => (typeof v === "string" ? v : null);
  return {
    /** The names of these players (addresses in lower case) and creatures (ids); only named ones are in the maps. */
    async read(players, creatures) {
      const keys = [...players.map(K.player), ...creatures.map((id) => K.creature(id))];
      if (keys.length === 0) return { players: {}, creatures: {} };
      const values = await one(["MGET", ...keys]);
      if (!Array.isArray(values) || values.length !== keys.length) throw failed();
      const out = { players: {}, creatures: {} };
      players.forEach((a, i) => {
        const v = text(values[i]);
        if (v) out.players[a] = v;
      });
      creatures.forEach((id, i) => {
        const v = text(values[players.length + i]);
        if (v) out.creatures[String(id)] = v;
      });
      return out;
    },
    /** The signer's last used issued-at time (0: none kept). */
    async lastStamp(address) {
      const v = Number(text(await one(["GET", K.stamp(address)])) ?? 0);
      return Number.isSafeInteger(v) && v > 0 ? v : 0;
    },
    async setStamp(address, issuedAt) {
      await one(["SET", K.stamp(address), String(issuedAt), "EX", String(STAMP_TTL_S)]);
    },
    /** Adds one to each counter (a counter's name carries its time window; it is dropped `ttlSeconds` after its last use). */
    async count(names, ttlSeconds) {
      const cmds = names.flatMap((n) => [
        ["INCR", K.count(n)],
        ["EXPIRE", K.count(n), String(ttlSeconds)],
      ]);
      const out = await pipeline(cmds);
      return names.map((_, i) => Number(out[i * 2]));
    },
    /**
     * Sets (or with "" clears) a player's name. A player name is held by one address at a time: the new one is
     * reserved first (refused as "taken" when another address holds it), the old one is released after.
     * @returns {Promise<"ok" | "taken">}
     */
    async setPlayer(address, name) {
      if (name) {
        const got = await one(["SET", K.holder(name), address, "NX"]);
        if (got !== "OK") {
          const holder = text(await one(["GET", K.holder(name)]));
          if (holder !== address) return "taken";
        }
      }
      const old = text(await one(["GET", K.player(address)]));
      await one(name ? ["SET", K.player(address), name] : ["DEL", K.player(address)]);
      if (old && nameKey(old) !== nameKey(name)) {
        const holder = text(await one(["GET", K.holder(old)]));
        if (holder === address) await one(["DEL", K.holder(old)]);
      }
      return "ok";
    },
    /** Sets (or with "" clears) a creature's name. */
    async setCreature(id, name) {
      await one(name ? ["SET", K.creature(id), name] : ["DEL", K.creature(id)]);
      return "ok";
    },
  };
}

/**
 * The same store in memory: a tiny Redis of the commands above (the dev server's mirror and the tests).
 * @param {{ now?: () => number }} [o] `now` in ms (expiry of the counters and stamps)
 */
export function memoryStore({ now = Date.now } = {}) {
  /** @type {Map<string, { v: string, until: number | null }>} */
  const data = new Map();
  const live = (k) => {
    const e = data.get(k);
    if (e && e.until !== null && e.until <= now()) data.delete(k);
    return data.get(k) ?? null;
  };
  const get = (k) => live(k)?.v ?? null;
  const run = (cmd) => {
    const [op, k, ...a] = cmd;
    switch (op) {
      case "MGET":
        return [k, ...a].map(get);
      case "GET":
        return get(k);
      case "SET": {
        if (a.includes("NX") && get(k) !== null) return null;
        const ex = a.indexOf("EX");
        data.set(k, { v: a[0], until: ex >= 0 ? now() + Number(a[ex + 1]) * 1000 : null });
        return "OK";
      }
      case "DEL":
        return data.delete(k) ? 1 : 0;
      case "INCR": {
        const e = live(k);
        const v = String(Number(e?.v ?? 0) + 1);
        data.set(k, { v, until: e?.until ?? null });
        return Number(v);
      }
      case "EXPIRE": {
        const e = live(k);
        if (!e) return 0;
        e.until = now() + Number(a[0]) * 1000;
        return 1;
      }
      default:
        throw failed();
    }
  };
  const store = rawStore({ pipeline: async (cmds) => cmds.map(run), one: async (cmd) => run(cmd) });
  return Object.assign(store, { /** tests: the raw keys */ dump: () => Object.fromEntries([...data.keys()].filter((k) => live(k)).map((k) => [k, get(k)])) });
}
