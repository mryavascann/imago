// The transaction status on the drawn steps strip (five sockets): one socket per visible phase before "done"
// (encrypting → awaiting signature → sent → confirmed → decrypting); "done" fills them all. A shorter action (no
// encryption, no decryption) uses the first sockets only. Each socket gets a short label and a state for its dot
// (step-dot-done / -active / -todo); a failed step shows as active with the error under the strip.
import type { ActionPhase, ActionStatus } from "../../tx/status";

export type StepState = "done" | "active" | "todo" | "failed";
export const SOCKETS = 5;

const SHORT: Partial<Record<ActionPhase, string>> = {
  encrypting: "Encrypt",
  "awaiting-signature": "Sign",
  sent: "Sent",
  confirmed: "Confirmed",
  decrypting: "Decrypt",
};

export function stepSockets(phases: readonly ActionPhase[], status: ActionStatus | undefined): { phase: ActionPhase; label: string; state: StepState }[] {
  const shown: ActionPhase[] = phases.filter((p) => p !== "done" && p !== "failed").slice(0, SOCKETS);
  const reached = status ? (status.phase === "failed" ? status.failedAt : status.phase) : undefined;
  const reachedIdx = reached === "done" ? shown.length : reached ? shown.indexOf(reached) : -1;
  return shown.map((phase, i) => ({
    phase,
    label: SHORT[phase] ?? phase,
    state: !status
      ? "todo"
      : status.phase === "done"
        ? "done"
        : status.phase === "failed" && i === reachedIdx
          ? "failed"
          : i < reachedIdx
            ? "done"
            : i === reachedIdx
              ? "active"
              : "todo",
  }));
}
