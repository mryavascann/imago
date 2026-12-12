// /api/confirm, the logic: pure functions over injected dependencies (the season vault, the gas key's pending nonce,
// a logger). The entry (api/confirm.js) wires the real ones. A browser-wallet player's ticket needs one last
// transaction, `confirm(depositId, cleartexts, proof)`, which records the KMS proof that the encrypted payment
// arrived. Anyone may send it and the vault checks the proof, so the site's gas key sends it instead of the player.
// Every answer is a fixed short string; no error text from a library or the chain, no request body, no environment
// value and no key ever reaches a response or a log line.

export const TEXT = {
  notConfigured: "not configured",
  badRequest: "bad request",
  busy: "busy",
  unknownDeposit: "unknown deposit",
  refused: "refused",
  gasPriceTooHigh: "gas price too high",
  unavailable: "unavailable",
  failed: "failed",
};

export const ABI = [
  "function confirm(uint256 depositId, bytes cleartexts, bytes proof)",
  "error UnknownDeposit(uint256 depositId)",
];

const GWEI = 1_000_000_000n;
/** Tip of the confirm transaction (the web app's minimum suggestion: well above the going Sepolia rate). */
export const TIP = GWEI / 100n;
/**
 * The most the gas key pays per gas for one confirm (2 x base fee + tip). Above it the function refuses and the
 * player's wallet sends the confirm as before. With MAX_GAS it bounds one confirm at 0.00012 ETH.
 */
export const MAX_FEE = GWEI / 10n;
/** A confirm uses 0.4-0.85M gas on Sepolia; an estimate above this is refused. */
export const MAX_GAS = 1_200_000n;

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

/** Body size cap (a KMS proof of one handle is a few hundred bytes). */
export const MAX_BODY = 8192;
/** Hex caps in bytes: the cleartexts of one bool are 32 bytes; a proof is a signer count, signatures and extra data. */
export const MAX_CLEARTEXTS = 64;
export const MAX_PROOF = 3072;
const NONCE_ATTEMPTS = 3;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** The node refused the nonce (another invocation used it first). */
export function isNonceError(err) {
  const code = err && typeof err === "object" ? err.code : undefined;
  if (code === "NONCE_EXPIRED" || code === "REPLACEMENT_UNDERPRICED") return true;
  const text = String(err?.shortMessage ?? err?.message ?? "");
  return /nonce too low|nonce has already been used|replacement transaction underpriced|already known/i.test(text);
}

const reply = (status, body) => ({ status, body });
const hexOf = (v, maxBytes) => typeof v === "string" && v.length >= 4 && v.length <= 2 + 2 * maxBytes && v.length % 2 === 0 && /^0x[0-9a-fA-F]+$/.test(v);

/**
 * Parses `{ depositId, cleartexts, proof, vault? }` and nothing else. `vault` may only name one of the vaults the
 * server itself knows (`deps.vaults`; production: the one in deployments/sepolia.json); without it, the first.
 */
export function parseBody(text, vaults) {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_BODY) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.some((k) => !["depositId", "cleartexts", "proof", "vault"].includes(k)) || !["depositId", "cleartexts", "proof"].every((k) => keys.includes(k))) return null;
  const id = body.depositId;
  const ok = (typeof id === "number" && Number.isSafeInteger(id) && id > 0) || (typeof id === "string" && /^[1-9][0-9]{0,15}$/.test(id) && Number.isSafeInteger(Number(id)));
  if (!ok) return null;
  if (!hexOf(body.cleartexts, MAX_CLEARTEXTS) || !hexOf(body.proof, MAX_PROOF)) return null;
  let vault = vaults[0];
  if (body.vault !== undefined) {
    if (typeof body.vault !== "string" || !ADDRESS_RE.test(body.vault)) return null;
    vault = vaults.find((v) => v.toLowerCase() === body.vault.toLowerCase());
    if (!vault) return null;
  }
  return { vault, depositId: BigInt(id), cleartexts: body.cleartexts.toLowerCase(), proof: body.proof.toLowerCase() };
}

