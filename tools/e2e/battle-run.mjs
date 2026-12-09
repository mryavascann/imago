// Battle on Sepolia (BattleHarness): gas estimates, then real plan-A and plan-B battles with timings and decryption.
// Usage: node battle-run.mjs [--plan-a 10] [--plan-b 3] [--evolve-at 10] [--decrypt-timeout 300]
//   Hatches two fresh creatures (challenger A, defender B; same wallet owns both), seals B, estimates every entry
//   point, runs `battleOneTx` plan-a times (run number evolve-at with evolve = true), then plan-b times
//   `seal(A)` + `battleSealed(A, B)`. Every battle: public decrypt of the winner (with proof, checked by
//   KMSVerifier eth_call) and user decrypt of the challenger's private view, in parallel.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import {
  connectProvider,
  deployerWallet,
  EXPLORER,
  HERE,
  makeSdk,
  MEASUREMENTS_DIR,
  parseArgs,
  REPO_ROOT,
  secondsSince,
  shortError,
  sleep,
  stats,
  writeJson,
} from "./lib.mjs";

const TX_GAS_CAP = 16_777_216;
const KMS_VERIFIER = "0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A";
const kmsIface = new ethers.Interface([
  "function verifyDecryptionEIP712KMSSignatures(bytes32[] handlesList, bytes decryptedResult, bytes decryptionProof) returns (bool)",
]);

const args = parseArgs(process.argv.slice(2));
const planA = Number(args["plan-a"] ?? 10);
const planB = Number(args["plan-b"] ?? 3);
const evolveAt = Number(args["evolve-at"] ?? planA); // 1-based run number; 0 = never
const decryptTimeout = Number(args["decrypt-timeout"] ?? 300);

const deployment = JSON.parse(readFileSync(join(HERE, "deployments", "sepolia-battle.json"), "utf8"));
const { abi } = JSON.parse(readFileSync(join(REPO_ROOT, "contracts", "artifacts", "contracts", "test", "BattleHarness.sol", "BattleHarness.json"), "utf8"));
const harnessAddress = deployment.BattleHarness.address;

const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const harness = new ethers.Contract(harnessAddress, abi, wallet);
const { sdk, core, meta } = await makeSdk("alpha", { signer: wallet, rpcUrl });
const balanceBefore = await provider.getBalance(wallet.address);
console.log(`sdk ${meta.npm}  rpc ${rpcUrl}\nBattleHarness ${harnessAddress}\nplayer ${wallet.address}  balance before ${ethers.formatEther(balanceBefore)} ETH`);

// Fresh creature ids per invocation (cold storage, like a new player).
const base = BigInt(Date.now()) * 10n;
const A = base + 1n;
const B = base + 2n;
const NO_EVOLVE = { evolve: false, guessElement: 0, guessAffinity: 0 };
const EVOLVE = { evolve: true, guessElement: 1, guessAffinity: 2 };
const SETUPS_A = [
  [8, 0, 8, 0, 2],
  [4, 4, 4, 4, 1],
  [5, 3, 6, 2, 0],
  [2, 6, 2, 6, 3],
  [8, 8, 0, 0, 0],
];
const SETUP_B = [8, 0, 8, 0, 2];

const pct = (g) => Number(((Number(g) / TX_GAS_CAP) * 100).toFixed(1));
const record = {
  kind: "battle-run",
  sdk: "alpha",
  package: meta.npm,
  at: new Date().toISOString(),
  node: process.version,
  rpcUrl,
  harness: harnessAddress,
  battleLib: deployment.BattleLib.address,
  player: wallet.address,
  creatures: { challenger: A.toString(), defender: B.toString() },
  balanceBeforeWei: balanceBefore.toString(),
  estimates: {},
  setupTxs: {},
  planA: [],
  planB: [],
};

function decodeRevert(err) {
  const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  if (data && typeof data === "string") {
    try {
      const parsed = harness.interface.parseError(data);
      if (parsed) return `${parsed.name}(${parsed.args.map(String).join(",")})`;
    } catch {}
  }
  return shortError(err);
}

