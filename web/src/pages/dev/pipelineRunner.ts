// End-to-end check against the deployed Probe contract, run from the browser.
//   encrypt 4 x euint8 -> play (1 signature) -> receipt -> public decrypt of `hit` || private decrypt of `mine`
//   -> settle(hitClear, proof) -> settled state read from chain -> try to decrypt `sealed_` (must fail)
// The record is persisted to localStorage after every step and `resume()` continues from chain state after a reload.
import { toBeHex } from "ethers";
import { PROBE_ADDRESS, ISOLATION_FLAG } from "../../config";
import { suggestedFeeFields } from "../../chain/fees";
import { readRpc, waitForReceipt, withRead } from "../../chain/rpc";
import { decodeProbeError, findPlayed, findSettled, playedFromReceipt, probeInterface, readRoundWhen, roundExists, type Hex } from "../../chain/probe";
import { decryptPrivate, decryptPublic, encryptValues, pickClear } from "../../fhe/api";
import { classifyError, toFheError } from "../../fhe/errors";
import { withDecryptRetry } from "../../fhe/retry";
import { fheDiagnostics } from "../../fhe/sdk";
import { createStore } from "../../lib/store";
import { describeError, now, sleep } from "../../lib/time";
import { advance, fail, isTerminal, pendingSlot, startAction, type ActionStatus } from "../../tx/status";
import { refreshBalance, type ConnectedWallet } from "../../wallet/wallet";

export type DecryptOutcome =
  | { ok: true; clear: string; attempts: number; msFromReceipt: number }
  | { ok: false; kind: string; error: string; attempts?: number };

export type PipelineRecord = {
  id: string;
  player: Hex;
  values: number[];
  /** Block number when the run started (lower bound for log-based recovery). */
  fromBlock: number;
  /** Epoch ms of the play receipt (decrypt timings are measured from it). */
  receiptAt?: number;
  play: ActionStatus;
  roundId?: string;
  inputAllowedToContract?: boolean;
  handles?: { hit: Hex; mine: Hex; sealed: Hex };
  roundReads?: number;
  publicHit?: DecryptOutcome & { proof?: Hex; abiEncoded?: Hex };
  privateMine?: DecryptOutcome;
  settle?: ActionStatus;
  settledOnChain?: { settled: boolean; hitClear: boolean; reads: number };
  sealed?: { outcome: "not-entitled" | "decrypted" | "error"; message: string; ms: number };
  /** Flat per-step timings in ms. */
  timings: Record<string, number>;
};

export type PipelineView = { record: PipelineRecord | null; busy: string | null; note?: string };

const slot = pendingSlot<PipelineRecord>("dev-pipeline", 1);
export const pipelineStore = createStore<PipelineView>({ record: slot.load(), busy: null });

function save(record: PipelineRecord) {
  slot.save(record);
  pipelineStore.set((v) => ({ ...v, record }));
}
const setBusy = (busy: string | null, note?: string) => pipelineStore.set((v) => ({ ...v, busy, note }));
const current = () => pipelineStore.get().record;
function patch(fn: (r: PipelineRecord) => PipelineRecord) {
  const r = current();
  if (r) save(fn(r));
}
const timing = (key: string, ms: number) => patch((r) => ({ ...r, timings: { ...r.timings, [key]: Math.round(ms) } }));

export function clearPipeline() {
  if (pipelineStore.get().busy) return;
  slot.clear();
  pipelineStore.set({ record: null, busy: null });
}

async function ensureSepolia(w: ConnectedWallet) {
  const id = Number(BigInt((await w.ethereum.request({ method: "eth_chainId" })) as string));
  if (id !== 11155111) throw new Error("Switch the wallet to Sepolia first.");
}

/** Estimates via the public RPC (retrying a lagging node), then sends through the wallet; returns the hash at once. */
async function sendTx(w: ConnectedWallet, data: string, label: string): Promise<string> {
  let gas: bigint | undefined;
  for (let k = 0; ; k++) {
    try {
      gas = await withRead((p) => p.estimateGas({ from: w.account, to: PROBE_ADDRESS, data }));
      break;
    } catch (err) {
      const reason = decodeProbeError(err);
      if (reason || k >= 5) throw new Error(`${label} would revert: ${reason ?? describeError(err)}`);
      await sleep(2_000);
    }
  }
  const fees = await suggestedFeeFields();
  const hash = (await w.ethereum.request({
    method: "eth_sendTransaction",
    params: [{ from: w.account, to: PROBE_ADDRESS, data, gas: toBeHex((gas * 13n) / 10n), ...fees }],
  })) as string;
  return hash;
}

