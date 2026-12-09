import { useEffect, useState } from "react";
import { PROBE_ADDRESS, addressUrl, txUrl } from "../../config";
import { StatusBar } from "../../components/StatusBar";
import { fheDiagnostics } from "../../fhe/sdk";
import { useStore } from "../../lib/store";
import { connectedWallet, isSepolia, switchToSepolia, walletStore } from "../../wallet/wallet";
import {
  clearPipeline,
  pipelineStore,
  resumePipeline,
  retryPrivate,
  settlePipeline,
  startPipeline,
  timingsJson,
  trySealed,
} from "./pipelineRunner";

const fmt = (ms: number | undefined) => (ms === undefined ? "–" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);

const TIMING_LABELS: [string, string][] = [
  ["encrypt", "Encrypt 4 values"],
  ["playSignature", "Wallet signature (play)"],
  ["playConfirm", "Play: sent → receipt"],
  ["roundVisible", "Round visible on RPC"],
  ["publicDecrypt", "Public decrypt of hit"],
  ["privateDecrypt", "Private decrypt of mine"],
  ["bothDecrypted", "Both decryptions"],
  ["settleSignature", "Wallet signature (settle)"],
  ["settleConfirm", "Settle: sent → receipt"],
  ["settledVisible", "Settled state visible"],
  ["sealedAttempt", "Sealed decrypt attempt"],
];