/**
 * @typedef {{
 *   vaults: string[],
 *   baseFee: () => Promise<bigint>,
 *   estimate: (vault: string, depositId: bigint, cleartexts: string, proof: string) => Promise<{ ok: true; gas: bigint } | { ok: false; error: string | null }>,
 *   pendingNonce: () => Promise<number>,
 *   send: (vault: string, depositId: bigint, cleartexts: string, proof: string, o: { nonce: number; gasLimit: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }) => Promise<{ hash: string }>,
 *   log: (line: string) => void,
 * }} ConfirmDeps
 */

/**
 * After a confirm is sent, the same deposit is refused as busy this long: its transaction may not be mined yet, and a
 * dry run on the latest block would still pass, so a second send would only revert and burn gas.
 */
export const HOLD_MS = 90_000;

/** Per vault and deposit: until when it is busy (checking or sending: Infinity; sent: HOLD_MS after). */
const inFlight = new Map();

/** POST: sends `confirm` for a pending deposit whose proof verifies; anything else is refused and nothing is sent. */
export async function handlePost(text, /** @type {ConfirmDeps | null} */ deps, busy = inFlight, now = Date.now) {
  if (!deps) return reply(200, { ok: false, reason: TEXT.notConfigured });
  const req = parseBody(text, deps.vaults);
  if (!req) return reply(400, { ok: false, reason: TEXT.badRequest });
  const key = `${req.vault.toLowerCase()}:${req.depositId}`;
  if ((busy.get(key) ?? 0) > now()) return reply(409, { ok: false, reason: TEXT.busy });
  for (const [k, until] of busy) if (until <= now()) busy.delete(k);
  busy.set(key, Infinity);
  let sent = false;
  try {
    let fees;
    let est;
    try {
      fees = feesFor(await deps.baseFee());
      if (!fees) return reply(200, { ok: false, reason: TEXT.gasPriceTooHigh });
      // the dry run: an unknown or resolved deposit, or a proof that does not verify, reverts here
      est = await deps.estimate(req.vault, req.depositId, req.cleartexts, req.proof);
    } catch {
      deps.log("confirm: chain read failed");
      return reply(503, { ok: false, reason: TEXT.unavailable });
    }
    if (!est.ok) {
      const unknown = est.error === "UnknownDeposit";
      deps.log(`confirm: refused (${unknown ? "UnknownDeposit" : "revert"})`);
      return reply(200, { ok: false, reason: unknown ? TEXT.unknownDeposit : TEXT.refused });
    }
    if (BigInt(est.gas) > MAX_GAS) {
      deps.log("confirm: refused (gas)");
      return reply(200, { ok: false, reason: TEXT.refused });
    }
    const gasLimit = gasLimitFor(est.gas);
    for (let attempt = 1; ; attempt++) {
      try {
        const nonce = await deps.pendingNonce();
        const tx = await deps.send(req.vault, req.depositId, req.cleartexts, req.proof, { nonce, gasLimit, ...fees });
        deps.log(`confirm: sent deposit ${req.depositId} (tx ${tx.hash})`);
        sent = true;
        return reply(200, { ok: true, tx: tx.hash });
      } catch (err) {
        if (isNonceError(err) && attempt < NONCE_ATTEMPTS) {
          deps.log(`confirm: nonce taken, retrying (${attempt})`);
          continue;
        }
        deps.log(`confirm: send failed (${typeof err?.code === "string" ? err.code.replace(/[^A-Z_]/g, "").slice(0, 32) : "error"})`);
        return reply(502, { ok: false, reason: TEXT.failed });
      }
    }
  } finally {
    if (sent) busy.set(key, now() + HOLD_MS);
    else busy.delete(key);
  }
}