function failPlay(err: unknown) {
  const e = toFheError(err);
  patch((r) => ({ ...r, play: fail(r.play, e.kind === "rejected" ? "Transaction rejected in the wallet." : describeError(err), e.kind) }));
}

/** Starts a new run. Needs a connected wallet on Sepolia. */
export async function startPipeline(w: ConnectedWallet, values: number[]) {
  if (pipelineStore.get().busy) return;
  setBusy("play");
  try {
    const fromBlock = await withRead((p) => p.getBlockNumber());
    const record: PipelineRecord = {
      id: crypto.randomUUID(),
      player: w.account,
      values,
      fromBlock,
      play: startAction("encrypting"),
      timings: {},
    };
    save(record);

    let t = now();
    const enc = await encryptValues({
      values: values.map((v) => ({ type: "euint8" as const, value: v })),
      contractAddress: PROBE_ADDRESS,
      userAddress: w.account,
      ethereum: w.ethereum,
    });
    timing("encrypt", now() - t);
    patch((r) => ({ ...r, play: advance(r.play, "awaiting-signature") }));

    await ensureSepolia(w);
    const data = probeInterface.encodeFunctionData("play", [...enc.handles, enc.inputProof]);
    t = now();
    const hash = await sendTx(w, data, "play");
    timing("playSignature", now() - t);
    patch((r) => ({ ...r, play: advance(r.play, "sent", { txHash: hash }) }));
    await continuePlay(w);
  } catch (err) {
    failPlay(err);
  } finally {
    setBusy(null);
  }
}

/** From `sent` onwards: receipt -> round handles -> parallel decryptions. Idempotent; used by resume too. */
async function continuePlay(w: ConnectedWallet | null) {
  let r = current()!;
  if (r.play.phase === "sent") {
    const t = now();
    const receipt = await waitForReceipt(r.play.txHash!);
    if (receipt.status !== 1) throw new Error(`play reverted in block ${receipt.blockNumber}`);
    const ev = playedFromReceipt(receipt);
    if (!ev) throw new Error("No Played event in the receipt.");
    timing("playConfirm", now() - t);
    patch((x) => ({
      ...x,
      receiptAt: Date.now(),
      roundId: ev.id.toString(),
      inputAllowedToContract: ev.inputAllowedToContract,
      play: advance(x.play, "confirmed", { blockNumber: receipt.blockNumber }),
    }));
    void refreshBalance();
  }
  r = current()!;
  if (r.play.phase === "confirmed") {
    if (!r.handles) {
      const t = now();
      const { round, reads } = await readRoundWhen(BigInt(r.roundId!), r.play.blockNumber!, roundExists);
      timing("roundVisible", now() - t);
      patch((x) => ({ ...x, handles: { hit: round.hit, mine: round.mine, sealed: round.sealed }, roundReads: reads }));
    }
    patch((x) => ({ ...x, play: advance(x.play, "decrypting") }));
  }
  r = current()!;
  if (r.play.phase === "decrypting") {
    await runDecryptions(w);
    r = current()!;
    if (r.publicHit?.ok) patch((x) => ({ ...x, play: advance(x.play, "done") }));
    else patch((x) => ({ ...x, play: fail(x.play, `Public decryption failed: ${x.publicHit && !x.publicHit.ok ? x.publicHit.error : "unknown"}`, "decrypt") }));
  }
}

/** Public decrypt of `hit` and private decrypt of `mine`, in parallel; already-finished halves are skipped. */
async function runDecryptions(w: ConnectedWallet | null) {
  const r = current()!;
  const { hit, mine } = r.handles!;
  const receiptAt = r.receiptAt ?? Date.now();
  const tBoth = now();
  setBusy("decrypting", "Decrypting (public `hit` and private `mine` in parallel)...");

  const pub = r.publicHit?.ok
    ? Promise.resolve()
    : withDecryptRetry(() => decryptPublic([hit]), {
        onAttemptFailed: (a) => setBusy("decrypting", `public: attempt ${a.attempt} (${a.kind}) at ${(a.atMs / 1000).toFixed(1)} s`),
      }).then(
        (res) => {
          const clear = asBool(pickClear(res.value.clearValues, hit));
          timing("publicDecrypt", now() - tBoth);
          patch((x) => ({
            ...x,
            publicHit: {
              ok: true,
              clear: String(clear),
              attempts: res.attempts,
              msFromReceipt: Date.now() - receiptAt,
              proof: res.value.decryptionProof,
              abiEncoded: res.value.abiEncodedClearValues,
            },
          }));
        },
        (err) => patch((x) => ({ ...x, publicHit: { ok: false, kind: classifyError(err), error: describeError(err), attempts: (err as { attempts?: number }).attempts } })),
      );

  const priv =
    r.privateMine?.ok
      ? Promise.resolve()
      : !w || w.account.toLowerCase() !== r.player.toLowerCase()
        ? Promise.resolve(
            patch((x) => ({ ...x, privateMine: { ok: false, kind: "no-wallet", error: `Connect the player's wallet (${r.player}) to decrypt \`mine\`.` } })),
          )
        : withDecryptRetry(() => decryptPrivate(w.ethereum, [{ handle: mine, contractAddress: PROBE_ADDRESS }]), {
            onAttemptFailed: (a) => setBusy("decrypting", `private: attempt ${a.attempt} (${a.kind}) at ${(a.atMs / 1000).toFixed(1)} s`),
          }).then(
            (res) => {
              timing("privateDecrypt", now() - tBoth);
              patch((x) => ({ ...x, privateMine: { ok: true, clear: String(pickClear(res.value, mine)), attempts: res.attempts, msFromReceipt: Date.now() - receiptAt } }));
            },
            (err) => patch((x) => ({ ...x, privateMine: { ok: false, kind: classifyError(err), error: describeError(err), attempts: (err as { attempts?: number }).attempts } })),
          );

  await Promise.all([pub, priv]);
  timing("bothDecrypted", now() - tBoth);
}