export function Pipeline() {
  const view = useStore(pipelineStore);
  const ws = useStore(walletStore);
  const diag = useStore(fheDiagnostics);
  const wallet = connectedWallet(ws);
  const [values, setValues] = useState([1, 2, 3, 0]);
  const [copied, setCopied] = useState(false);
  const r = view.record;

  // Resume a persisted run after a reload (and again once the player's wallet is connected).
  useEffect(() => {
    void resumePipeline(wallet);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r?.id, wallet?.account]);

  const canStart = !!wallet && isSepolia(ws) && !view.busy && (!r || r.play.phase === "failed" || r.settle?.phase === "done" || r.play.phase === "done");
  const isPlayer = !!wallet && !!r && wallet.account.toLowerCase() === r.player.toLowerCase();

  return (
    <section className="page">
      <h1>Pipeline check</h1>
      <p className="muted">
        A real end-to-end run against the <a href={addressUrl(PROBE_ADDRESS)} target="_blank" rel="noreferrer">Probe contract</a> on Sepolia:
        encrypt four numbers, play (one transaction), decrypt the public result and your private value in parallel, settle on-chain with the
        decryption proof, then try to decrypt a value nobody is allowed to read.
      </p>
      <p className="muted">
        crossOriginIsolated: <strong>{String(diag.crossOriginIsolated)}</strong> · encryption: <strong>{diag.threadMode}</strong> · SDK: {diag.status}
      </p>

      {!wallet && <p className="notice">Connect a wallet to run the check.</p>}
      {wallet && !isSepolia(ws) && (
        <p className="notice">
          The wallet is not on Sepolia. <button onClick={() => void switchToSepolia()}>Switch to Sepolia</button>
        </p>
      )}

      <fieldset className="row" disabled={!canStart}>
        <legend>Four numbers (0–3)</legend>
        {values.map((v, i) => (
          <select key={i} value={v} aria-label={`value ${i + 1}`} onChange={(e) => setValues((xs) => xs.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
            {[0, 1, 2, 3].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        ))}
        <button onClick={() => wallet && void startPipeline(wallet, values)}>{r ? "Start a new run" : "Encrypt and play"}</button>
      </fieldset>

      {r && (
        <>
          <StatusBar title="Play" status={r.play} detail={view.busy === "decrypting" || view.busy === "resume" ? view.note : undefined} />
          {r.roundId !== undefined && (
            <p>
              Round <strong>#{r.roundId}</strong> · values {r.values.join(", ")} · player <span className="mono">{r.player}</span>
              {r.inputAllowedToContract !== undefined && <> · input allowed to contract before allowTransient: {String(r.inputAllowedToContract)}</>}
            </p>
          )}

          <div className="grid2">
            <div className="card">
              <h3>hit (public)</h3>
              {!r.publicHit && <p className="muted">{r.play.phase === "decrypting" ? "Decrypting…" : "–"}</p>}
              {r.publicHit?.ok && (
                <p>
                  <strong data-testid="hit">{r.publicHit.clear}</strong> · {r.publicHit.attempts} attempt(s) · {fmt(r.publicHit.msFromReceipt)} after receipt
                </p>
              )}
              {r.publicHit && !r.publicHit.ok && <p className="error-text">{r.publicHit.error}</p>}
            </div>
            <div className="card">
              <h3>mine (only the player)</h3>
              {!r.privateMine && <p className="muted">{r.play.phase === "decrypting" ? "Decrypting… (first time: one permit signature in the wallet)" : "–"}</p>}
              {r.privateMine?.ok && (
                <p>
                  <strong data-testid="mine">{r.privateMine.clear}</strong> · {r.privateMine.attempts} attempt(s) · {fmt(r.privateMine.msFromReceipt)} after receipt
                </p>
              )}
              {r.privateMine && !r.privateMine.ok && (
                <>
                  <p className="error-text">{r.privateMine.error}</p>
                  {isPlayer && !view.busy && <button onClick={() => wallet && void retryPrivate(wallet)}>Retry private decrypt</button>}
                </>
              )}
            </div>
          </div>

          {r.publicHit?.ok && (
            <>
              <button disabled={!wallet || !isSepolia(ws) || !!view.busy || (r.settle && r.settle.phase !== "failed")} onClick={() => wallet && void settlePipeline(wallet)}>
                Settle on-chain
              </button>
              {r.settle && <StatusBar title="Settle" status={r.settle} first="awaiting-signature" withDecrypt={false} />}
              {r.settledOnChain && (
                <p data-testid="settled">
                  On-chain: settled = <strong>{String(r.settledOnChain.settled)}</strong>, hit = <strong>{String(r.settledOnChain.hitClear)}</strong> (read after{" "}
                  {r.settledOnChain.reads} read(s))
                </p>
              )}
            </>
          )}

          {r.handles && r.settle?.phase === "done" && (
            <div className="card">
              <h3>sealed (nobody)</h3>
              <button disabled={!isPlayer || !!view.busy} onClick={() => wallet && void trySealed(wallet)}>
                Try to decrypt the sealed value
              </button>
              {r.sealed && (
                <p className={r.sealed.outcome === "not-entitled" ? "ok-text" : "error-text"} data-testid="sealed">
                  {r.sealed.outcome === "not-entitled"
                    ? "Not entitled: nobody, not even the player, can decrypt this value. That is the point."
                    : r.sealed.outcome === "decrypted"
                      ? r.sealed.message
                      : `Failed with an unexpected error: ${r.sealed.message}`}
                  <br />
                  <small className="muted">{r.sealed.message} · {fmt(r.sealed.ms)}</small>
                </p>
              )}
            </div>
          )}

          <h2>Timings</h2>
          <table className="kv">
            <tbody>
              {TIMING_LABELS.map(([k, label]) => (
                <tr key={k}>
                  <th>{label}</th>
                  <td>{fmt(r.timings[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(await timingsJson());
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copied" : "Copy timings as JSON"}
            </button>
            <button className="link" disabled={!!view.busy} onClick={clearPipeline}>
              Clear this run
            </button>
          </div>
          {r.play.txHash && (
            <p className="muted">
              play: <a href={txUrl(r.play.txHash)} target="_blank" rel="noreferrer" className="mono">{r.play.txHash}</a>
              {r.settle?.txHash && (
                <>
                  <br />
                  settle: <a href={txUrl(r.settle.txHash)} target="_blank" rel="noreferrer" className="mono">{r.settle.txHash}</a>
                </>
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
