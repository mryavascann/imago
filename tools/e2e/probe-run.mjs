// Runs N Probe rounds on Sepolia with one SDK line and records timings, gas and decryption behaviour.
// Usage: node probe-run.mjs --sdk <stable|alpha> --rounds <n> [--decrypt-timeout <seconds>]
import { join } from "node:path";
import { ethers } from "ethers";
import {
  connectProvider,
  deployerWallet,
  EXPLORER,
  loadDeployment,
  loadProbeArtifact,
  makeSdk,
  MEASUREMENTS_DIR,
  parseArgs,
  secondsSince,
  shortError,
  sleep,
  stats,
  writeJson,
} from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const line = args.sdk ?? "alpha";
const rounds = Number(args.rounds ?? 2);
const decryptTimeout = Number(args["decrypt-timeout"] ?? 300);
if (!["stable", "alpha"].includes(line) || !(rounds >= 1)) {
  console.error("Usage: node probe-run.mjs --sdk <stable|alpha> --rounds <n>");
  process.exit(2);
}

const deployment = loadDeployment();
const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const { abi } = loadProbeArtifact();
const probe = new ethers.Contract(deployment.address, abi, wallet);
const { sdk, core, meta } = await makeSdk(line, { signer: wallet, rpcUrl });

const balanceBefore = await provider.getBalance(wallet.address);
console.log(`sdk ${meta.npm}  rpc ${rpcUrl}\nProbe ${deployment.address}\nplayer ${wallet.address}  balance before ${ethers.formatEther(balanceBefore)} ETH`);

/** Calls fn until it succeeds or the deadline passes; intervals grow 1,2,3,5,8,13,... capped at 20 s. */
async function retrying(label, fn, { maxSeconds = decryptTimeout, retryAll = true } = {}) {
  const t0 = performance.now();
  const rec = { attempts: 0, firstError: null, errors: [] };
  let a = 1,
    b = 2;
  for (;;) {
    rec.attempts++;
    try {
      const value = await fn();
      rec.secondsToSuccess = secondsSince(t0);
      rec.doneAt = performance.now();
      return { ...rec, ok: true, value };
    } catch (err) {
      const text = shortError(err);
      const retryable = core.isRetryable?.(err) ?? false;
      const hinted = core.retryAfterSeconds?.(err);
      rec.firstError ??= text;
      if (rec.errors.length < 5) rec.errors.push({ t: secondsSince(t0), retryable, text: text.slice(0, 400) });
      const looksTransient = retryable || /not (yet )?(authorized|allowed|entitled|ready|found)|propagat|acl|timeout|503|502|429|fetch failed/i.test(text);
      if ((!retryAll && !looksTransient) || secondsSince(t0) > maxSeconds) {
        rec.secondsToGiveUp = secondsSince(t0);
        return { ...rec, ok: false, error: text, errorName: err?.name, errorCode: err?.code };
      }
      const wait = hinted ?? Math.min(a, 20);
      console.log(`  [${label}] attempt ${rec.attempts} failed (${retryable ? "retryable" : "not retryable"}): ${text.slice(0, 160)} -> retry in ${wait}s`);
      await sleep(wait * 1000);
      [a, b] = [b, a + b];
    }
  }
}

function pick(record, handle) {
  const key = Object.keys(record).find((k) => k.toLowerCase() === handle.toLowerCase());
  return key === undefined ? undefined : record[key];
}

function decodeRevert(err) {
  const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  if (data && typeof data === "string") {
    try {
      const parsed = probe.interface.parseError(data);
      if (parsed) return `${parsed.name}(${parsed.args.map(String).join(",")})`;
    } catch {}
  }
  return err?.revert ? `${err.revert.name}(${err.revert.args.map(String).join(",")})` : shortError(err);
}

