// Fee suggestion sent with every wallet transaction. Wallets otherwise apply their own default tip, which on
// Sepolia can be a thousand times the going rate and makes a 16M-gas battle look expensive. The dapp reads the
// current base fee and tip from the public RPC and passes explicit EIP-1559 fields; the wallet shows them as
// the site's suggestion and the player can still change them.
import { toBeHex } from "ethers";
import { withRead } from "./rpc";

const GWEI = 1_000_000_000n;
const MIN_TIP = GWEI / 100n; // 0.01 gwei: well above the going Sepolia rate, still negligible
const MAX_TIP = GWEI / 2n; // never suggest more than 0.5 gwei

export function feesFrom(baseFee: bigint, rpcTip: bigint): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const tip = rpcTip < MIN_TIP ? MIN_TIP : rpcTip > MAX_TIP ? MAX_TIP : rpcTip;
  return { maxPriorityFeePerGas: tip, maxFeePerGas: baseFee * 2n + tip };
}

/** Hex EIP-1559 fee fields for `eth_sendTransaction`; empty when the RPC cannot provide them (wallet decides). */
export async function suggestedFeeFields(): Promise<{ maxFeePerGas?: string; maxPriorityFeePerGas?: string }> {
  try {
    const [block, tipHex] = await withRead((p) =>
      Promise.all([p.getBlock("latest"), p.send("eth_maxPriorityFeePerGas", []) as Promise<string>]),
    );
    if (!block || block.baseFeePerGas == null) return {};
    const f = feesFrom(block.baseFeePerGas, BigInt(tipHex));
    return { maxFeePerGas: toBeHex(f.maxFeePerGas), maxPriorityFeePerGas: toBeHex(f.maxPriorityFeePerGas) };
  } catch {
    return {};
  }
}
