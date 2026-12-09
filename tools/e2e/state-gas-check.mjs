// Measures Sepolia gas prices of state creation with raw init code (eth_estimateGas only, no tx),
// and optionally (--burn) sends one creation whose init code burns > 2^24 gas in a compute loop and stores nothing,
// to see whether the 2^24 per-transaction cap applies to plain execution gas.
// Usage: node state-gas-check.mjs [--burn]
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, MEASUREMENTS_DIR, parseArgs, shortError, writeJson } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const from = wallet.address;

const hex2 = (n) => n.toString(16).padStart(4, "0");
const hex1 = (n) => n.toString(16).padStart(2, "0");
/** init code returning `n` zero bytes as runtime code: PUSH2 n PUSH1 0 RETURN */
const returnBytes = (n) => `0x61${hex2(n)}6000f3`;
/** init code writing value 1 into slots 1..k, then STOP (empty runtime) */
const storeSlots = (k) => "0x" + Array.from({ length: k }, (_, i) => `6001${"60" + hex1(i + 1)}55`).join("") + "00";

async function est(data) {
  try {
    return Number(await provider.estimateGas({ from, data }));
  } catch (err) {
    return `error: ${shortError(err)}`;
  }
}

const out = { kind: "state-gas-check", at: new Date().toISOString(), rpcUrl, block: await provider.getBlockNumber() };
out.selfTransfer = Number(await provider.estimateGas({ from, to: from, value: 0n }));
out.codeBytes = {};
for (const n of [0, 1, 100, 1000, 4000, 10000, 20000]) out.codeBytes[n] = await est(returnBytes(n));
out.newSlots = {};
for (const k of [0, 1, 2, 10, 20, 40]) out.newSlots[k] = await est(storeSlots(k));
const cb = out.codeBytes;
out.derived = {
  gasPerCodeByte_1000_to_10000: (cb[10000] - cb[1000]) / 9000,
  gasPerCodeByte_0_to_20000: (cb[20000] - cb[0]) / 20000,
  gasPerNewSlot_0_to_40: (out.newSlots[40] - out.newSlots[0]) / 40,
  gasPerNewSlot_10_to_40: (out.newSlots[40] - out.newSlots[10]) / 30,
};
console.log(JSON.stringify(out, null, 2));

if (args.burn) {
  // JUMPDEST GAS PUSH3 100000 LT PUSH1 0 JUMPI STOP : loops while gasleft > 100,000
  const data = "0x5b5a620186a010600057" + "00";
  const gasLimit = 18_000_000n;
  const r = { gasLimit: gasLimit.toString() };
  try {
    const tx = await wallet.sendTransaction({ data, gasLimit });
    r.txHash = tx.hash;
    const receipt = await tx.wait(1);
    Object.assign(r, { accepted: true, status: receipt.status, gasUsed: receipt.gasUsed.toString(), block: receipt.blockNumber });
  } catch (err) {
    Object.assign(r, { accepted: false, error: shortError(err), rpcError: err?.info?.error ?? null });
  }
  out.computeBurn = r;
  console.log(`compute burn: ${JSON.stringify(r)}`);
}

const file = join(MEASUREMENTS_DIR, `state-gas-check-sepolia-${out.at.replace(/[:.]/g, "-")}.json`);
writeJson(file, out);
console.log(`raw: ${file}`);
provider.destroy();
