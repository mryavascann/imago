// /api/drip, the logic: pure functions over injected dependencies (the GuestGas contract, the drip key's pending
// nonce, a logger). The entry (api/drip.js) wires the real ones. Every answer is a fixed short string; no error text
// from a library, no environment value and no key ever reaches a response or a log line.

/** GuestGasV2.canDrip reasons, as the app reads them. */
export const REASONS = { 0: "ok", 1: "gas price too high", 2: "daily cap reached", 3: "empty", 4: "no more drips for this address", 5: "address has enough" };

/**
 * Fixed gas limit of the `drip` transaction. An estimate cannot be trusted for it: estimation runs at base fee 0, where
 * the drip amount is the minimum and a top-up can be refused as NotLow. GuestGas v1's first drip used 435k on Sepolia
 * (new storage); V2 writes the same kind of slots plus a counter.
 */
export const DRIP_GAS = 600_000n;

export const TEXT = {
  notConfigured: "not configured",
  badRequest: "bad request",
  badAddress: "invalid address",
  unavailable: "unavailable",
  failed: "failed",
  closed: "closed",
};

export const ABI = [
  "function dripper() view returns (address)",
  "function canDrip(address to) view returns (bool ok, uint8 reason, uint256 send)",
  "function drips(address) view returns (uint256)",
  "function drip(address to)",
  "event Dripped(address indexed to, uint256 sent, uint256 count)",
  "error NotDripper()",
  "error GasPriceTooHigh(uint256 baseFee)",
  "error DailyCapReached(uint256 day)",
  "error Underfunded(uint256 balance, uint256 send)",
  "error DripsUsed(address to)",
  "error NotLow(address to, uint256 balance)",
  "error SendFailed(address to)",
];

const MAX_BODY = 512;
const NONCE_ATTEMPTS = 3;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO = /^0x0{40}$/;

const reasonText = (code) => REASONS[Number(code)] ?? TEXT.closed;

/**
 * GuestGas's own gas rule (its public constants). A plain `eth_call` runs with base fee 0, so the contract's view
 * never reports "gas price too high" there: the function reads the latest base fee itself and applies the rule.
 */
export const GAS_RULE = { GAMES_GAS: 450_000_000n, ONE_GAME_GAS: 150_000_000n, MIN_DRIP: 300_000_000_000_000n, MAX_DRIP: 5_000_000_000_000_000n };
export function gasRule(baseFee) {
  const b = BigInt(baseFee);
  const raw = GAS_RULE.GAMES_GAS * b;
  const amount = raw < GAS_RULE.MIN_DRIP ? GAS_RULE.MIN_DRIP : raw > GAS_RULE.MAX_DRIP ? GAS_RULE.MAX_DRIP : raw;
  return { tooHigh: GAS_RULE.ONE_GAME_GAS * b > GAS_RULE.MAX_DRIP, amount };
}

/** GuestGas's custom errors (from a reverted `drip` estimate), mapped to the same fixed strings. */
export const REVERTS = {
  GasPriceTooHigh: REASONS[1],
  DailyCapReached: REASONS[2],
  Underfunded: REASONS[3],
  DripsUsed: REASONS[4],
  NotLow: REASONS[5],
  NotDripper: "not configured",
};

/** The node refused the nonce (another invocation used it first). */
export function isNonceError(err) {
  const code = err && typeof err === "object" ? err.code : undefined;
  if (code === "NONCE_EXPIRED" || code === "REPLACEMENT_UNDERPRICED") return true;
  const text = String(err?.shortMessage ?? err?.message ?? "");
  return /nonce too low|nonce has already been used|replacement transaction underpriced|already known/i.test(text);
}

const reply = (status, body) => ({ status, body });

/**
 * @typedef {{
 *   isDripper?: () => Promise<boolean>,
 *   canDrip: (to: string) => Promise<[boolean, bigint, bigint] | { ok: boolean; reason: bigint; amount: bigint }>,
 *   baseFee: () => Promise<bigint>,
 *   checkDrip: (to: string) => Promise<{ ok: true } | { ok: false; error: string | null }>,
 *   pendingNonce: () => Promise<number>,
 *   drip: (to: string, nonce: number, gas: bigint) => Promise<{ hash: string }>,
 *   randomAddress: () => string,
 *   normalize: (address: string) => string,
 *   log: (line: string) => void,
 * }} DripDeps
 */

