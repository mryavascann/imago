// /api/settle, the logic: pure functions over injected dependencies (the game contract, the gas key's balance and
// pending nonce, a logger). The entry (api/settle.js) wires the real ones. A battle's result is written by
// `settle(battleId, cleartexts, proof)` of the game contract: anyone may send it and the contract checks the KMS
// proof of the battle's public result, so the site's gas key sends it instead of a browser-wallet player (the
// "Finish" / "Retire and reveal" step and the settles before "Lock in my score"). A battle settles once: a second
// settle reverts (`AlreadySettled`), so a valid request cannot be replayed to spend gas.
// Every answer is a fixed short string; no error text from a library or the chain, no request body, no environment
// value and no key ever reaches a response or a log line.

export const TEXT = {
  notConfigured: "not configured",
  badRequest: "bad request",
  busy: "busy",
  alreadySettled: "already settled",
  refused: "refused",
  gasPriceTooHigh: "gas price too high",
  paused: "paused",
  unavailable: "unavailable",
  failed: "failed",
};

export const ABI = [
  "function settle(uint256 battleId, bytes cleartexts, bytes proof)",
  "error AlreadySettled(uint256 battleId)",
  "error UnknownBattle(uint256 battleId)",
  "error InvalidKMSSignatures()",
];

const GWEI = 1_000_000_000n;
/** Tip of the settle transaction (the web app's minimum suggestion: well above the going Sepolia rate). */
export const TIP = GWEI / 100n;
/** The most the gas key pays per gas (2 x base fee + tip). Above it the function refuses and the player's wallet sends. */
export const MAX_FEE = GWEI / 10n;
/**
 * Gas cap of one settle. Measured gasUsed on Sepolia: 0.40M (a battle whose career goes on), 1.33M (a free career's
 * last battle: it retires the creature), 4.57-4.70M (a first game's last battle: it also retires the six rivals and
 * opens the dice). An estimate above this is refused. With MAX_FEE it bounds one settle at 0.00065 ETH.
 */
export const MAX_GAS = 6_500_000n;
/** Below this balance the gas key keeps what it has for the guests' gas drips and the ticket confirms. */
export const MIN_BALANCE = 10_000_000_000_000_000n; // 0.01 ETH
/** Sends per UTC day and function instance (a second, soft limit beside the balance floor). */
export const DAILY_CAP = 150;

/** The gas limit sent: the estimate plus 30 % (as the web app does), never above MAX_GAS. */
export function gasLimitFor(estimate) {
  const g = (BigInt(estimate) * 13n) / 10n;
  return g > MAX_GAS ? MAX_GAS : g;
}

/** EIP-1559 fee fields for a base fee, or null when they would pass MAX_FEE. */
export function feesFor(baseFee) {
  const maxFeePerGas = BigInt(baseFee) * 2n + TIP;
  return maxFeePerGas > MAX_FEE ? null : { maxFeePerGas, maxPriorityFeePerGas: TIP };
}

/** Body size cap (a KMS proof is a few hundred bytes). */
export const MAX_BODY = 8192;
/** A settlement is two or three 32-byte words: [winner, validity] or [winner, validity, evolution code]. */
export const CLEARTEXT_BYTES = [64, 96];
export const MAX_PROOF = 3072;
/** Battle ids are uint32 in the game. */
const MAX_BATTLE = 2 ** 32 - 1;
const NONCE_ATTEMPTS = 3;

/** The node refused the nonce (another invocation, or the drip or confirm function, used it first). */
export function isNonceError(err) {
  const code = err && typeof err === "object" ? err.code : undefined;
  if (code === "NONCE_EXPIRED" || code === "REPLACEMENT_UNDERPRICED") return true;
  const text = String(err?.shortMessage ?? err?.message ?? "");
  return /nonce too low|nonce has already been used|replacement transaction underpriced|already known/i.test(text);
}

const reply = (status, body) => ({ status, body });
const hexOf = (v, minBytes, maxBytes) =>
  typeof v === "string" && v.length >= 2 + 2 * minBytes && v.length <= 2 + 2 * maxBytes && v.length % 2 === 0 && /^0x[0-9a-fA-F]+$/.test(v);

