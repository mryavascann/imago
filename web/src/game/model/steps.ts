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

/** A piece of the strip drawing: its columns `from`..`to` (drawing pixels), shown starting at `at` in the row. */
export type StripPiece = { from: number; to: number; at: number };

/**
 * Where the drawn strip's pieces and the dots go for `count` sockets (drawing pixels). All sockets: the drawing as it
 * is. Fewer: the first `count - 1` sockets with half of the bar after them, then the drawing's LAST socket with the
 * half bar before it, so a short row still ends on the drawn end socket instead of a bar cut in the air.
 */
export function stripLayout(width: number, centres: readonly (readonly [number, number])[], count: number): { total: number; pieces: StripPiece[]; xs: number[] } {
  const n = centres.length;
  const xs = centres.map((c) => c[0]);
  if (count >= n) return { total: width, pieces: [{ from: 0, to: width, at: 0 }], xs };
  const mid = (i: number) => (xs[i]! + xs[i + 1]!) / 2;
  if (count <= 1 || n < 2) return { total: n < 2 ? width : mid(0), pieces: [{ from: 0, to: n < 2 ? width : mid(0), at: 0 }], xs: xs.slice(0, 1) };
  const cutLeft = mid(count - 2);
  const cutRight = mid(n - 2);
  return {
    total: cutLeft + (width - cutRight),
    pieces: [
      { from: 0, to: cutLeft, at: 0 },
      { from: cutRight, to: width, at: cutLeft },
    ],
    xs: [...xs.slice(0, count - 1), cutLeft + (xs[n - 1]! - cutRight)],
  };
}