const unpack = (r) => (Array.isArray(r) ? { ok: !!r[0], reason: r[1], amount: r[2] } : { ok: !!r.ok, reason: r.reason, amount: r.amount });

/** GET: is guest play open? (configured, and canDrip of a fresh random address says ok) */
export async function handleGet(/** @type {DripDeps | null} */ deps) {
  if (!deps) return reply(200, { open: false, reason: TEXT.notConfigured });
  try {
    // the key in the environment must be the contract's dripper, or no drip could ever be sent
    if (deps.isDripper && !(await deps.isDripper())) return reply(200, { open: false, reason: TEXT.notConfigured });
    if (gasRule(await deps.baseFee()).tooHigh) return reply(200, { open: false, reason: REASONS[1] });
    const c = unpack(await deps.canDrip(deps.randomAddress()));
    const open = c.ok && Number(c.reason) === 0;
    return reply(200, { open, reason: open ? "ok" : reasonText(c.reason) });
  } catch {
    deps.log("drip: status read failed");
    return reply(200, { open: false, reason: TEXT.unavailable });
  }
}

/** Parses `{ "address": "0x…" }` and nothing else. */
function parseAddress(text, deps) {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_BODY) return { error: TEXT.badRequest };
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: TEXT.badRequest };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: TEXT.badRequest };
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "address") return { error: TEXT.badRequest };
  const a = body.address;
  if (typeof a !== "string" || !ADDRESS_RE.test(a) || ZERO.test(a)) return { error: TEXT.badAddress };
  try {
    return { address: deps.normalize(a) };
  } catch {
    return { error: TEXT.badAddress };
  }
}

/** POST: sends the drip to the given address when the contract allows it. */
export async function handlePost(text, /** @type {DripDeps | null} */ deps) {
  if (!deps) return reply(200, { ok: false, reason: TEXT.notConfigured });
  const parsed = parseAddress(text, deps);
  if (parsed.error) return reply(400, { ok: false, reason: parsed.error });
  const to = parsed.address;
  let check;
  let rule;
  try {
    rule = gasRule(await deps.baseFee());
    if (rule.tooHigh) return reply(200, { ok: false, reason: REASONS[1] });
    check = unpack(await deps.canDrip(to));
  } catch {
    deps.log("drip: canDrip read failed");
    return reply(503, { ok: false, reason: TEXT.unavailable });
  }
  if (!check.ok || Number(check.reason) !== 0) return reply(200, { ok: false, reason: reasonText(check.reason) });
  // the drip is first called (with real fee fields): a revert (a limit reached meanwhile) is answered with its
  // reason, not sent. The transaction itself carries the fixed DRIP_GAS limit.
  try {
    const check = await deps.checkDrip(to);
    if (!check.ok) {
      deps.log(`drip: check refused (${check.error && REVERTS[check.error] ? check.error : "unknown"})`);
      return check.error && REVERTS[check.error] ? reply(200, { ok: false, reason: REVERTS[check.error] }) : reply(502, { ok: false, reason: TEXT.failed });
    }
  } catch {
    deps.log("drip: check failed");
    return reply(503, { ok: false, reason: TEXT.unavailable });
  }
  // what the address receives: up to one full drip (all of it for an empty address, the rest for a low one)
  const amount = BigInt(check.amount ?? rule.amount);
  for (let attempt = 1; ; attempt++) {
    try {
      const nonce = await deps.pendingNonce();
      const tx = await deps.drip(to, nonce, DRIP_GAS);
      deps.log(`drip: sent to ${to} (tx ${tx.hash})`);
      return reply(200, { ok: true, tx: tx.hash, amount: amount.toString() });
    } catch (err) {
      if (isNonceError(err) && attempt < NONCE_ATTEMPTS) {
        deps.log(`drip: nonce taken, retrying (${attempt})`);
        continue;
      }
      deps.log(`drip: send failed (${typeof err?.code === "string" ? err.code.replace(/[^A-Z_]/g, "").slice(0, 32) : "error"})`);
      return reply(502, { ok: false, reason: TEXT.failed });
    }
  }
}
