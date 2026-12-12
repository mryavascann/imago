// The common path of the calls the site's gas key sends for a player (/api/publish, /api/reveal): shape first, then
// the limits (daily cap, balance floor, fee cap), then the call's own check on chain, then the dry run, then one send.
// The limits are those of /api/settle. Every answer is a fixed short string; no error text from a library or the
// chain, no request body, no environment value and no key ever reaches a response or a log line.
import { DAILY_CAP, HOLD_MS, MAX_FEE, MIN_BALANCE, TIP, feesFor, isNonceError } from "./settle.js";

export { DAILY_CAP, HOLD_MS, MAX_FEE, MIN_BALANCE, TIP };

export const TEXT = {
  notConfigured: "not configured",
  badRequest: "bad request",
  busy: "busy",
  alreadyPublished: "already published",
  alreadyRevealed: "already revealed",
  notRetired: "not retired",
  refused: "refused",
  gasPriceTooHigh: "gas price too high",
  paused: "paused",
  unavailable: "unavailable",
  failed: "failed",
};

/** Largest id of the game (creature and battle ids are uint32). */
const MAX_ID = 2 ** 32 - 1;
export const isId = (v) => Number.isSafeInteger(v) && v >= 1 && v <= MAX_ID;
export const hexBytes = (v) => (typeof v === "string" && v.length % 2 === 0 && /^0x[0-9a-fA-F]*$/.test(v) ? (v.length - 2) / 2 : -1);

/** The JSON object of a body of at most `max` characters with exactly these keys, or null. */
export function parseObject(text, keys, max) {
  if (typeof text !== "string" || text.length === 0 || text.length > max) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const own = Object.keys(body);
  return own.length === keys.length && keys.every((k) => own.includes(k)) ? body : null;
}

/** Per instance: until when an item is busy (checking or sending: Infinity; sent: HOLD_MS after), and today's sends. */
export const newState = () => ({ busy: new Map(), count: { day: "", n: 0 } });

const NONCE_ATTEMPTS = 3;
const reply = (status, body) => ({ status, body });

/**
 * @typedef {{
 *   baseFee: () => Promise<bigint>,
 *   balance: () => Promise<bigint>,
 *   creature: (id: number) => Promise<{ status: number; seed: boolean; battles: number[] } | null>,
 *   battle: (id: number) => Promise<{ challenger: number; defender: number; defenderSetup: number; diceRevealed: boolean } | null>,
 *   logNodes: ((ids: number[]) => Promise<{ name: string; id: number; withDice?: boolean }[]>)[],
 *   estimate: (fn: string, args: unknown[]) => Promise<{ ok: true; gas: bigint } | { ok: false; error: string | null }>,
 *   pendingNonce: () => Promise<number>,
 *   send: (fn: string, args: unknown[], o: { nonce: number; gasLimit: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }) => Promise<{ hash: string }>,
 *   log: (line: string) => void,
 * }} RelayDeps
 */

/**
 * Runs one request. `spec`:
 *   name      prefix of the log lines;
 *   parse     text -> request, or null;
 *   item      request -> the item it is about ("battle 7"): one request per item at a time, named in the log line;
 *   check     (request, deps) -> { refuse } or { units }: what the transaction writes; a unit just sent is refused as
 *             busy for HOLD_MS (its transaction may not be visible on chain yet);
 *   call      request -> { fn, args } of the game contract;
 *   maxGas    an estimate above it is refused;
 *   reverts   the game's errors with an answer of their own.
 */
export async function handleRelay(spec, text, /** @type {RelayDeps | null} */ deps, state, now = Date.now) {
  const no = (reason, status = 200) => reply(status, { ok: false, reason });
  if (!deps) return no(TEXT.notConfigured);
  const req = spec.parse(text);
  if (!req) return no(TEXT.badRequest, 400);
  const { busy, count } = state;
  const day = new Date(now()).toISOString().slice(0, 10);
  if (count.day !== day) {
    count.day = day;
    count.n = 0;
  }
  if (count.n >= DAILY_CAP) return no(TEXT.paused);
  const isBusy = (k) => (busy.get(k) ?? 0) > now();
  const item = spec.item(req);
  if (isBusy(item)) return no(TEXT.busy, 409);
  for (const [k, until] of busy) if (until <= now()) busy.delete(k);
  busy.set(item, Infinity);
  try {
    const { fn, args } = spec.call(req);
    let fees;
    let est;
    let units;
    try {
      if ((await deps.balance()) < MIN_BALANCE) {
        deps.log(`${spec.name}: refused (balance floor)`);
        return no(TEXT.paused);
      }
      fees = feesFor(await deps.baseFee());
      if (!fees) return no(TEXT.gasPriceTooHigh);
      const c = await spec.check(req, deps);
      if (c.refuse) {
        deps.log(`${spec.name}: refused (${c.refuse})`);
        return no(c.refuse);
      }
      units = c.units;
      if (units.some((u) => isBusy(`sent ${u}`))) return no(TEXT.busy, 409);
      est = await deps.estimate(fn, args);
    } catch {
      deps.log(`${spec.name}: chain read failed`);
      return no(TEXT.unavailable, 503);
    }
    if (!est.ok || BigInt(est.gas) > spec.maxGas) {
      const reason = (!est.ok && Object.hasOwn(spec.reverts, est.error ?? "") && spec.reverts[est.error]) || TEXT.refused;
      deps.log(`${spec.name}: refused (${est.ok ? "gas" : reason})`);
      return no(reason);
    }
    // the estimate plus 30 % (as the web app does), never above the cap
    const padded = (BigInt(est.gas) * 13n) / 10n;
    const gasLimit = padded > spec.maxGas ? spec.maxGas : padded;
    for (let attempt = 1; ; attempt++) {
      try {
        const nonce = await deps.pendingNonce();
        const tx = await deps.send(fn, args, { nonce, gasLimit, ...fees });
        count.n++;
        for (const u of units) busy.set(`sent ${u}`, now() + HOLD_MS);
        deps.log(`${spec.name}: sent ${item} (tx ${tx.hash})`);
        return reply(200, { ok: true, tx: tx.hash });
      } catch (err) {
        if (isNonceError(err) && attempt < NONCE_ATTEMPTS) {
          deps.log(`${spec.name}: nonce taken, retrying (${attempt})`);
          continue;
        }
        deps.log(`${spec.name}: send failed (${typeof err?.code === "string" ? err.code.replace(/[^A-Z_]/g, "").slice(0, 32) : "error"})`);
        return no(TEXT.failed, 502);
      }
    }
  } finally {
    busy.delete(item);
  }
}
