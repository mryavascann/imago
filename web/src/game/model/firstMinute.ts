// The first minute of a visit, the pure parts: the one live line read from the chain (the entry screen and the
// village show it under "Watch a verified career"), when the first game's story opens (at once, while a guest's
// test ETH is still on its way), and what the hatch waits for (the wallet and its gas, never the story).
import type { GuestPhase } from "../../wallet/guestFlow";

export type Totals = { creatures: number; battles: number; seeds: number; radiant: number };

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * The game contract's totals as one plain line: eggs hatched by players (seed creatures left out), battles fought and,
 * once there are some, Radiant evolutions. Null while loading, on an error, or before anything was hatched.
 */
export function liveLine(t: Totals | null | undefined): string | null {
  if (!t) return null;
  const eggs = Math.max(0, t.creatures - t.seeds);
  if (eggs === 0) return null;
  const parts = [count(eggs, "egg hatched", "eggs hatched"), count(t.battles, "battle fought", "battles fought")];
  if (t.radiant > 0) parts.push(count(t.radiant, "Radiant evolution", "Radiant evolutions"));
  return parts.join(" · ");
}

const busy = (p: GuestPhase) => p === "checking" || p === "funding";

/**
 * The Nest was asked to start the first game (`wanted`). open: show the story now and keep the wish (the wallet's
 * answer is still to come) · opened: show it, the wish is fulfilled · drop: no first game here (the wallet already
 * played it, or guest play is closed) · none: nothing yet (no wish, or a visitor still choosing a wallet).
 */
export function firstGameIntro(s: { wanted: boolean; connected: boolean; firstOpen: boolean | undefined; guestPhase: GuestPhase }): "open" | "opened" | "drop" | "none" {
  if (!s.wanted) return "none";
  if (s.connected && s.firstOpen === false) return "drop";
  if (s.connected && s.firstOpen === true) return "opened";
  if (!s.connected && s.guestPhase === "closed") return "drop";
  if (busy(s.guestPhase) || s.connected) return "open";
  return "none";
}

/** What the first game's hatch still waits for, in one line; null when it can be sent now. */
export function hatchWait(s: { connected: boolean; ready: boolean; guestPhase: GuestPhase; firstOpen: boolean | undefined }): string | null {
  if (busy(s.guestPhase)) return "Your test ETH is on its way. The egg hatches as soon as it arrives…";
  if (!s.connected || !s.ready) return "Waiting for your wallet…";
  if (s.firstOpen === undefined) return "Checking this wallet…";
  return null;
}

/**
 * After the egg has broken open (EggSequence reached its last stage): the pop and the sparkle take about a second
 * (shell.css: 420 ms pop, sparkle frames 270 ms + 700 ms), then the first battle's screen opens.
 */
export const HATCH_BEAT_MS = 1000;