async function estimate(label, fn) {
  // Retried: a lagging RPC node may not have seen the previous transaction yet.
  const errors = [];
  for (let k = 0; ; k++) {
    try {
      const g = await fn();
      const r = { gas: Number(g), pctOfCap: pct(g), errorsBefore: errors };
      record.estimates[label] ??= r;
      console.log(`  estimate ${label}: ${g} (${r.pctOfCap}% of 2^24)`);
      return g;
    } catch (err) {
      errors.push(decodeRevert(err));
      if (k >= 5) {
        record.estimates[label] ??= { error: errors.at(-1), errors };
        throw new Error(`estimate ${label} failed: ${errors.at(-1)}`);
      }
      await sleep(2000);
    }
  }
}

async function send(label, method, params, gasEstimate) {
  const t = performance.now();
  const tx = await harness[method](...params, { gasLimit: (gasEstimate * 12n) / 10n });
  const receipt = await tx.wait(1);
  const out = {
    tx: tx.hash,
    gasEstimate: Number(gasEstimate),
    gasUsed: Number(receipt.gasUsed),
    pctOfCap: pct(receipt.gasUsed),
    block: receipt.blockNumber,
    confirmSeconds: secondsSince(t),
    costWei: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(),
    status: receipt.status,
  };
  console.log(`  ${label} ${tx.hash}  gas ${out.gasUsed}  block ${out.block}  ${out.confirmSeconds}s`);
  return { out, receipt, tReceipt: performance.now() };
}

async function encryptSetup(values) {
  const t = performance.now();
  const enc = await sdk.encrypt({
    values: values.map((v) => ({ type: "euint8", value: BigInt(v) })),
    contractAddress: harnessAddress,
    userAddress: wallet.address,
  });
  return { handles: enc.encryptedValues, proof: enc.inputProof, seconds: secondsSince(t) };
}

/** Calls fn until it succeeds or the deadline passes; intervals grow 1,2,3,5,8,13,... capped at 20 s (as probe-run). */
async function retrying(label, fn, { maxSeconds = decryptTimeout } = {}) {
  const t0 = performance.now();
  const rec = { attempts: 0, firstError: null, errors: [] };
  let a = 1,
    b = 2;
  for (;;) {
    rec.attempts++;
    try {
      const value = await fn();
      rec.doneAt = performance.now();
      return { ...rec, ok: true, value };
    } catch (err) {
      const text = shortError(err);
      const retryable = core.isRetryable?.(err) ?? false;
      const hinted = core.retryAfterSeconds?.(err);
      rec.firstError ??= text;
      if (rec.errors.length < 5) rec.errors.push({ t: secondsSince(t0), retryable, text: text.slice(0, 400) });
      if (secondsSince(t0) > maxSeconds) return { ...rec, ok: false, error: text };
      const wait = hinted ?? Math.min(a, 20);
      console.log(`  [${label}] attempt ${rec.attempts} failed (${retryable ? "retryable" : "not retryable"}): ${text.slice(0, 160)} -> retry in ${wait}s`);
      await sleep(wait * 1000);
      [a, b] = [b, a + b];
    }
  }
}

const pick = (obj, h) => {
  const key = Object.keys(obj).find((k) => k.toLowerCase() === h.toLowerCase());
  return key === undefined ? undefined : obj[key];
};

/** Reads the battle's handles (at the receipt block, re-read while a lagging node returns an empty struct). */
async function readBattle(receipt) {
  const ev = receipt.logs.map((l) => { try { return harness.interface.parseLog(l); } catch { return null; } }).find((x) => x?.name === "Battle");
  const id = ev.args.battleId;
  for (let k = 1; ; k++) {
    try {
      const v = await harness.getBattle(id, { blockTag: receipt.blockNumber });
      if (v.challengerWins !== ethers.ZeroHash) return { id, v, reads: k };
    } catch (err) {
      if (k >= 30) throw err;
    }
    if (k >= 30) throw new Error(`getBattle(${id}) still empty`);
    await sleep(1000);
  }
}