/** Retries only the private half (e.g. after connecting the wallet or a rejected permit). */
export async function retryPrivate(w: ConnectedWallet) {
  if (pipelineStore.get().busy || !current()?.handles) return;
  patch((x) => ({ ...x, privateMine: undefined }));
  try {
    await runDecryptions(w);
  } finally {
    setBusy(null);
  }
}

/** settle(id, hitClear, proof): the KMS proof makes the public result usable on-chain. */
export async function settlePipeline(w: ConnectedWallet) {
  const r = current();
  if (!r || pipelineStore.get().busy || !r.publicHit?.ok || !r.publicHit.proof) return;
  setBusy("settle");
  patch((x) => ({ ...x, settle: startAction("awaiting-signature") }));
  try {
    await ensureSepolia(w);
    const hitClear = r.publicHit.clear === "true";
    const data = probeInterface.encodeFunctionData("settle", [BigInt(r.roundId!), hitClear, r.publicHit.proof]);
    const t = now();
    const hash = await sendTx(w, data, "settle");
    timing("settleSignature", now() - t);
    patch((x) => ({ ...x, settle: advance(x.settle!, "sent", { txHash: hash }) }));
    await continueSettle();
  } catch (err) {
    const kind = classifyError(err);
    patch((x) => ({ ...x, settle: fail(x.settle!, kind === "rejected" ? "Transaction rejected in the wallet." : describeError(err), kind) }));
  } finally {
    setBusy(null);
  }
}

async function continueSettle() {
  let r = current()!;
  if (r.settle?.phase === "sent") {
    const t = now();
    const receipt = await waitForReceipt(r.settle.txHash!);
    if (receipt.status !== 1) throw new Error(`settle reverted in block ${receipt.blockNumber}`);
    timing("settleConfirm", now() - t);
    patch((x) => ({ ...x, settle: advance(x.settle!, "confirmed", { blockNumber: receipt.blockNumber }) }));
    void refreshBalance();
  }
  r = current()!;
  if (r.settle?.phase === "confirmed") {
    const t = now();
    const { round, reads } = await readRoundWhen(BigInt(r.roundId!), r.settle.blockNumber!, (x) => x.settled);
    timing("settledVisible", now() - t);
    patch((x) => ({ ...x, settledOnChain: { settled: round.settled, hitClear: round.hitClear, reads }, settle: advance(x.settle!, "done") }));
  }
}

/** One attempt to user-decrypt `sealed_`. Nobody is on its ACL, so this must fail with "not entitled". */
export async function trySealed(w: ConnectedWallet) {
  const r = current();
  if (!r?.handles || pipelineStore.get().busy) return;
  setBusy("sealed");
  const t = now();
  try {
    const res = await decryptPrivate(w.ethereum, [{ handle: r.handles.sealed, contractAddress: PROBE_ADDRESS }]);
    patch((x) => ({ ...x, sealed: { outcome: "decrypted", message: `Unexpectedly decrypted: ${String(pickClear(res, r.handles!.sealed))}`, ms: Math.round(now() - t) } }));
  } catch (err) {
    const kind = classifyError(err);
    patch((x) => ({
      ...x,
      sealed: { outcome: kind === "not-entitled" ? "not-entitled" : "error", message: describeError(err), ms: Math.round(now() - t) },
    }));
  } finally {
    timing("sealedAttempt", now() - t);
    setBusy(null);
  }
}

/** Normalizes an ebool clear value (boolean, 0n/1n or a string) to a boolean. */
function asBool(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "bigint") return v !== 0n;
  if (typeof v === "number") return v !== 0;
  return v === "true" || v === "1";
}

