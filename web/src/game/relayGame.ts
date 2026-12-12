// Two more calls of the game that anyone may send, so for a browser wallet the site's gas functions send them and the
// wallet opens no window: `publish` (/api/publish: the game checks the KMS proof of values it already made public) and
// `revealDice` (/api/reveal: the game allows it once both creatures of the battle are retired). null means "send it from
// the wallet as before", like the settle's relay (relaySettle.ts).
import { postRelay, type Fetch } from "./relaySettle";

export const PUBLISH_URL = "/api/publish";
export const REVEAL_URL = "/api/reveal";

/** `career`: the retired creature whose card is published; the function accepts only ids of its battles and rivals. */
export function relayPublish(
  career: number,
  { creatureIds, battleIds, cleartexts, proof }: { creatureIds: number[]; battleIds: number[]; cleartexts: string; proof: string },
  opts: { fetch?: Fetch } = {},
): Promise<string | null> {
  return postRelay(PUBLISH_URL, { career, creatureIds, battleIds, cleartexts, proof }, opts);
}

/** `args`: those of `tx.run(w, "revealDice", args)`. */
export async function relayReveal(args: readonly unknown[], opts: { fetch?: Fetch } = {}): Promise<string | null> {
  const battleId = args[0];
  return args.length === 1 && typeof battleId === "number" ? postRelay(REVEAL_URL, { battleId }, opts) : null;
}
