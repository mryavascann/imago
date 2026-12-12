// A battle's result is written by the game's `settle(battleId, cleartexts, proof)`. Anyone may send it (the game
// checks the KMS proof), so for a browser wallet the site's gas function (`/api/settle`, api/settle.js) sends the
// standalone settles: the "Finish" / "Retire and reveal" step and the settles before "Lock in my score". The wallet
// opens no window for them. null means "send it from the wallet as before" (the function is missing, refuses,
// paused, or cannot reach the chain).
export const SETTLE_URL = "/api/settle";
const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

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
  if (!a) return null;
  const f = opts.fetch ?? ((url, init) => fetch(url, init));
  try {
    const res = await f(SETTLE_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) });
    const out = (await res.json()) as { ok?: unknown; tx?: unknown };
    return out?.ok === true && typeof out.tx === "string" && HASH_RE.test(out.tx) ? out.tx : null;
  } catch {
    return null;
  }
}
