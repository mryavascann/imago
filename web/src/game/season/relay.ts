// A browser wallet's ticket ends with `confirm(depositId, cleartexts, proof)`, which records the KMS proof that the
// encrypted payment arrived. Anyone may send it (the vault checks the proof), so the site's gas function
// (`/api/confirm`, api/confirm.js) sends it and the player's wallet opens no window for it. This asks the function;
// null means "send it from the wallet as before" (the function is missing, refuses, or cannot reach the chain).
import { sleep } from "../../lib/time";
import type { Hex } from "./model";

export const CONFIRM_URL = "/api/confirm";
/** "unknown deposit" right after our own buy: the function's node may not have that block yet. Tries, 2 s apart. */
export const LAG_TRIES = 6;
const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export async function relayConfirm(
  vault: Hex,
  deposit: { depositId: number },
  p: { cleartexts: Hex; proof: Hex },
  opts: { fetch?: Fetch; wait?: (ms: number) => Promise<void> } = {},
): Promise<string | null> {
  const f = opts.fetch ?? ((url, init) => fetch(url, init));
  const wait = opts.wait ?? sleep;
  const body = JSON.stringify({ depositId: deposit.depositId, cleartexts: p.cleartexts, proof: p.proof, vault });
  for (let k = 0; k < LAG_TRIES; k++) {
    let out: { ok?: unknown; tx?: unknown; reason?: unknown };
    try {
      const res = await f(CONFIRM_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      out = (await res.json()) as typeof out;
    } catch {
      return null;
    }
    if (out?.ok === true && typeof out.tx === "string" && HASH_RE.test(out.tx)) return out.tx;
    if (out?.reason !== "unknown deposit" || k === LAG_TRIES - 1) return null;
    await wait(2_000);
  }
  return null;
}
