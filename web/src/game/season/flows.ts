// The ranked season's chain steps that are not plain view reads: the KMS proof of a deposit's `paid` handle (public
// decryption, retried until the relayer has it), the wallet's own encrypted balance (user decryption with a permit
// for the token contract), the `Deposited` event of a buy receipt, and the transaction targets with their errors.
import type { TransactionReceipt } from "ethers";
import { decryptPrivate, pickClear, withDecryptRetry } from "../../fhe/api";
import { publicProof } from "../decrypt";
import type { TxTarget } from "../tx";
import type { ConnectedWallet } from "../../wallet/wallet";
import { isZeroHandle } from "../chain";
import { faucetInterface, readBalanceHandle, tokenInterface, vaultInterface } from "./chain";
import type { SeasonConfig, Hex } from "./model";

const VAULT_ERRORS: Record<string, string> = {
  NoOpenSeason: "No season is open right now.",
  NotOperator: "The season does not have the right to take the ticket price from your balance yet.",
  AlreadyHasTicket: "This wallet already has a ticket for this season.",
  SeasonFull: "This season has no ticket left.",
  UnknownDeposit: "This payment was already resolved.",
  SeasonNotEnded: "This season has not ended yet.",
  SeasonAlreadyClosed: "This season is already closed.",
  PreviousSeasonOpen: "The season before it must be closed first.",
  PendingTickets: "A ticket of this season still waits for its proof.",
  WrongTicketCount: "The standings changed while closing.",
  NotATicket: "The standings changed while closing.",
  WrongOrder: "The standings changed while closing.",
  LowGas: "The transaction needs more gas to read every standing.",
};

export const vaultTarget = (cfg: SeasonConfig): TxTarget => ({ to: cfg.vault, iface: vaultInterface, explain: (n) => VAULT_ERRORS[n] });
export const faucetTarget = (cfg: SeasonConfig): TxTarget => ({
  to: cfg.faucet,
  iface: faucetInterface,
  explain: (n) => (n === "AlreadyClaimed" ? "This wallet already got its test cUSDT." : undefined),
});
export const tokenTarget = (cfg: SeasonConfig): TxTarget => ({ to: cfg.token, iface: tokenInterface });

/** Errors of a close that mean "the standings moved under the ranking": compute it again and offer the close again. */
export const RANKING_CHANGED = new Set(["WrongOrder", "WrongTicketCount", "NotATicket"]);

/** The deposit a `buyTicket` receipt recorded. */
export function depositFromReceipt(cfg: SeasonConfig, receipt: TransactionReceipt): { depositId: number; paid: Hex } | null {
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== cfg.vault.toLowerCase()) continue;
    try {
      const p = vaultInterface.parseLog({ topics: [...l.topics], data: l.data });
      if (p?.name === "Deposited") return { depositId: Number(p.args.depositId), paid: String(p.args.paid) as Hex };
    } catch {
      /* another event */
    }
  }
  return null;
}

/** The KMS public decryption of a deposit's `paid` handle, with its proof for `confirm`. */
export async function paidProof(handle: Hex, signal?: AbortSignal): Promise<{ value: boolean; cleartexts: Hex; proof: Hex }> {
  const res = await publicProof([handle], { signal });
  const v = pickClear(res.clearValues, handle);
  if (v === undefined) throw new Error("The relayer returned no value for the payment proof.");
  return { value: v === true || v === "true" || v === 1n || v === "1", cleartexts: res.abiEncodedClearValues, proof: res.decryptionProof };
}

/** The wallet's own test cUSDT balance (6 decimals), user-decrypted with its permit for the token contract. */
export async function ownBalance(cfg: SeasonConfig, w: ConnectedWallet): Promise<bigint> {
  const h = await readBalanceHandle(cfg, w.account);
  if (isZeroHandle(h)) return 0n;
  const res = await withDecryptRetry(() => decryptPrivate(w.ethereum, [{ handle: h, contractAddress: cfg.token }]));
  const v = pickClear(res.value, h);
  if (v === undefined) throw new Error("The relayer returned no value for your balance.");
  return BigInt(v as bigint);
}
