// No-funds check: public decryption on Sepolia for each SDK line, and on-chain verification of the KMS proof.
// Takes a handle that some Sepolia contract already made publicly decryptable (ACL AllowedForDecryption event),
// asks the relayer for clear value + ABI-encoded clear values + decryption proof, then verifies the proof with
// KMSVerifier.verifyDecryptionEIP712KMSSignatures via eth_call (what FHE.checkSignatures does). No gas is spent.
// Usage: node public-decrypt-check.mjs [--sdk stable|alpha] [--handle 0x...]
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, makeSdk, MEASUREMENTS_DIR, parseArgs, secondsSince, shortError, writeJson } from "./lib.mjs";

const ACL = "0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D";
const KMS_VERIFIER = "0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A";
const ALLOWED_FOR_DECRYPTION = ethers.id("AllowedForDecryption(address,bytes32[])");
const kmsIface = new ethers.Interface([
  "function verifyDecryptionEIP712KMSSignatures(bytes32[] handlesList, bytes decryptedResult, bytes decryptionProof) returns (bool)",
]);

const args = parseArgs(process.argv.slice(2));
const lines = args.sdk ? [args.sdk] : ["stable", "alpha"];
const { provider, rpcUrl } = await connectProvider();

let handle = args.handle;
if (!handle) {
  const latest = await provider.getBlockNumber();
  const logs = await provider.getLogs({ address: ACL, topics: [ALLOWED_FOR_DECRYPTION], fromBlock: latest - 2000, toBlock: latest - 5 });
  const last = logs.at(-1);
  if (!last) throw new Error("no AllowedForDecryption event in the last 2000 blocks");
  handle = ethers.AbiCoder.defaultAbiCoder().decode(["bytes32[]"], last.data)[0][0];
  console.log(`handle ${handle} (made public in block ${last.blockNumber}, tx ${last.transactionHash})`);
}

const signer = ethers.Wallet.createRandom().connect(provider);
const results = [];
for (const line of lines) {
  const r = { sdk: line, handle };
  let sdk;
  try {
    const made = await makeSdk(line, { signer, rpcUrl });
    sdk = made.sdk;
    r.package = made.meta.npm;
    const t = performance.now();
    const res = await sdk.decryption.decryptPublicValues([handle]);
    r.seconds = secondsSince(t);
    const key = Object.keys(res.clearValues).find((k) => k.toLowerCase() === handle.toLowerCase());
    r.clearValue = String(res.clearValues[key]);
    r.abiEncodedClearValues = res.abiEncodedClearValues;
    r.decryptionProofBytes = (res.decryptionProof.length - 2) / 2;
    const data = kmsIface.encodeFunctionData("verifyDecryptionEIP712KMSSignatures", [[handle], res.abiEncodedClearValues, res.decryptionProof]);
    try {
      const ret = await provider.call({ to: KMS_VERIFIER, data });
      r.onChainVerify = { ok: kmsIface.decodeFunctionResult("verifyDecryptionEIP712KMSSignatures", ret)[0] };
    } catch (err) {
      r.onChainVerify = { ok: false, error: shortError(err) };
    }
    r.ok = r.onChainVerify.ok === true;
  } catch (err) {
    r.ok = false;
    r.error = shortError(err);
  } finally {
    try { sdk?.terminate?.(); } catch {}
  }
  results.push(r);
  console.log(
    r.error
      ? `[${line}] public decrypt FAILED: ${r.error}`
      : `[${line}] public decrypt ${r.seconds}s value=${r.clearValue} proof ${r.decryptionProofBytes} bytes; KMSVerifier eth_call -> ${JSON.stringify(r.onChainVerify)}`,
  );
}
const out = join(MEASUREMENTS_DIR, `public-decrypt-check-sepolia-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeJson(out, { kind: "public-decrypt-check", at: new Date().toISOString(), rpcUrl, results });
console.log(`raw results: ${out}`);
provider.destroy();
process.exit(0);
