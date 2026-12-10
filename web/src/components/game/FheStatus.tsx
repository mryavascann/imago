// The encryption warm-up as a calm, honest line: what is happening, real bytes when they are known, and a way to
// start again if it stopped. Shown on the village, the first-game intro and next to "Seal" (the only step that needs
// encryption).
import { useState } from "react";
import { fheParams, formatMb } from "../../fhe/params";
import { fheDiagnostics, retryFhe } from "../../fhe/sdk";
import { useElapsed } from "../../game/hooks";
import { useStore } from "../../lib/store";
import { Lock } from "./drawn";

export type FheView = { ready: boolean; failed: boolean; text: string; fraction: number | null };

/** What the encryption warm-up is doing, in words (pure; exported for the screens that need the flag only). */
export function fheView(status: string, p: ReturnType<typeof fheParams.get>): FheView {
  if (status === "ready") return { ready: true, failed: false, text: "Encryption ready", fraction: 1 };
  if (status === "failed") return { ready: false, failed: true, text: "Encryption is not ready yet", fraction: null };
  if (p.phase === "downloading" && p.total > 0) {
    return { ready: false, failed: false, text: `Getting the encryption keys · ${formatMb(p.loaded)} of ${formatMb(p.total)}`, fraction: Math.min(1, p.loaded / p.total) };
  }
  if (p.phase === "sdk") return { ready: false, failed: false, text: "Getting the encryption keys from Zama", fraction: null };
  if (p.phase === "checked") return { ready: false, failed: false, text: "Checking the encryption keys on chain", fraction: 1 };
  return { ready: false, failed: false, text: "Preparing encryption", fraction: null };
}

export function useFheView(): FheView {
  const d = useStore(fheDiagnostics);
  const p = useStore(fheParams);
  return fheView(d.status, p);
}

export function FheStatus({ className = "", hideWhenReady = false }: { className?: string; hideWhenReady?: boolean }) {
  const v = useFheView();
  const [since] = useState(() => Date.now());
  const waited = useElapsed(v.ready ? undefined : since);
  if (v.ready && hideWhenReady) return null;
  return (
    <div className={`fhe-status ${v.ready ? "ready" : v.failed ? "failed" : "busy"} ${className}`} role="status" aria-live="polite">
      <Lock open={false} title="Encryption" />
      <span className="fhe-text">
        {v.text}
        {!v.ready && !v.failed && v.fraction === null && waited >= 8 ? ` · ${waited} s` : ""}
        {v.failed && (
          <button type="button" className="link" onClick={retryFhe}>
            Try again
          </button>
        )}
      </span>
      {!v.ready && !v.failed && (
        <span className={`fhe-bar ${v.fraction === null ? "indeterminate" : ""}`} aria-hidden="true">
          <span style={{ width: `${Math.round((v.fraction ?? 0.3) * 100)}%` }} />
        </span>
      )}
    </div>
  );
}