/** Winner (public, with proof) and the challenger's private view (user decryption), requested in parallel. */
async function decryptBattle(r, receipt, tReceipt) {
  const { id, v, reads } = await readBattle(receipt);
  r.battleId = id.toString();
  r.getBattleReads = reads;
  const wins = v.challengerWins;
  const priv = { hitView: [...v.hitView], flags: v.flags, barsA: v.barsA, extraA: v.extraA };
  const privHandles = [...new Set([...priv.hitView, priv.flags, priv.barsA, priv.extraA])];
  const [pub, usr] = await Promise.all([
    retrying("public winner", () => sdk.decryption.decryptPublicValues([wins])),
    retrying("user view", () => sdk.decryption.decryptValues(privHandles.map((h) => ({ encryptedValue: h, contractAddress: harnessAddress })))),
  ]);
  const fromReceipt = (res) => (res.ok ? Number(((res.doneAt - tReceipt) / 1000).toFixed(3)) : null);
  r.publicDecrypt = { ok: pub.ok, attempts: pub.attempts, secondsFromReceipt: fromReceipt(pub), firstError: pub.firstError, errors: pub.errors, error: pub.error };
  r.userDecrypt = { ok: usr.ok, attempts: usr.attempts, secondsFromReceipt: fromReceipt(usr), handles: privHandles.length, firstError: usr.firstError, errors: usr.errors, error: usr.error };
  r.secondsReceiptToBoth = pub.ok && usr.ok ? Math.max(r.publicDecrypt.secondsFromReceipt, r.userDecrypt.secondsFromReceipt) : null;
  if (pub.ok) {
    const w = pick(pub.value.clearValues, wins);
    r.challengerWins = w;
    r.decryptionProofBytes = (pub.value.decryptionProof.length - 2) / 2;
    try {
      const data = kmsIface.encodeFunctionData("verifyDecryptionEIP712KMSSignatures", [[wins], pub.value.abiEncodedClearValues, pub.value.decryptionProof]);
      r.proofVerifiedOnChain = kmsIface.decodeFunctionResult("verifyDecryptionEIP712KMSSignatures", await provider.call({ to: KMS_VERIFIER, data }))[0];
    } catch (err) {
      r.proofVerifiedOnChain = `error: ${shortError(err)}`;
    }
  }
  if (usr.ok) {
    const n = (h) => Number(pick(usr.value, h));
    r.view = { hitView: priv.hitView.map(n), flags: n(priv.flags), barsA: n(priv.barsA), extraA: n(priv.extraA) };
  }
  r.checks = checkView(r);
  console.log(
    `  winner=${r.challengerWins} (public ${r.publicDecrypt.secondsFromReceipt}s/${pub.attempts} tries, proof ok ${r.proofVerifiedOnChain})  view=${JSON.stringify(r.view)} (user ${r.userDecrypt.secondsFromReceipt}s/${usr.attempts} tries)  checks ${r.checks.ok ? "ok" : JSON.stringify(r.checks.problems)}`,
  );
}

/** Self-consistency of the decrypted values (ranges from BattleLib's overflow analysis and view encodings). */
function checkView(r) {
  const problems = [];
  if (typeof r.challengerWins !== "boolean") problems.push(`winner not boolean: ${r.challengerWins}`);
  const v = r.view;
  if (!v) return { ok: false, problems: [...problems, "no private view"] };
  v.hitView.forEach((h, i) => { if (!(h >= 0 && h <= 24)) problems.push(`hitView[${i}]=${h} outside 0..24`); });
  if (!(v.flags >= 0 && v.flags <= 31)) problems.push(`flags=${v.flags} > 5 bits`);
  if (!(v.barsA >= 0 && v.barsA <= 63)) problems.push(`barsA=${v.barsA} > 6 bits`);
  const bars = [v.barsA & 3, (v.barsA >> 2) & 3, (v.barsA >> 4) & 3];
  if (bars[1] > bars[0] || bars[2] > bars[1]) problems.push(`bars not monotone: ${bars}`);
  if (!((v.extraA & 3) <= 2 && v.extraA <= 7)) problems.push(`extraA=${v.extraA} invalid`);
  // Once a side has fainted no later strike happens: every later hitView is 0.
  const firstZeroBar = bars.findIndex((b) => b === 0);
  const derived = { aFirst: Boolean(v.flags & 1), surge: Boolean(v.flags & 2), crits: [(v.flags >> 2) & 1, (v.flags >> 3) & 1, (v.flags >> 4) & 1], bars, effectiveness: v.extraA & 3, attunedShown: Boolean(v.extraA & 4), challengerFainted: firstZeroBar >= 0 };
  if (derived.challengerFainted && r.challengerWins === true) problems.push("challenger fainted but wins");
  return { ok: problems.length === 0, problems, derived };
}

