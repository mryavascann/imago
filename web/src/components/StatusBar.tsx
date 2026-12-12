import type { CSSProperties } from "react";
import { uiPart, uiUrl, useUi } from "../art/ui";
import { txUrl } from "../config";
import { useElapsed } from "../game/hooks";
import { stepSockets, stripLayout } from "../game/model/steps";
import { isTerminal, PHASE_LABEL, runningTime, visiblePhases, type ActionPhase, type ActionStatus } from "../tx/status";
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

// a phase that passed at once (the receipt that also ends the action) shows no time
const fmt = (ms: number | undefined) => (ms === undefined || ms < 50 ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
/** Tallest the strip is drawn, in CSS px (its sockets are as tall as the strip). */
const STRIP_MAX_HEIGHT = 72;
/** The dots' size, a share of the strip's height. */
const DOT = 0.7;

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
  // the active step counts its seconds where its final time will stand, so a wait never looks frozen
  const running = runningTime(useElapsed(status && !isTerminal(status.phase) ? status.enteredAt : undefined));
  const timeOf = (x: { phase: ActionPhase; state: string }) => (x.state === "active" ? running : fmt(status?.durations[x.phase]));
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
        <StepsStrip url={stripUrl} width={strip.width} height={strip.height} centres={centres} sockets={sockets} timeOf={timeOf} />
      ) : (
        <ol className="steps">
          {sockets.map((x) => (
            <li key={x.phase} className={`step ${x.state}`}>
              <span>{x.phase === "awaiting-signature" ? words.phaseSign : PHASE_LABEL[x.phase]}</span>
              <small>{timeOf(x)}</small>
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
  timeOf,
}: {
  url: string;
  width: number;
  height: number;
  centres: [number, number][];
  sockets: ReturnType<typeof stepSockets>;
  timeOf: (x: { phase: ActionPhase; state: string }) => string;
}) {
  const ui = useUi();
  // fewer sockets than the drawing has: its first ones, then its end socket (stripLayout), never a bar cut in the air
  const { total, pieces, xs } = stripLayout(width, centres, sockets.length);
  const pct = (v: number) => `${(v / total) * 100}%`;
  return (
    // --ratio: a smaller panel (the phone's warm-up) caps the strip's height through its width (warmup.css)
    <ol className="steps-strip" style={{ aspectRatio: `${total} / ${height}`, maxWidth: `min(440px, ${Math.round((STRIP_MAX_HEIGHT * total) / height)}px)`, "--ratio": (total / height).toFixed(4) } as CSSProperties}>
      {pieces.map((p, k) => {
        const w = p.to - p.from;
        // one drawing pixel of overlap hides the seam between two pieces
        const more = k < pieces.length - 1 ? 1 : 0;
        return (
          <span
            key={k}
            className="steps-strip-piece"
            aria-hidden="true"
            style={{
              left: pct(p.at),
              width: pct(w + more),
              backgroundImage: `url("${url}")`,
              backgroundSize: `${(width / (w + more)) * 100}% 100%`,
              backgroundPosition: `${width === w + more ? 0 : (p.from / (width - w - more)) * 100}% 0`,
            }}
          />
        );
      })}
      {sockets.map((x, i) => {
        const dot = uiUrl(ui, `step-dot-${x.state === "failed" ? "active" : x.state}`);
        const cy = centres[i]![1];
        // the dot box is DOT of the strip's height, centred on the socket; its label starts right under the drawing
        const below = (height - cy + (height * DOT) / 2) / (height * DOT);
        const style = { left: pct(xs[i]!), top: `${(cy / height) * 100}%`, width: pct(height * DOT), height: "auto", "--below": below.toFixed(3) } as CSSProperties;
        return (
          <li key={x.phase} className={`strip-step ${x.state}`} style={style} aria-current={x.state === "active" ? "step" : undefined}>
            {dot && <img className="step-dot" src={dot} alt="" draggable={false} />}
            <span className="strip-label">
              {x.label}
              {timeOf(x) && <small> {timeOf(x)}</small>}
            </span>
            <span className="visually-hidden">{x.state === "failed" ? " (failed)" : x.state === "done" ? " (done)" : x.state === "active" ? " (now)" : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}