const resumed = new Set<string>();

/**
 * Continues a persisted run after a page reload, from chain state. Runs once per record per page load
 * (and again when the player's wallet connects, to finish the private half).
 */
export async function resumePipeline(w: ConnectedWallet | null) {
  const r = current();
  if (!r || pipelineStore.get().busy) return;
  const key = `${r.id}:${w?.account ?? "-"}`;
  if (resumed.has(key)) return;
  resumed.add(key);

  setBusy("resume", "Resuming from chain state...");
  try {
    // play
    if (r.play.phase === "encrypting") {
      patch((x) => ({ ...x, play: fail(x.play, "The page was reloaded during encryption; nothing was sent. Start again.", "interrupted") }));
    } else if (r.play.phase === "awaiting-signature" && !r.play.txHash) {
      // The wallet may still have sent it: look for our Played event since the run started.
      const found = (await findPlayed(r.player, r.fromBlock)).at(-1);
      if (found) patch((x) => ({ ...x, play: advance(x.play, "sent", { txHash: found.txHash }) }));
      else patch((x) => ({ ...x, play: fail(x.play, `The page was reloaded before the transaction was sent (no Played event for ${r.player} since block ${r.fromBlock}).`, "interrupted") }));
    }
    if (!isTerminal(current()!.play.phase)) await continuePlay(w);
    else {
      // Finished without the private half because no (or another) wallet was connected: finish it now.
      const pm = current()!.privateMine;
      if (current()!.play.phase === "done" && w && pm && !pm.ok && pm.kind === "no-wallet") {
        patch((x) => ({ ...x, privateMine: undefined }));
        await runDecryptions(w);
      }
    }

    // settle
    const s = current()!.settle;
    if (s && !isTerminal(s.phase)) {
      if (!s.txHash) {
        const found = await findSettled(BigInt(current()!.roundId!), current()!.play.blockNumber ?? r.fromBlock);
        if (found) patch((x) => ({ ...x, settle: advance(x.settle!, "sent", { txHash: found.txHash }) }));
        else patch((x) => ({ ...x, settle: fail(x.settle!, "The page was reloaded before the settle transaction was sent. Settle again.", "interrupted") }));
      }
      if (!isTerminal(current()!.settle!.phase)) await continueSettle();
    }
  } catch (err) {
    const x = current()!;
    if (!isTerminal(x.play.phase)) failPlay(err);
    else if (x.settle && !isTerminal(x.settle.phase)) patch((y) => ({ ...y, settle: fail(y.settle!, describeError(err)) }));
  } finally {
    setBusy(null);
  }
}

/** Everything measured, as JSON (the "copy timings" button). */
export async function timingsJson(): Promise<string> {
  const r = current();
  const d = fheDiagnostics.get();
  let rpcUrl: string | undefined;
  try {
    rpcUrl = (await readRpc()).url;
  } catch {
    /* ignore */
  }
  return JSON.stringify(
    {
      kind: "imago-browser-pipeline",
      at: new Date().toISOString(),
      userAgent: navigator.userAgent,
      isolationFlag: ISOLATION_FLAG,
      crossOriginIsolated: d.crossOriginIsolated,
      threadMode: d.threadMode,
      tfheThreads: d.tfheThreads,
      hardwareConcurrency: d.hardwareConcurrency,
      sdkLoadMs: d.loadMs,
      keyFetchMs: d.keyFetchMs,
      rpcUrl,
      probe: PROBE_ADDRESS,
      player: r?.player,
      values: r?.values,
      roundId: r?.roundId,
      playTx: r?.play.txHash,
      settleTx: r?.settle?.txHash,
      inputAllowedToContract: r?.inputAllowedToContract,
      hit: r?.publicHit?.ok ? r.publicHit.clear : null,
      mine: r?.privateMine?.ok ? r.privateMine.clear : null,
      publicDecryptAttempts: r?.publicHit?.attempts,
      privateDecryptAttempts: r?.privateMine?.attempts,
      publicMsFromReceipt: r?.publicHit?.ok ? r.publicHit.msFromReceipt : null,
      privateMsFromReceipt: r?.privateMine?.ok ? r.privateMine.msFromReceipt : null,
      settledOnChain: r?.settledOnChain,
      sealed: r?.sealed,
      timingsMs: r?.timings,
      playPhaseMs: r?.play.durations,
      settlePhaseMs: r?.settle?.durations,
      errors: { play: r?.play.error, settle: r?.settle?.error, public: r?.publicHit && !r.publicHit.ok ? r.publicHit.error : undefined, private: r?.privateMine && !r.privateMine.ok ? r.privateMine.error : undefined },
    },
    null,
    2,
  );
}