const results = [];
for (let i = 0; i < rounds; i++) {
  const r = { round: i };
  const values = [i % 4, 2, 3, 0];
  r.values = values;
  console.log(`\n== round ${i + 1}/${rounds}  values ${values.join(",")}`);
  try {
    // 1. Encrypt four values under one proof.
    let t = performance.now();
    const enc = await sdk.encrypt({
      values: values.map((v) => ({ type: "euint8", value: BigInt(v) })),
      contractAddress: deployment.address,
      userAddress: wallet.address,
    });
    r.encryptSeconds = secondsSince(t);
    r.handleCount = enc.encryptedValues.length;
    r.proofBytes = (enc.inputProof.length - 2) / 2;
    const playArgs = [...enc.encryptedValues, enc.inputProof];

    // 2. estimateGas, send, wait for one confirmation.
    r.playGasEstimate = (await probe.play.estimateGas(...playArgs)).toString();
    t = performance.now();
    const tx = await probe.play(...playArgs, { gasLimit: (BigInt(r.playGasEstimate) * 13n) / 10n });
    r.playTx = tx.hash;
    const receipt = await tx.wait(1);
    r.playConfirmSeconds = secondsSince(t);
    r.playGasUsed = receipt.gasUsed.toString();
    r.playBlock = receipt.blockNumber;
    r.playCostWei = (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString();
    const tReceipt = performance.now();
    console.log(`  play ${tx.hash}  gas ${r.playGasUsed}  block ${r.playBlock}  ${r.playConfirmSeconds}s`);

    // 3. Played event and the round's handles.
    const ev = receipt.logs.map((l) => { try { return probe.interface.parseLog(l); } catch { return null; } }).find((x) => x?.name === "Played");
    const id = ev.args.id;
    r.roundId = id.toString();
    r.inputAllowedToContract = ev.args.inputAllowedToContract;
    // Load-balanced public RPCs can answer from a node that has not seen the receipt's block yet:
    // re-read until the round exists (zero handles would otherwise "decrypt" to 0 locally).
    let round;
    r.getRoundReads = 0;
    for (;;) {
      r.getRoundReads++;
      round = await probe.getRound(id);
      if (round[0] !== ethers.ZeroAddress && round[1] !== ethers.ZeroHash) break;
      if (r.getRoundReads >= 30) throw new Error(`getRound(${id}) still empty after ${r.getRoundReads} reads`);
      await sleep(1000);
    }
    const [player, hit, mine, sealed_] = [round[0], round[1], round[2], round[3]];
    r.handles = { hit, mine, sealed: sealed_ };
    r.player = player;

    // 4. Public decryption of `hit` and user decryption of `mine`, in parallel.
    const [pub, usr] = await Promise.all([
      retrying("public hit", () => sdk.decryption.decryptPublicValues([hit])),
      retrying("user mine", () => sdk.decryption.decryptValues([{ encryptedValue: mine, contractAddress: deployment.address }])),
    ]);
    const secondsFromReceipt = (res) => (res.ok ? Number(((res.doneAt - tReceipt) / 1000).toFixed(3)) : null);
    r.publicDecrypt = { ok: pub.ok, attempts: pub.attempts, secondsFromReceipt: secondsFromReceipt(pub), firstError: pub.firstError, errors: pub.errors, error: pub.error };
    r.userDecrypt = { ok: usr.ok, attempts: usr.attempts, secondsFromReceipt: secondsFromReceipt(usr), firstError: usr.firstError, errors: usr.errors, error: usr.error };
    if (!pub.ok) throw new Error(`public decryption failed: ${pub.error}`);
    const hitClear = Boolean(pick(pub.value.clearValues, hit));
    r.hitClear = hitClear;
    r.decryptionProofBytes = (pub.value.decryptionProof.length - 2) / 2;
    r.abiEncodedClearValues = pub.value.abiEncodedClearValues;
    if (usr.ok) {
      const mineClear = Number(pick(usr.value, mine));
      r.mineClear = mineClear;
      r.mineMatchesExpectation = mineClear === (hitClear ? values.reduce((s, v) => s + v, 0) : values[1]);
    }
    console.log(`  hit=${hitClear} (public, ${r.publicDecrypt.secondsFromReceipt}s, ${pub.attempts} tries)  mine=${r.mineClear} (user, ${r.userDecrypt.secondsFromReceipt}s, ${usr.attempts} tries)`);
    r.secondsReceiptToBothDecrypted = secondsSince(tReceipt);

    // 5. settle with the KMS proof.
    // Retried: a lagging RPC node can revert the estimate for a round it has not seen yet.
    r.settleEstimateErrors = [];
    for (let k = 0; ; k++) {
      try {
        r.settleGasEstimate = (await probe.settle.estimateGas(id, hitClear, pub.value.decryptionProof)).toString();
        break;
      } catch (err) {
        r.settleEstimateErrors.push({ error: decodeRevert(err), data: err?.data ?? err?.info?.error?.data ?? null });
        if (k >= 5) throw err;
        await sleep(2000);
      }
    }
    t = performance.now();
    const stx = await probe.settle(id, hitClear, pub.value.decryptionProof, { gasLimit: (BigInt(r.settleGasEstimate) * 13n) / 10n });
    r.settleTx = stx.hash;
    const sreceipt = await stx.wait(1);
    r.settleConfirmSeconds = secondsSince(t);
    r.settleGasUsed = sreceipt.gasUsed.toString();
    r.settleBlock = sreceipt.blockNumber;
    r.settleCostWei = (sreceipt.gasUsed * (sreceipt.gasPrice ?? 0n)).toString();
    console.log(`  settle ${stx.hash}  gas ${r.settleGasUsed}  ${r.settleConfirmSeconds}s`);

    // 6. On-chain state and replay protection (no gas spent).
    // Read at (or after) the settle block; a lagging RPC node would otherwise report the pre-settle state.
    let after;
    for (let k = 0; ; k++) {
      try {
        after = await probe.getRound(id, { blockTag: sreceipt.blockNumber });
        if (after[4] || k >= 15) break;
      } catch (err) {
        if (k >= 15) throw err;
      }
      await sleep(1000);
    }
    r.settledOnChain = after[4];
    r.hitClearOnChain = after[5];
    try {
      await probe.settle.staticCall(id, hitClear, pub.value.decryptionProof, { blockTag: sreceipt.blockNumber });
      r.secondSettleReverts = false;
    } catch (err) {
      r.secondSettleReverts = true;
      r.secondSettleError = decodeRevert(err);
    }

    // 7. `sealed_` must not be decryptable by anyone (single attempt, no retry).
    try {
      const v = await sdk.decryption.decryptValues([{ encryptedValue: sealed_, contractAddress: deployment.address }]);
      r.sealedDecrypt = { failed: false, unexpectedValue: String(pick(v, sealed_)) };
    } catch (err) {
      r.sealedDecrypt = { failed: true, errorName: err?.name, errorCode: err?.code, error: shortError(err) };
    }
    console.log(`  settled=${r.settledOnChain}  replay reverts=${r.secondSettleReverts} (${r.secondSettleError})  sealed decrypt failed=${r.sealedDecrypt.failed}  inputAllowedToContract=${r.inputAllowedToContract}`);
    r.ok = true;
  } catch (err) {
    r.ok = false;
    r.error = shortError(err);
    console.log(`  ROUND FAILED: ${r.error}`);
  }
  results.push(r);
}

const balanceAfter = await provider.getBalance(wallet.address);
const summary = {
  playConfirmSeconds: stats(results.map((r) => r.playConfirmSeconds)),
  publicDecryptSecondsFromReceipt: stats(results.map((r) => r.publicDecrypt?.secondsFromReceipt)),
  userDecryptSecondsFromReceipt: stats(results.map((r) => r.userDecrypt?.secondsFromReceipt)),
  settleConfirmSeconds: stats(results.map((r) => r.settleConfirmSeconds)),
  encryptSeconds: stats(results.map((r) => r.encryptSeconds)),
  playGasUsed: stats(results.map((r) => Number(r.playGasUsed))),
  settleGasUsed: stats(results.map((r) => Number(r.settleGasUsed))),
  roundsOk: results.filter((r) => r.ok).length,
  rounds,
};
const record = {
  kind: "probe-run",
  sdk: line,
  package: meta.npm,
  at: new Date().toISOString(),
  node: process.version,
  rpcUrl,
  probe: deployment.address,
  player: wallet.address,
  balanceBeforeWei: balanceBefore.toString(),
  balanceAfterWei: balanceAfter.toString(),
  spentWei: (balanceBefore - balanceAfter).toString(),
  summary,
  results,
};
const out = join(MEASUREMENTS_DIR, `probe-sepolia-${line}-${record.at.replace(/[:.]/g, "-")}.json`);
writeJson(out, record);

console.log(`\n== summary (${line}, ${summary.roundsOk}/${rounds} rounds ok)`);
for (const [k, v] of Object.entries(summary)) if (v && typeof v === "object") console.log(`${k.padEnd(34)} min ${v.min}  median ${v.median}  max ${v.max}  (n=${v.n})`);
console.log(`balance after ${ethers.formatEther(balanceAfter)} ETH  (spent ${ethers.formatEther(balanceBefore - balanceAfter)} ETH)`);
const first = results.find((r) => r.playTx);
if (first) console.log(`example play ${EXPLORER}/tx/${first.playTx}${first.settleTx ? `\nexample settle ${EXPLORER}/tx/${first.settleTx}` : ""}`);
console.log(`raw results: ${out}`);
sdk.terminate?.();
provider.destroy();
process.exit(0);