// ------------------------------------------------------------------------------------------------------------
try {
  console.log(`\n== setup: hatch A=${A} and B=${B}, seal B`);
  const gHatch = await estimate("hatch", () => harness.hatch.estimateGas(A));
  record.setupTxs.hatchA = (await send("hatch A", "hatch", [A], gHatch)).out;
  const gHatchB = await harness.hatch.estimateGas(B);
  record.setupTxs.hatchB = (await send("hatch B", "hatch", [B], gHatchB)).out;
  const encB = await encryptSetup(SETUP_B);
  const gSealB = await estimate("seal (first seal of a creature)", () => harness.seal.estimateGas(B, encB.handles, encB.proof));
  record.setupTxs.sealB = (await send("seal B", "seal", [B, encB.handles, encB.proof], gSealB)).out;
  record.setupTxs.sealB.encryptSeconds = encB.seconds;

  // Estimates of both plan-A variants on the same (unevolved, unsealed) challenger.
  const encE = await encryptSetup(SETUPS_A[0]);
  await estimate("battleOneTx (first battle of the challenger)", () => harness.battleOneTx.estimateGas(A, B, encE.handles, encE.proof, 0, NO_EVOLVE));
  await estimate("battleOneTx + evolve (first battle of the challenger)", () => harness.battleOneTx.estimateGas(A, B, encE.handles, encE.proof, 0, EVOLVE));

  for (let i = 1; i <= planA; i++) {
    const evolve = i === evolveAt;
    const setup = SETUPS_A[(i - 1) % SETUPS_A.length];
    const arena = (i - 1) % 4;
    const r = { run: i, plan: "A", evolve, setup, arena };
    console.log(`\n== plan A ${i}/${planA}  setup ${setup.join(",")}  arena ${arena}${evolve ? "  EVOLVE" : ""}`);
    try {
      const enc = await encryptSetup(setup);
      r.encryptSeconds = enc.seconds;
      const req = evolve ? EVOLVE : NO_EVOLVE;
      const label = evolve ? "battleOneTx + evolve" : i === 1 ? "battleOneTx (first battle of the challenger)" : "battleOneTx (later battle)";
      const g = await estimate(label, () => harness.battleOneTx.estimateGas(A, B, enc.handles, enc.proof, arena, req));
      const { out, receipt, tReceipt } = await send("battleOneTx", "battleOneTx", [A, B, enc.handles, enc.proof, arena, req], g);
      Object.assign(r, out);
      if (evolve) {
        r.evolvedEvent = receipt.logs.some((l) => { try { return harness.interface.parseLog(l)?.name === "Evolved"; } catch { return false; } });
        const evo = await harness.getEvolution(A, { blockTag: receipt.blockNumber });
        r.evolution = { evolved: evo.evolved, radiant: evo.radiant, plain: evo.plain, elementRight: evo.elementRight };
      }
      await decryptBattle(r, receipt, tReceipt);
      r.clickToResultSeconds = r.secondsReceiptToBoth == null ? null : Number((r.encryptSeconds + r.confirmSeconds + r.secondsReceiptToBoth).toFixed(3));
      r.ok = r.publicDecrypt.ok && r.userDecrypt.ok;
    } catch (err) {
      r.ok = false;
      r.error = shortError(err);
      console.log(`  RUN FAILED: ${r.error}`);
    }
    record.planA.push(r);
  }

  for (let i = 1; i <= planB; i++) {
    const setup = SETUPS_A[(i + 1) % SETUPS_A.length];
    const arena = i % 4;
    const r = { run: i, plan: "B", setup, arena };
    console.log(`\n== plan B ${i}/${planB}  setup ${setup.join(",")}  arena ${arena}`);
    try {
      const enc = await encryptSetup(setup);
      r.encryptSeconds = enc.seconds;
      const gSeal = await estimate("seal (re-seal of a sealed creature)", () => harness.seal.estimateGas(A, enc.handles, enc.proof));
      const s = await send("seal", "seal", [A, enc.handles, enc.proof], gSeal);
      r.seal = s.out;
      const gB = await estimate("battleSealed", () => harness.battleSealed.estimateGas(A, B, arena));
      const { out, receipt, tReceipt } = await send("battleSealed", "battleSealed", [A, B, arena], gB);
      Object.assign(r, out);
      r.secondsSealReceiptToBattleSent = Number(((tReceipt - s.tReceipt) / 1000 - out.confirmSeconds).toFixed(3));
      await decryptBattle(r, receipt, tReceipt);
      r.clickToResultSeconds = r.secondsReceiptToBoth == null ? null : Number((r.encryptSeconds + (tReceipt - s.tReceipt) / 1000 + s.out.confirmSeconds + r.secondsReceiptToBoth).toFixed(3));
      r.ok = r.publicDecrypt.ok && r.userDecrypt.ok;
    } catch (err) {
      r.ok = false;
      r.error = shortError(err);
      console.log(`  RUN FAILED: ${r.error}`);
    }
    record.planB.push(r);
  }
} catch (err) {
  record.fatal = shortError(err);
  console.log(`FATAL: ${record.fatal}`);
}

