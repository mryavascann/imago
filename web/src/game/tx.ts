// Game transactions: estimated over the public RPC (a revert is reported before the wallet opens), then sent
// through the wallet. Receipts are read from the public RPC.
import { toBeHex, type Interface, type TransactionReceipt } from "ethers";
import { SEPOLIA_CHAIN_ID } from "../config";
import { suggestedFeeFields } from "../chain/fees";
import { waitForReceipt, withRead } from "../chain/rpc";
import { sleep } from "../lib/time";
import { isGuest, refreshBalance, type ConnectedWallet } from "../wallet/wallet";
import { gameInterface } from "./chain";
import { GAME } from "./deployment";
import { contractErrorName, gameErrorName } from "./errors";
import { GameError } from "./gameError";
import { relayReveal } from "./relayGame";
import { relaySettle } from "./relaySettle";

export async function ensureSepolia(w: ConnectedWallet) {
  const id = Number(BigInt((await w.ethereum.request({ method: "eth_chainId" })) as string));
  if (id !== SEPOLIA_CHAIN_ID) throw new GameError("WrongNetwork", "Your wallet is not on Sepolia.");
}

/**
 * Another contract than the game (the season vault, its faucet, the test token): its address, its interface, and the
 * plain sentence for each of its custom errors.
 */
export type TxTarget = { to: string; iface: Interface; explain?: (errorName: string) => string | undefined };

export type PreparedTx = { data: string; gas: bigint; to?: string };

/** Encodes a call; estimates gas (retrying a lagging node); throws the contract's custom error when it would revert. */
export async function prepareGameTx(w: ConnectedWallet, fn: string, args: unknown[], target?: TxTarget): Promise<PreparedTx> {
  const iface = target?.iface ?? gameInterface;
  const to = target?.to ?? GAME;
  const data = iface.encodeFunctionData(fn, args);
  for (let k = 0; ; k++) {
    try {
      const gas = await withRead((p) => p.estimateGas({ from: w.account, to, data }));
      return { data, gas, to };
    } catch (err) {
      if (target) {
        const own = contractErrorName(err, target.iface);
        if (own) throw new GameError(own, target.explain?.(own));
      }
      const name = gameErrorName(err);
      if (name) throw new GameError(name);
      if (k >= 4) throw err;
      await sleep(2_000);
    }
  }
}

/** Sends a prepared call through the wallet; returns the hash as soon as the wallet does. */
export async function sendPrepared(w: ConnectedWallet, p: PreparedTx): Promise<string> {
  await ensureSepolia(w);
  const fees = await suggestedFeeFields();
  return (await w.ethereum.request({
    method: "eth_sendTransaction",
    params: [{ from: w.account, to: p.to ?? GAME, data: p.data, gas: toBeHex((p.gas * 13n) / 10n), ...fees }],
  })) as string;
}

/** Asks the site's gas function to send a call; its hash, or null when the wallet must send it. */
export type Relay = (args: readonly unknown[]) => Promise<string | null>;

/** The game's calls anyone may send, with their relay (null: only with one from the caller, which knows the career). */
const RELAYED = new Map<string, Relay | null>([
  ["settle", relaySettle],
  ["revealDice", relayReveal],
  ["publish", null],
]);

/**
 * Sends a prepared call. A browser wallet's `settle`, `publish` and `revealDice` (anyone may send them; the game
 * checks the KMS proof or the creatures' state) go to the site's gas functions first (relaySettle.ts, relayGame.ts), so
 * the wallet opens no window for them; when the function cannot send one, the wallet does, as before. A guest (no
 * wallet window anyway) and every other call use the wallet.
 */
export async function sendOrRelay(
  w: ConnectedWallet,
  fn: string,
  args: readonly unknown[],
  p: PreparedTx,
  target?: TxTarget,
  opts: { relay?: Relay; guest?: boolean } = {},
): Promise<{ hash: string; relayed: boolean }> {
  const guest = opts.guest ?? isGuest();
  if (RELAYED.has(fn) && !target && !guest) {
    const relay = opts.relay ?? RELAYED.get(fn);
    const hash = relay ? await relay(args).catch(() => null) : null;
    if (hash) return { hash, relayed: true };
  }
  return { hash: await sendPrepared(w, p), relayed: false };
}

/** How often a sent transaction's receipt is asked for: a block comes every ~12 s, so 1 s finds it ~0.5 s sooner on average than 2 s. */
export const RECEIPT_POLL_MS = 1_000;

/** Waits for the receipt; a reverted transaction becomes an error. */
export async function confirm(hash: string, opts: { signal?: AbortSignal } = {}): Promise<TransactionReceipt> {
  const receipt = await waitForReceipt(hash, { signal: opts.signal, intervalMs: RECEIPT_POLL_MS });
  void refreshBalance();
  if (receipt.status !== 1) throw new Error(`The transaction reverted in block ${receipt.blockNumber}.`);
  return receipt;
}

/** Events of the game contract in a receipt. */
export function receiptEvents(receipt: TransactionReceipt, name: string) {
  return receipt.logs
    .filter((l) => l.address.toLowerCase() === GAME.toLowerCase())
    .flatMap((l) => {
      try {
        const p = gameInterface.parseLog({ topics: [...l.topics], data: l.data });
        return p && p.name === name ? [p.args] : [];
      } catch {
        return [];
      }
    });
}
