import { txUrl } from "../config";
import { PHASE_LABEL, visiblePhases, type ActionPhase, type ActionStatus } from "../tx/status";

type Props = {
  title: string;
  status: ActionStatus | undefined;
  /** First phase of this kind of action (settle starts at "awaiting-signature"). */
  first?: ActionPhase;
  withDecrypt?: boolean;
  detail?: string;
};

const fmt = (ms: number | undefined) => (ms === undefined ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Shared transaction status bar: encrypting → awaiting signature → sent → confirmed → decrypting → done / failed. */
export function StatusBar({ title, status, first = "encrypting", withDecrypt = true, detail }: Props) {
  const phases = visiblePhases(first, withDecrypt);
  const reached = status ? (status.phase === "failed" ? status.failedAt : status.phase) : undefined;
  const reachedIdx = reached ? phases.indexOf(reached) : -1;
  return (
    <section className="statusbar" aria-label={title}>
      <div className="statusbar-head">
        <strong>{title}</strong>
        {status?.txHash && (
          <a href={txUrl(status.txHash)} target="_blank" rel="noreferrer" className="mono">
            {status.txHash.slice(0, 10)}… on Etherscan
          </a>
        )}
      </div>
      <ol className="steps">
        {phases.map((p, i) => {
          const state =
            !status ? "todo"
            : status.phase === "failed" && i === reachedIdx ? "failed"
            : i < reachedIdx || status.phase === "done" ? "done"
            : i === reachedIdx ? "active"
            : "todo";
          return (
            <li key={p} className={`step ${state}`}>
              <span>{PHASE_LABEL[p]}</span>
              <small>{fmt(status?.durations[p])}</small>
            </li>
          );
        })}
      </ol>
      {status?.phase === "failed" && <p className="error-text">{status.error}</p>}
      {detail && status && status.phase !== "done" && status.phase !== "failed" && <p className="muted">{detail}</p>}
    </section>
  );
}
