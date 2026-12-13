// /api/names, the logic: player and creature names kept by the site (never on chain). GET reads names in batches;
// POST sets or clears one name, authorised by an EIP-712 signature of the wallet (nameRules.js has the message). Pure
// functions over injected dependencies (the store of namesStore.js, a read-only creature view, a logger). Every answer
// is a fixed short string; no request body, stored value or library error reaches a response or a log line.
import { getAddress, id as keccakText, verifyTypedData } from "ethers";
import { NAME_DOMAIN, NAME_SKEW_S, NAME_TYPES, NAME_WINDOW_S, checkName, nameTarget } from "./nameRules.js";

export const TEXT = {
  unavailable: "names unavailable",
  badRequest: "bad request",
  tooMany: "too many in one request",
  badSignature: "bad signature",
  notSigner: "a player name is set by its own wallet",
  stale: "signature too old, sign again",
  future: "signature from the future, check the clock",
  replay: "signature already used, sign again",
  rate: "too many changes, try again in an hour",
  noCreature: "no such creature",
  notOwner: "not your creature",
  seed: "seed creatures keep their kind's name",
  taken: "name taken",
  failed: "failed, try again",
};

/** Most players and most creatures one read may ask for. */
export const MAX_READ = 60;
/** Changes per hour, per signing address and per caller. */
export const RATE = { perHour: 10, windowSeconds: 3600 };
export const MAX_BODY = 600;
/** Cache of a read (the browser and Vercel's edge): a few seconds. */
export const READ_CACHE = "public, max-age=5, s-maxage=5";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ID_RE = /^[1-9][0-9]{0,9}$/;
const SIG_RE = /^0x([0-9a-fA-F]{128}|[0-9a-fA-F]{130})$/;

const reply = (status, body, cache = "no-store") => ({ status, body, cache });

/**
 * @typedef {{
 *   store: {
 *     read: (players: string[], creatures: number[]) => Promise<{ players: Record<string, string>, creatures: Record<string, string> }>,
 *     lastStamp: (address: string) => Promise<number>,
 *     setStamp: (address: string, issuedAt: number) => Promise<void>,
 *     count: (names: string[], ttlSeconds: number) => Promise<number[]>,
 *     setPlayer: (address: string, name: string) => Promise<"ok" | "taken">,
 *     setCreature: (id: number, name: string) => Promise<"ok">,
 *   },
 *   creature: (id: number) => Promise<{ owner: string, seed: boolean } | null>,
 *   log: (line: string) => void,
 * }} NamesDeps
 */

/** `a,b,c` into the distinct non-empty parts, or null when one is malformed. */
function list(raw, re) {
  if (raw === null || raw === "") return [];
  const parts = raw.split(",");
  if (parts.some((p) => !re.test(p))) return null;
  return [...new Set(parts)];
}

/**
 * GET `?players=0x..,0x..&creatures=12,34`: the names of these (only the named ones are listed), with the server's
 * clock (`now`, seconds: a change is signed with it). Without either list it answers the clock alone (not cached).
 * @param {string} search the query string
 * @param {NamesDeps | null} deps
 * @param {() => number} now ms
 */
export async function handleGet(search, deps, now = Date.now) {
  if (!deps) return reply(200, { ok: false, reason: TEXT.unavailable });
  let q;
  try {
    q = new URLSearchParams(typeof search === "string" ? search : "");
  } catch {
    return reply(400, { ok: false, reason: TEXT.badRequest });
  }
  const players = list(q.get("players"), ADDRESS_RE);
  const creatures = list(q.get("creatures"), ID_RE);
  if (!players || !creatures) return reply(400, { ok: false, reason: TEXT.badRequest });
  if (players.length > MAX_READ || creatures.length > MAX_READ) return reply(400, { ok: false, reason: TEXT.tooMany });
  const clock = Math.floor(now() / 1000);
  if (players.length === 0 && creatures.length === 0) return reply(200, { ok: true, now: clock, players: {}, creatures: {} });
  try {
    const got = await deps.store.read(
      players.map((a) => a.toLowerCase()),
      creatures.map(Number),
    );
    return reply(200, { ok: true, now: clock, players: got.players, creatures: got.creatures }, READ_CACHE);
  } catch {
    deps.log("names: read failed");
    return reply(503, { ok: false, reason: TEXT.failed });
  }
}

