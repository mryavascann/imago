// The one waiting line under the transaction steps while a fought battle is being unlocked: its public result and the
// owner's own battle signs are decrypted by the network, which is often not ready at once and is asked again. The
// player reads what is happening and that nothing is needed from them; the retries' inner workings stay out.

export type Unlocking = { waiting: boolean; attempt: number };

/** What the decrypt permit is, said before the wallet asks for it (never how many times). */
export const PERMIT_LINE = "If your wallet asks for a signature: it costs no gas and lets this browser read only your own battle signs.";

/** Said once the network was not ready and is being asked again. */
export const UNLOCK_RETRY = "The network is still unlocking your battle. This can take a minute; nothing to do, it keeps trying on its own.";

/**
 * `pub`: the public result; `priv`: the owner's own signs (`attempt` counts the retries so far). `wallet`: a real
 * wallet, which may ask for the decrypt permit (a signature, no gas) before the signs open.
 */
export function unlockLine({ pub, priv, wallet }: { pub: Unlocking; priv: Unlocking; wallet: boolean }): string | null {
  if (!pub.waiting && !priv.waiting) return null;
  if ((pub.waiting && pub.attempt > 0) || (priv.waiting && priv.attempt > 0)) return UNLOCK_RETRY;
  const what = pub.waiting && priv.waiting ? "the result and your battle signs" : pub.waiting ? "the result of your battle" : "your battle signs";
  return `Unlocking ${what}…${priv.waiting && wallet ? ` ${PERMIT_LINE}` : ""}`;
}
