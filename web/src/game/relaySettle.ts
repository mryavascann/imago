// A battle's result is written by the game's `settle(battleId, cleartexts, proof)`. Anyone may send it (the game
// checks the KMS proof), so for a browser wallet the site's gas function (`/api/settle`, api/settle.js) sends the
// standalone settles: the "Finish" / "Retire and reveal" step and the settles before "Lock in my score". The wallet
// opens no window for them. null means "send it from the wallet as before" (the function is missing, refuses,
// paused, or cannot reach the chain).
export const SETTLE_URL = "/api/settle";
const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The settle call's arguments as the screens pass them to `tx.run(w, "settle", args)`, or null when they are not. */
export function settleArgs(args: readonly unknown[]): { battleId: number; cleartexts: string; proof: string } | null {
  const [id, cleartexts, proof] = args;
  const battleId = typeof id === "bigint" ? Number(id) : id;
  if (args.length !== 3 || typeof battleId !== "number" || !Number.isSafeInteger(battleId) || battleId < 1) return null;
  if (typeof cleartexts !== "string" || typeof proof !== "string") return null;
  return { battleId, cleartexts, proof };
}

export async function relaySettle(args: readonly unknown[], opts: { fetch?: Fetch } = {}): Promise<string | null> {
  const a = settleArgs(args);
  return a && postRelay(SETTLE_URL, a, opts);
}

/** Asks one of the site's gas functions to send a call; the transaction's hash, or null for any other answer. */
export async function postRelay(url: string, body: unknown, opts: { fetch?: Fetch } = {}): Promise<string | null> {
  const f = opts.fetch ?? ((u, init) => fetch(u, init));
  try {
    const res = await f(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = (await res.json()) as { ok?: unknown; tx?: unknown };
    return out?.ok === true && typeof out.tx === "string" && HASH_RE.test(out.tx) ? out.tx : null;
  } catch {
    return null;
  }
}