const balanceAfter = await provider.getBalance(wallet.address);
record.balanceAfterWei = balanceAfter.toString();
record.spentWei = (balanceBefore - balanceAfter).toString();
const summarize = (runs) => ({
  ok: runs.filter((r) => r.ok).length,
  n: runs.length,
  encryptSeconds: stats(runs.map((r) => r.encryptSeconds)),
  sealConfirmSeconds: stats(runs.map((r) => r.seal?.confirmSeconds)),
  confirmSeconds: stats(runs.map((r) => r.confirmSeconds)),
  publicSecondsFromReceipt: stats(runs.map((r) => r.publicDecrypt?.secondsFromReceipt)),
  userSecondsFromReceipt: stats(runs.map((r) => r.userDecrypt?.secondsFromReceipt)),
  receiptToBothSeconds: stats(runs.map((r) => r.secondsReceiptToBoth)),
  clickToResultSeconds: stats(runs.map((r) => r.clickToResultSeconds)),
  publicAttemptsMax: Math.max(0, ...runs.map((r) => r.publicDecrypt?.attempts ?? 0)),
  userAttemptsMax: Math.max(0, ...runs.map((r) => r.userDecrypt?.attempts ?? 0)),
  gasUsed: stats(runs.map((r) => r.gasUsed)),
  sealGasUsed: stats(runs.map((r) => r.seal?.gasUsed)),
  checksOk: runs.filter((r) => r.checks?.ok).length,
});
record.summary = { planA: summarize(record.planA), planB: summarize(record.planB) };
const out = join(MEASUREMENTS_DIR, `battle-sepolia-alpha-${record.at.replace(/[:.]/g, "-")}.json`);
writeJson(out, record);
console.log(`\n== summary\n${JSON.stringify(record.summary, null, 2)}`);
console.log(`balance after ${ethers.formatEther(balanceAfter)} ETH (spent ${ethers.formatEther(balanceBefore - balanceAfter)} ETH)`);
console.log(`raw results: ${out}`);
const ex = record.planA.find((r) => r.tx && !r.evolve);
if (ex) console.log(`example battleOneTx ${EXPLORER}/tx/${ex.tx}`);
sdk.terminate?.();
provider.destroy();
process.exit(0);