/** Parses `{ battleId, cleartexts, proof }` and nothing else. */
export function parseBody(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_BODY) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 3 || !["battleId", "cleartexts", "proof"].every((k) => keys.includes(k))) return null;
  const id = body.battleId;
  const n = typeof id === "number" ? id : typeof id === "string" && /^[1-9][0-9]{0,9}$/.test(id) ? Number(id) : NaN;
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_BATTLE) return null;
  const c = body.cleartexts;
  if (!hexOf(c, 64, 96) || !CLEARTEXT_BYTES.includes((c.length - 2) / 2)) return null;
  if (!hexOf(body.proof, 2, MAX_PROOF)) return null;
  return { battleId: BigInt(n), cleartexts: c.toLowerCase(), proof: body.proof.toLowerCase() };
}

/**
 * @typedef {{
 *   game: string,
 *   baseFee: () => Promise<bigint>,
 *   balance: () => Promise<bigint>,
 *   estimate: (battleId: bigint, cleartexts: string, proof: string) => Promise<{ ok: true; gas: bigint } | { ok: false; error: string | null }>,
 *   pendingNonce: () => Promise<number>,
 *   send: (battleId: bigint, cleartexts: string, proof: string, o: { nonce: number; gasLimit: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }) => Promise<{ hash: string }>,
 *   log: (line: string) => void,
 * }} SettleDeps
 */

/** After a settle is sent, the same battle is refused as busy this long (its transaction may not be mined yet). */
export const HOLD_MS = 90_000;

/** Per battle: until when it is busy (checking or sending: Infinity; sent: HOLD_MS after). */
const inFlight = new Map();
/** Sends of this instance today: { day: "YYYY-MM-DD", n }. */
const today = { day: "", n: 0 };

/** POST: sends `settle` for a battle whose proof verifies; anything else is refused and nothing is sent. */
export async function handlePost(text, /** @type {SettleDeps | null} */ deps, busy = inFlight, now = Date.now, count = today) {
  if (!deps) return reply(200, { ok: false, reason: TEXT.notConfigured });
  const req = parseBody(text);
  if (!req) return reply(400, { ok: false, reason: TEXT.badRequest });
  const day = new Date(now()).toISOString().slice(0, 10);
  if (count.day !== day) {
    count.day = day;
    count.n = 0;
  }
  if (count.n >= DAILY_CAP) return reply(200, { ok: false, reason: TEXT.paused });
  const key = String(req.battleId);
  if ((busy.get(key) ?? 0) > now()) return reply(409, { ok: false, reason: TEXT.busy });
  for (const [k, until] of busy) if (until <= now()) busy.delete(k);
  busy.set(key, Infinity);
  let sent = false;
  try {
    let fees;
    let est;
    try {
      if ((await deps.balance()) < MIN_BALANCE) {
        deps.log("settle: refused (balance floor)");
        return reply(200, { ok: false, reason: TEXT.paused });
      }
      fees = feesFor(await deps.baseFee());
      if (!fees) return reply(200, { ok: false, reason: TEXT.gasPriceTooHigh });
      // the dry run: an unknown or settled battle, or a proof that does not verify, reverts here
      est = await deps.estimate(req.battleId, req.cleartexts, req.proof);
    } catch {
      deps.log("settle: chain read failed");
      return reply(503, { ok: false, reason: TEXT.unavailable });
    }
    if (!est.ok) {
      const settled = est.error === "AlreadySettled";
      deps.log(`settle: refused (${settled ? "AlreadySettled" : "revert"})`);
      return reply(200, { ok: false, reason: settled ? TEXT.alreadySettled : TEXT.refused });
    }
    if (BigInt(est.gas) > MAX_GAS) {
      deps.log("settle: refused (gas)");
      return reply(200, { ok: false, reason: TEXT.refused });
    }
    const gasLimit = gasLimitFor(est.gas);
    for (let attempt = 1; ; attempt++) {
      try {
        const nonce = await deps.pendingNonce();
        const tx = await deps.send(req.battleId, req.cleartexts, req.proof, { nonce, gasLimit, ...fees });
        count.n++;
        deps.log(`settle: sent battle ${req.battleId} (tx ${tx.hash})`);
        sent = true;
        return reply(200, { ok: true, tx: tx.hash });
      } catch (err) {
        if (isNonceError(err) && attempt < NONCE_ATTEMPTS) {
          deps.log(`settle: nonce taken, retrying (${attempt})`);
          continue;
        }
        deps.log(`settle: send failed (${typeof err?.code === "string" ? err.code.replace(/[^A-Z_]/g, "").slice(0, 32) : "error"})`);
        return reply(502, { ok: false, reason: TEXT.failed });
      }
    }
  } finally {
    if (sent) busy.set(key, now() + HOLD_MS);
    else busy.delete(key);
  }
}
