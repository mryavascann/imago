// What the waiting panel says and offers while a fought battle is being unlocked: its public result and the owner's
// own battle signs are decrypted by the network, and the signs first need a signature of the player's wallet. The
// player reads what is happening, whether anything is needed from them, and always has a way on; the inner workings
// stay out. Pure (unit-tested); the Arena draws it.
import type { FheErrorKind } from "../../fhe/errors";
import type { Explained } from "../errors";

export type Unlocking = { waiting: boolean };

/** The signature that lets this browser read the player's own battle signs (game/permit.ts). */
export type Signing = { asking: boolean; /** Since the wallet was first asked, and since it was last asked. */ seconds: number; sinceLast: number };

/** Said at once, whenever the wait is for the wallet and not for the network. */
export const SIGN_LINE =
  "Your wallet is asking for a signature so this browser can read your battle. Open your wallet if you don't see it. It costs no gas.";

/** Setup's line while the previous battle's result is asked for again. */
export const UNLOCK_RETRY = "The network is still unlocking your battle. This can take a minute; nothing to do, it keeps trying on its own.";

/** Said after SLOW_AFTER_S of waiting for the network. */
export const UNLOCK_SLOW = "This is taking longer than usual. Your battle is safe on the chain: you can try again now, or leave and open it later.";

/** A request the wallet shows is answered in seconds; after this the player may ask for it again. */
export const ASK_AGAIN_AFTER_S = 5;
/** A wallet that still shows nothing: name one that does, and let the player go on without the signs. */
export const SIGN_SLOW_AFTER_S = 15;
/** A healthy battle is unlocked 11-16 s after it is on the chain. */
export const SLOW_AFTER_S = 25;
export const SKIP_AFTER_S = 40;

const isMetaMask = (wallet: string) => /metamask/i.test(wallet);
const TESTED = "This game is tested with MetaMask";

/** Under SIGN_LINE once nothing has been answered for a while. */
export const signSlowLine = (wallet: string) =>
  `No window? Ask again, or close and reopen ${wallet}.${isMetaMask(wallet) ? "" : ` ${TESTED}; another wallet may not show this request.`}`;

export type UnlockView = {
  line: string | null;
  /** A second, quieter line. */
  more: string | null;
  askAgain: boolean;
  tryNow: boolean;
  /** The public result is known but the signs are not: on to the result without them. */
  skip: boolean;
};

/**
 * `pub`: the public result; `priv`: the owner's own signs; `waited`: seconds of
 * waiting for the network since it was last asked afresh, `waitedAll` since it was first asked; `wallet`: the name of
 * a browser wallet, null for a guest (who signs without a window).
 */
export function unlockView(x: {
  pub: Unlocking;
  priv: Unlocking;
  sign: Signing;
  wallet: string | null;
  waited: number;
  waitedAll: number;
  privFailed: boolean;
  resultKnown: boolean;
}): UnlockView {
  const { pub, priv, sign, wallet } = x;
  const asking = !!wallet && priv.waiting && sign.asking;
  const network = pub.waiting || (priv.waiting && !asking);
  const slow = network && x.waited >= SLOW_AFTER_S;
  const view: UnlockView = {
    line: null,
    more: null,
    askAgain: asking && sign.sinceLast >= ASK_AGAIN_AFTER_S,
    tryNow: slow,
    skip: x.resultKnown && (x.privFailed || (priv.waiting && ((asking && sign.seconds >= SIGN_SLOW_AFTER_S) || (!asking && x.waitedAll >= SKIP_AFTER_S)))),
  };
  if (asking) {
    view.line = SIGN_LINE;
    if (sign.seconds >= SIGN_SLOW_AFTER_S) view.more = signSlowLine(wallet);
  } else if (slow) view.line = UNLOCK_SLOW;
  else if (network) {
    // the first requests of a healthy battle are nearly always early ("not ready" within half a second): not worth a word
    const what = pub.waiting && priv.waiting ? "the result and your battle signs" : pub.waiting ? "the result of your battle" : "your battle signs";
    view.line = `Unlocking ${what}… Usually 10-15 seconds.`;
  }
  return view;
}

/** The signature did not come: what happened, and what the player can do (the result itself is public). */
export function signProblem(kind: FheErrorKind, message: string, wallet: string): Explained | null {
  if (kind === "rejected")
    return { message: "You declined the signature, so this browser can't read your battle signs. Ask again when you are ready; it costs no gas.", actions: ["retry"] };
  if (/not on Sepolia/.test(message)) return { message: "Your wallet is not on Sepolia.", actions: ["switch-network", "retry"], code: "WrongNetwork" };
  if (kind === "no-wallet") return { message, actions: ["retry"] };
  if (kind === "wallet" && /does not answer/.test(message)) return { message, actions: ["retry", "reload"] };
  if (kind === "wallet")
    return {
      message: `${wallet} could not sign the request that lets this browser read your battle signs. Answer anything still open in it and ask again.${isMetaMask(wallet) ? "" : ` ${TESTED}.`}`,
      actions: ["retry"],
      code: message,
    };
  return null;
}
