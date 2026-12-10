import { uiPart, uiUrl, useUi } from "../art/ui";
import { txUrl } from "../config";
import { stepSockets } from "../game/model/steps";
import { PHASE_LABEL, visiblePhases, type ActionPhase, type ActionStatus } from "../tx/status";
import { useIsGuest } from "../wallet/guest";
import { walletWords } from "../wallet/guestFlow";

type Props = {
  title: string;
  status: ActionStatus | undefined;
  /** First phase of this kind of action (settle starts at "awaiting-signature"). */
  first?: ActionPhase;
  withDecrypt?: boolean;
  detail?: string;
};

const fmt = (ms: number | undefined) => (ms === undefined ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/**
 * Shared transaction status: encrypting → awaiting signature → sent → confirmed → decrypting → done / failed, as dots
 * in the sockets of the drawn steps strip (step-dot-done / -active / -todo) with a short label under each. A shorter
 * action shows only the first sockets of the strip. Without the drawn strip it falls back to plain steps.
 */
export function StatusBar({ title, status, first = "encrypting", withDecrypt = true, detail }: Props) {
  const ui = useUi();
  const phases = visiblePhases(first, withDecrypt);
  // a guest's wallet signs at once in the browser: its signing step says so (a real wallet's reads "Sign")
  const words = walletWords(useIsGuest());
  const sockets = stepSockets(phases, status).map((x) => (x.phase === "awaiting-signature" ? { ...x, label: words.stepSign } : x));
  const strip = uiPart(ui, "steps-strip");
  const stripUrl = uiUrl(ui, "steps-strip");
  const centres = (strip?.sockets as [number, number][] | undefined) ?? null;
  const done = status?.phase === "done";
  return (
    <section className="statusbar" aria-label={title}>
      <div className="statusbar-head">
        <strong>
          {title}
          {done ? " · done" : status?.phase === "failed" ? " · failed" : ""}
        </strong>
        {status?.txHash && (
          <a href={txUrl(status.txHash)} target="_blank" rel="noreferrer" className="mono">
            {status.txHash.slice(0, 10)}… on Etherscan
          </a>
        )}
      </div>
      {strip && stripUrl && centres && sockets.length > 0 ? (
        <StepsStrip url={stripUrl} width={strip.width} height={strip.height} centres={centres} sockets={sockets} durations={status?.durations ?? {}} />
      ) : (
        <ol className="steps">
          {sockets.map((x) => (
            <li key={x.phase} className={`step ${x.state}`}>
              <span>{x.phase === "awaiting-signature" ? words.phaseSign : PHASE_LABEL[x.phase]}</span>
              <small>{fmt(status?.durations[x.phase])}</small>
            </li>
          ))}
        </ol>
      )}
      {status?.phase === "failed" && <p className="error-text">{status.error}</p>}
      {detail && status && status.phase !== "done" && status.phase !== "failed" && <p className="muted">{detail}</p>}
    </section>
  );
}

function StepsStrip({
  url,
  width,
  height,
  centres,
  sockets,
  durations,
}: {
  url: string;
  width: number;
  height: number;
  centres: [number, number][];
  sockets: ReturnType<typeof stepSockets>;
  durations: Partial<Record<ActionPhase, number>>;
}) {
  const ui = useUi();
  // show the strip up to (and a little past) the last socket used
  const last = centres[sockets.length - 1]![0];
  const cut = sockets.length >= centres.length ? width : Math.min(width, last + (centres[1]![0] - centres[0]![0]) / 2);
  const pct = (v: number) => `${(v / cut) * 100}%`;
  return (
    <ol className="steps-strip" style={{ aspectRatio: `${cut} / ${height}` }}>
      <img className="steps-strip-img" src={url} alt="" draggable={false} style={{ width: `${(width / cut) * 100}%` }} />
      {sockets.map((x, i) => {
        const dot = uiUrl(ui, `step-dot-${x.state === "failed" ? "active" : x.state}`);
        const [cx, cy] = centres[i]!;
        return (
          <li key={x.phase} className={`strip-step ${x.state}`} style={{ left: pct(cx), top: `${(cy / height) * 100}%`, width: pct(height * 0.7), height: "auto" }} aria-current={x.state === "active" ? "step" : undefined}>
            {dot && <img className="step-dot" src={dot} alt="" draggable={false} />}
            <span className="strip-label">
              {x.label}
              {durations[x.phase] !== undefined && <small> {fmt(durations[x.phase])}</small>}
            </span>
            <span className="visually-hidden">{x.state === "failed" ? " (failed)" : x.state === "done" ? " (done)" : x.state === "active" ? " (now)" : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}
