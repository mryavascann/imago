// No-funds check: simulate Probe.play on Sepolia with eth_call + state override.
// Probe's runtime code is placed at a placeholder address together with the three storage slots its
// constructor writes (ZamaEthereumConfig -> FHE.setCoprocessor), so the real Sepolia InputVerifier,
// ACL and FHEVMExecutor check an input proof produced by each SDK line. Nothing is sent; no gas is spent.
// Usage: node simulate-play.mjs [--sdk stable|alpha]
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerAddress, loadProbeArtifact, makeSdk, MEASUREMENTS_DIR, parseArgs, secondsSince, shortError, writeJson } from "./lib.mjs";

const SIM_ADDRESS = ethers.getAddress("0x00000000000000000000000000000000000e2e01");
// keccak256(abi.encode(uint256(keccak256("confidential.storage.config")) - 1)) & ~bytes32(uint256(0xff))
const CONFIG_SLOT = 0x9e7b61f58c47dc699ac88507c4f5bb9f121c03808c5676a8078fe583e4649700n;
// Sepolia CoprocessorConfig from @fhevm/solidity config/ZamaConfig.sol (_getSepoliaConfig).
const SEPOLIA_CONFIG = [
  "0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D", // ACL
  "0x92C920834Ec8941d2C77D188936E1f7A6f49c127", // FHEVMExecutor (coprocessor)
  "0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A", // KMSVerifier
];

const args = parseArgs(process.argv.slice(2));
const lines = args.sdk ? [args.sdk] : ["stable", "alpha"];
const from = deployerAddress();
const { provider, rpcUrl } = await connectProvider();
const { abi, bytecode } = loadProbeArtifact();
const iface = new ethers.Interface(abi);

// Runtime code exactly as the constructor would return it.
const runtimeCode = await provider.call({ data: bytecode, from });
const stateDiff = {};
SEPOLIA_CONFIG.forEach((addr, i) => {
  stateDiff[ethers.toBeHex(CONFIG_SLOT + BigInt(i), 32)] = ethers.zeroPadValue(addr, 32);
});
const overrides = { [SIM_ADDRESS]: { code: runtimeCode, stateDiff } };

const signer = ethers.Wallet.createRandom().connect(provider);
const results = [];
for (const line of lines) {
  const r = { sdk: line, simAddress: SIM_ADDRESS, from, values: [1, 2, 3, 0] };
  let sdk;
  try {
    const made = await makeSdk(line, { signer, rpcUrl });
    sdk = made.sdk;
    r.package = made.meta.npm;
    let t = performance.now();
    const enc = await sdk.encrypt({ values: r.values.map((v) => ({ type: "euint8", value: BigInt(v) })), contractAddress: SIM_ADDRESS, userAddress: from });
    r.encryptSeconds = secondsSince(t);
    const data = iface.encodeFunctionData("play", [...enc.encryptedValues, enc.inputProof]);
    const tx = { from, to: SIM_ADDRESS, data };
    t = performance.now();
    try {
      const ret = await provider.send("eth_call", [tx, "latest", overrides]);
      r.ethCall = { ok: true, returned: iface.decodeFunctionResult("play", ret)[0].toString(), seconds: secondsSince(t) };
    } catch (err) {
      r.ethCall = { ok: false, error: shortError(err), data: err?.info?.error?.data ?? err?.data };
    }
    try {
      r.estimateGas = BigInt(await provider.send("eth_estimateGas", [tx, "latest", overrides])).toString();
    } catch (err) {
      r.estimateGasError = shortError(err);
    }
    r.ok = r.ethCall.ok;
  } catch (err) {
    r.ok = false;
    r.error = shortError(err);
  } finally {
    try { sdk?.terminate?.(); } catch {}
  }
  results.push(r);
  console.log(
    r.ok
      ? `[${line}] play() simulation OK: returned id ${r.ethCall.returned}; eth_estimateGas ${r.estimateGas ?? `n/a (${r.estimateGasError})`}`
      : `[${line}] play() simulation FAILED: ${r.error ?? r.ethCall?.error}${r.ethCall?.data ? ` data=${r.ethCall.data}` : ""}`,
  );
}
const out = join(MEASUREMENTS_DIR, `simulate-play-sepolia-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeJson(out, { kind: "simulate-play", at: new Date().toISOString(), rpcUrl, results });
console.log(`raw results: ${out}`);
provider.destroy();
process.exit(0);
