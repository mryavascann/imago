// The wallet object handed to the SDK: every call goes to the player's wallet unchanged, and a signature request is
// reported at the moment it is made. The screen can then say "your wallet is asking" only when that is true (the SDK
// prepares a key pair and reads the chain first), and the caller can tell a wallet's refusal from a node's failure.
type Request = { method: string; params?: unknown };
export type WatchedWallet = {
  request: (r: never) => Promise<unknown>;
  on?: (event: string, fn: (...a: never[]) => void) => unknown;
  removeListener?: (event: string, fn: (...a: never[]) => void) => unknown;
};

const listeners = new WeakMap<object, Set<() => void>>();

/** Calls `fn` whenever the SDK asks `wallet` (the original object) for a typed-data signature; returns the way to stop. */
export function onSignatureAsked(wallet: object, fn: () => void): () => void {
  const set = listeners.get(wallet) ?? new Set();
  listeners.set(wallet, set);
  set.add(fn);
  return () => void set.delete(fn);
}

export function watchWallet(wallet: WatchedWallet) {
  return {
    request: (r: Request): Promise<unknown> => {
      if (r.method.startsWith("eth_signTypedData")) for (const fn of [...(listeners.get(wallet) ?? [])]) fn();
      return wallet.request(r as never);
    },
    on: (event: string, fn: (...a: never[]) => void) => wallet.on?.(event, fn),
    removeListener: (event: string, fn: (...a: never[]) => void) => wallet.removeListener?.(event, fn),
  };
}
