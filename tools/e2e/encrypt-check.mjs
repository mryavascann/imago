// No-funds check: for each SDK line, initialise for Sepolia, encrypt four uint8 values under one input proof.
// Usage: node encrypt-check.mjs [--sdk stable|alpha] [--contract 0x...]
// Without --contract it uses the deployed Probe address if present, else a placeholder.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerAddress, DEPLOYMENT_FILE, loadDeployment, makeSdk, MEASUREMENTS_DIR, parseArgs, secondsSince, shortError, writeJson } from "./lib.mjs";

const PLACEHOLDER = "0x000000000000000000000000000000000000dEaD";
const args = parseArgs(process.argv.slice(2));
const lines = args.sdk ? [args.sdk] : ["stable", "alpha"];
const contractAddress = ethers.getAddress(args.contract ?? (existsSync(DEPLOYMENT_FILE) ? loadDeployment().address : PLACEHOLDER));
const userAddress = deployerAddress();

const { provider, rpcUrl } = await connectProvider();
// Encryption needs no funds and no key: a throwaway signer is enough; the proof is bound to `userAddress`.
const signer = ethers.Wallet.createRandom().connect(provider);

const results = [];
for (const line of lines) {
  const r = { sdk: line, rpcUrl, contractAddress, userAddress, values: [1, 2, 3, 0] };
  const t0 = performance.now();
  let sdk;
  try {
    const made = await makeSdk(line, { signer, rpcUrl });
    sdk = made.sdk;
    r.package = made.meta.npm;
    r.initSeconds = secondsSince(t0);
    const t1 = performance.now();
    const enc = await sdk.encrypt({
      values: r.values.map((v) => ({ type: "euint8", value: BigInt(v) })),
      contractAddress,
      userAddress,
    });
    r.encryptSeconds = secondsSince(t1);
    r.handleCount = enc.encryptedValues.length;
    r.handles = [...enc.encryptedValues];
    r.proofBytes = (enc.inputProof.length - 2) / 2;
    // Second encryption: keys are cached, so this is the steady-state cost.
    const t2 = performance.now();
    await sdk.encrypt({ values: r.values.map((v) => ({ type: "euint8", value: BigInt(v) })), contractAddress, userAddress });
    r.encryptSecondsWarm = secondsSince(t2);
    r.ok = true;
  } catch (err) {
    r.ok = false;
    r.error = shortError(err);
    r.errorCode = err?.code;
    r.errorName = err?.name;
  } finally {
    r.totalSeconds = secondsSince(t0);
    try {
      sdk?.terminate?.();
    } catch {}
  }
  results.push(r);
  console.log(
    r.ok
      ? `[${line}] OK  init ${r.initSeconds}s  encrypt ${r.encryptSeconds}s (warm ${r.encryptSecondsWarm}s)  handles ${r.handleCount}  proof ${r.proofBytes} bytes`
      : `[${line}] FAIL after ${r.totalSeconds}s: ${r.error}`,
  );
}

const out = join(MEASUREMENTS_DIR, `encrypt-check-sepolia-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeJson(out, { kind: "encrypt-check", at: new Date().toISOString(), node: process.version, results });
console.log(`raw results: ${out}`);
provider.destroy();
process.exit(0);
