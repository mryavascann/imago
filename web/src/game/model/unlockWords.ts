// The one waiting line under the transaction steps while a fought battle is being unlocked: its public result and the
// owner's own battle signs are decrypted by the network, which is often not ready at once and is asked again. The
// player reads what is happening and that nothing is needed from them; the retries' inner workings stay out.

export type Unlocking = { waiting: boolean; attempt: number };

/** Said once the network was not ready and is being asked again. */
export const UNLOCK_RETRY = "The network is still unlocking your battle. This can take a minute; nothing to do, it keeps trying on its own.";

/**
 * `pub`: the public result; `priv`: the owner's own signs (`attempt` counts the retries so far). `wallet`: a real
 * wallet, which may ask once for the decrypt permit before the signs open.
 */
export function unlockLine({ pub, priv, wallet }: { pub: Unlocking; priv: Unlocking; wallet: boolean }): string | null {
  if (!pub.waiting && !priv.waiting) return null;
  if ((pub.waiting && pub.attempt > 0) || (priv.waiting && priv.attempt > 0)) return UNLOCK_RETRY;
  const what = pub.waiting && priv.waiting ? "the result and your battle signs" : pub.waiting ? "the result of your battle" : "your battle signs";
  return `Unlocking ${what}${priv.waiting && wallet ? " (your wallet may ask you to sign once)" : ""}…`;
}
