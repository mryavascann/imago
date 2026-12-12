// Transaction status model shared by every screen:
//   encrypting -> awaiting-signature -> sent (tx hash, Etherscan link) -> confirmed -> decrypting -> done | failed
// Steps can be skipped (a plain transaction starts at awaiting-signature; one without decryption goes
// confirmed -> done). Time spent in each phase is recorded. Records are plain JSON so they persist in localStorage.

export const ACTION_PHASES = ["encrypting", "awaiting-signature", "sent", "confirmed", "decrypting", "done", "failed"] as const;
export type ActionPhase = (typeof ACTION_PHASES)[number];

export const PHASE_LABEL: Record<ActionPhase, string> = {
  encrypting: "Encrypting",
  "awaiting-signature": "Awaiting signature",
  sent: "Sent",
  confirmed: "Confirmed",
  decrypting: "Decrypting",
  done: "Done",
  failed: "Failed",
};

export type ActionStatus = {
  phase: ActionPhase;
  /** Phase reached before failing (for display). */
  failedAt?: ActionPhase;
  txHash?: string;
  blockNumber?: number;
  error?: string;
  errorKind?: string;
  /** Epoch ms. */
  startedAt: number;
  enteredAt: number;
  /** ms spent in each finished phase. */
  durations: Partial<Record<ActionPhase, number>>;
};

const order = (p: ActionPhase) => ACTION_PHASES.indexOf(p);

export const isTerminal = (p: ActionPhase) => p === "done" || p === "failed";

export function startAction(phase: ActionPhase = "encrypting", at = Date.now()): ActionStatus {
  return { phase, startedAt: at, enteredAt: at, durations: {} };
}

/** Moves forward to `next` (skipping is allowed, going back is not). Any non-terminal phase may fail. */
export function advance(s: ActionStatus, next: ActionPhase, patch: Partial<Omit<ActionStatus, "phase">> = {}, at = Date.now()): ActionStatus {
  if (isTerminal(s.phase)) throw new Error(`Action already ${s.phase}`);
  if (next !== "failed" && order(next) < order(s.phase)) throw new Error(`Cannot go back from ${s.phase} to ${next}`);
  if (next === s.phase) return { ...s, ...patch };
  const durations = { ...s.durations, [s.phase]: (s.durations[s.phase] ?? 0) + Math.max(0, at - s.enteredAt) };
  return {
    ...s,
    ...patch,
    phase: next,
    failedAt: next === "failed" ? s.phase : s.failedAt,
    enteredAt: at,
    durations,
  };
}

export function fail(s: ActionStatus, error: string, errorKind?: string, at = Date.now()): ActionStatus {
  if (isTerminal(s.phase)) return { ...s, error, errorKind };
  return advance(s, "failed", { error, errorKind }, at);
}

/** The running time of the step that is active now, shown where its final time will stand. Nothing in its first second. */
export function runningTime(seconds: number): string {
  if (seconds < 1) return "";
  return seconds < 100 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`;
}

/** Phases to show in a status bar for an action that starts at `first` and may skip decryption. */
export function visiblePhases(first: ActionPhase, withDecrypt: boolean): ActionPhase[] {
  return ACTION_PHASES.filter((p) => p !== "failed" && order(p) >= order(first) && (withDecrypt || p !== "decrypting"));
}

// ---- persistence ---------------------------------------------------------------------------------------------

const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? { $bigint: v.toString() } : v);
const reviver = (_k: string, v: unknown) =>
  v && typeof v === "object" && "$bigint" in (v as Record<string, unknown>) ? BigInt((v as { $bigint: string }).$bigint) : v;

export type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A versioned localStorage slot for one pending action record. */
export function pendingSlot<T>(name: string, version: number, storage: KV | undefined = globalThis.localStorage) {
  const key = `imago:pending:${name}`;
  return {
    key,
    load(): T | null {
      try {
        const raw = storage?.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw, reviver) as { v: number; data: T };
        return parsed.v === version ? parsed.data : null;
      } catch {
        return null;
      }
    },
    // storage full or blocked: the record lives on in memory (the chain stays the source of truth)
    save(data: T) {
      try {
        storage?.setItem(key, JSON.stringify({ v: version, data }, replacer));
      } catch {
        /* not persisted */
      }
    },
    clear() {
      try {
        storage?.removeItem(key);
      } catch {
        /* not persisted */
      }
    },
  };
}
