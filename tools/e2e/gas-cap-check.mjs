// Checks empirically whether Sepolia accepts transactions with gas limit > 16,777,216 (2^24).
// Sends 0-value self-transfers (21,000 gas used each) with gas limits 2^24 and 2^24 + 1, then (optional, --battlelib)
// tries the monolithic BattleLib creation with its estimated gas limit. Records exact RPC errors / receipts.
// Usage: node gas-cap-check.mjs [--battlelib <artifact path>]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, MEASUREMENTS_DIR, parseArgs, shortError, writeJson } from "./lib.mjs";

const CAP = 16_777_216n;
const args = parseArgs(process.argv.slice(2));
const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const balanceBefore = await provider.getBalance(wallet.address);
console.log(`rpc ${rpcUrl}\nwallet ${wallet.address}  balance before ${ethers.formatEther(balanceBefore)} ETH`);

const results = [];
async function attempt(label, txReq) {
  const r = { label, gasLimit: txReq.gasLimit.toString() };
  try {
    const tx = await wallet.sendTransaction(txReq);
    r.txHash = tx.hash;
    const receipt = await tx.wait(1);
    r.accepted = true;
    r.status = receipt.status;
    r.gasUsed = receipt.gasUsed.toString();
    r.block = receipt.blockNumber;
    r.contractAddress = receipt.contractAddress ?? null;
  } catch (err) {
    r.accepted = false;
    r.error = shortError(err);
    r.rpcError = err?.info?.error ?? err?.error ?? null;
  }
  console.log(`${label}: ${JSON.stringify(r)}`);
  results.push(r);
  return r;
}

await attempt("self-transfer gasLimit = 2^24", { to: wallet.address, value: 0n, gasLimit: CAP });
await attempt("self-transfer gasLimit = 2^24 + 1", { to: wallet.address, value: 0n, gasLimit: CAP + 1n });

if (args.battlelib) {
  const art = JSON.parse(readFileSync(args.battlelib, "utf8"));
  const data = art.bytecode;
  let estimate = null;
  try {
    estimate = await provider.estimateGas({ from: wallet.address, data });
  } catch (err) {
    console.log(`estimateGas failed: ${shortError(err)}`);
  }
  console.log(`BattleLib runtime ${(art.deployedBytecode.length - 2) / 2} bytes, estimateGas ${estimate}`);
  if (estimate) await attempt("monolithic BattleLib creation at estimate", { data, gasLimit: estimate });
}

const balanceAfter = await provider.getBalance(wallet.address);
const at = new Date().toISOString();
const out = join(MEASUREMENTS_DIR, `gas-cap-check-sepolia-${at.replace(/[:.]/g, "-")}.json`);
writeJson(out, { kind: "gas-cap-check", at, rpcUrl, cap: CAP.toString(), balanceBeforeWei: balanceBefore, balanceAfterWei: balanceAfter, results });
console.log(`balance after ${ethers.formatEther(balanceAfter)} ETH\nraw: ${out}`);
provider.destroy();
