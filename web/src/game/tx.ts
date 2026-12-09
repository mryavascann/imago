// Game transactions: estimated over the public RPC (a revert is reported before the wallet opens), then sent
// through the wallet. Receipts are read from the public RPC.
import { toBeHex, type TransactionReceipt } from "ethers";
import { SEPOLIA_CHAIN_ID } from "../config";
import { suggestedFeeFields } from "../chain/fees";
import { waitForReceipt, withRead } from "../chain/rpc";
import { sleep } from "../lib/time";
import { refreshBalance, type ConnectedWallet } from "../wallet/wallet";
import { gameInterface } from "./chain";
import { GAME } from "./deployment";
import { gameErrorName } from "./errors";
import { GameError } from "./gameError";

export async function ensureSepolia(w: ConnectedWallet) {
  const id = Number(BigInt((await w.ethereum.request({ method: "eth_chainId" })) as string));
  if (id !== SEPOLIA_CHAIN_ID) throw new GameError("WrongNetwork", "Your wallet is not on Sepolia.");
}

/** Encodes a call; estimates gas (retrying a lagging node); throws the game's custom error when it would revert. */
export async function prepareGameTx(w: ConnectedWallet, fn: string, args: unknown[]): Promise<{ data: string; gas: bigint }> {
  const data = gameInterface.encodeFunctionData(fn, args);
  for (let k = 0; ; k++) {
    try {
      const gas = await withRead((p) => p.estimateGas({ from: w.account, to: GAME, data }));
      return { data, gas };
    } catch (err) {
      const name = gameErrorName(err);
      if (name) throw new GameError(name);
      if (k >= 4) throw err;
      await sleep(2_000);
    }
  }
}

/** Sends a prepared call through the wallet; returns the hash as soon as the wallet does. */
export async function sendPrepared(w: ConnectedWallet, p: { data: string; gas: bigint }): Promise<string> {
  await ensureSepolia(w);
  const fees = await suggestedFeeFields();
  return (await w.ethereum.request({
    method: "eth_sendTransaction",
    params: [{ from: w.account, to: GAME, data: p.data, gas: toBeHex((p.gas * 13n) / 10n), ...fees }],
  })) as string;
}

/** Waits for the receipt; a reverted transaction becomes an error. */
export async function confirm(hash: string): Promise<TransactionReceipt> {
  const receipt = await waitForReceipt(hash);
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