/** Parses `{ kind, target, name, issuedAt, signature }` and nothing else. */
export function parseChange(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_BODY) return null;
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return null;
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const keys = Object.keys(b).sort().join(",");
  if (keys !== "issuedAt,kind,name,signature,target") return null;
  if (b.kind !== "player" && b.kind !== "creature") return null;
  // the target as signed: exactly its one spelling (nameRules.nameTarget), so a change has one message only
  if (typeof b.target !== "string" || nameTarget(b.kind, b.target) !== b.target) return null;
  if (typeof b.name !== "string" || b.name.length > 64) return null;
  if (!Number.isSafeInteger(b.issuedAt) || b.issuedAt <= 0) return null;
  if (typeof b.signature !== "string" || !SIG_RE.test(b.signature)) return null;
  return { kind: b.kind, target: b.target, name: b.name, issuedAt: b.issuedAt, signature: b.signature };
}

/** The signer of a change (checksummed), or null when the signature does not recover. */
export function signerOf(c) {
  try {
    const types = { Name: NAME_TYPES.Name.map((f) => ({ ...f })) };
    return getAddress(verifyTypedData({ ...NAME_DOMAIN }, types, { kind: c.kind, target: c.target, name: c.name, issuedAt: c.issuedAt }, c.signature));
  } catch {
    return null;
  }
}

/** The caller as a counter's name: a short hash of its IP (the IP itself is never stored). */
export const callerKey = (ip) => keccakText(`imago-names:${typeof ip === "string" && ip ? ip : "unknown"}`).slice(2, 18);

/**
 * POST: one change, signed by the wallet. In order: the shape, the name rules, the signature, its time window, the
 * signer's right to the target, a replay, the rate, the chain (a creature: owned by the signer and not a seed), then
 * the store (a player name must be free).
 * @param {string} text the body
 * @param {string} ip the caller's address (only its hash is kept, in the rate counter)
 * @param {NamesDeps | null} deps
 * @param {() => number} now ms
 */
export async function handlePost(text, ip, deps, now = Date.now) {
  if (!deps) return reply(200, { ok: false, reason: TEXT.unavailable });
  const c = parseChange(text);
  if (!c) return reply(400, { ok: false, reason: TEXT.badRequest });
  const rule = checkName(c.name);
  if (!rule.ok) return reply(200, { ok: false, reason: rule.reason });
  const signer = signerOf(c);
  if (!signer) return reply(400, { ok: false, reason: TEXT.badSignature });
  const clock = Math.floor(now() / 1000);
  if (clock - c.issuedAt > NAME_WINDOW_S) return reply(200, { ok: false, reason: TEXT.stale });
  if (c.issuedAt - clock > NAME_SKEW_S) return reply(200, { ok: false, reason: TEXT.future });
  const who = signer.toLowerCase();
  if (c.kind === "player" && c.target !== who) return reply(200, { ok: false, reason: TEXT.notSigner });

  try {
    if (c.issuedAt <= (await deps.store.lastStamp(who))) return reply(200, { ok: false, reason: TEXT.replay });
    const hour = Math.floor(clock / RATE.windowSeconds);
    const counts = await deps.store.count([`a:${who}:${hour}`, `i:${callerKey(ip)}:${hour}`], RATE.windowSeconds);
    if (counts.some((n) => !(n <= RATE.perHour))) return reply(429, { ok: false, reason: TEXT.rate });
    // the signature is used up from here on, whatever follows
    await deps.store.setStamp(who, c.issuedAt);
  } catch {
    deps.log("names: store failed");
    return reply(503, { ok: false, reason: TEXT.failed });
  }

  if (c.kind === "creature") {
    let cr;
    try {
      cr = await deps.creature(Number(c.target));
    } catch {
      deps.log("names: creature read failed");
      return reply(503, { ok: false, reason: TEXT.failed });
    }
    if (!cr) return reply(200, { ok: false, reason: TEXT.noCreature });
    if (cr.seed) return reply(200, { ok: false, reason: TEXT.seed });
    if (typeof cr.owner !== "string" || cr.owner.toLowerCase() !== who) return reply(200, { ok: false, reason: TEXT.notOwner });
  }

  try {
    const done = c.kind === "player" ? await deps.store.setPlayer(who, c.name) : await deps.store.setCreature(Number(c.target), c.name);
    if (done === "taken") return reply(200, { ok: false, reason: TEXT.taken });
  } catch {
    deps.log("names: store failed");
    return reply(503, { ok: false, reason: TEXT.failed });
  }
  return reply(200, { ok: true, kind: c.kind, target: c.target, name: c.name });
}
