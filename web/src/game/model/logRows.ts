// The battle log as short rows: one small drawn icon, a few words, and chips for the signs (Surge, crit, the element
// effect, "expected"). No sentences: the hints behind the chips explain the terms. Each row names the planned drawn
// log icon (`icon-log-*`) and the existing part to use until it is drawn.
import type { BarLevel } from "@imago/rules";
import type { Step } from "./script";
import type { TermKey } from "./terms";

export type LogChip = { text: string; term?: TermKey; tone?: "above" | "inside" | "below" | "sign"; /** Planned drawn icon of the chip (shown when present). */ icon?: string };
export type LogRow = {
  kind: Step["kind"];
  /** Planned drawn icon, then the existing part shown until it exists (null: no icon). */
  icon: { planned: string; fallback: string | null } | null;
  text: string;
  chips: LogChip[];
  /** A round heading instead of an event. */
  heading?: boolean;
  side?: "me" | "rival";
};

const BAR_SHORT: Record<BarLevel, string> = { aboveHalf: "above half", halfToQuarter: "half to a quarter", belowQuarter: "below a quarter", fainted: "fainted" };
const ARROW = { above: "↑", inside: "=", below: "↓" } as const;

export function logRow(s: Step, rivalName: string): LogRow {
  switch (s.kind) {
    case "first":
      return {
        kind: s.kind,
        side: s.who,
        icon: { planned: "icon-log-first", fallback: "icon-stat-speed" },
        text: s.who === "me" ? "You strike first" : "Rival strikes first",
        chips: s.surge ? [{ text: "Surge!", term: "surge", tone: "sign" }] : [],
      };
    case "attuned":
      return { kind: s.kind, side: "me", icon: { planned: "icon-log-attuned", fallback: "icon-lock-open" }, text: "Attuned!", chips: [{ text: "focus matched", term: "attuned", tone: "sign" }] };
    case "round":
      return { kind: s.kind, icon: null, text: `Round ${s.round}/3`, chips: [], heading: true };
    case "strike": {
      const chips: LogChip[] = [];
      if (s.surge) chips.push({ text: "Surge!", term: "surge", tone: "sign", icon: "icon-log-surge" });
      if (s.crit) chips.push({ text: "Crit!", term: "crit", tone: "sign" });
      if (s.effectiveness) chips.push({ text: s.effectiveness, term: "effectiveness", tone: "sign", icon: "icon-log-effective" });
      if (s.by === "me" && s.expected) chips.push({ text: `${ARROW[s.expected.compare]} exp. ${s.expected.label}`, term: "expected", tone: s.expected.compare });
      return s.by === "me"
        ? { kind: s.kind, side: "me", icon: { planned: s.crit ? "icon-log-crit" : "icon-log-hit", fallback: "icon-stat-power" }, text: `You hit ${s.label}`, chips }
        : { kind: s.kind, side: "rival", icon: { planned: s.crit ? "icon-log-crit" : "icon-log-taken", fallback: "icon-stat-armor" }, text: `You took ${s.label}`, chips };
    }
    case "noStrike":
      return { kind: s.kind, side: s.by, icon: { planned: "icon-log-faint", fallback: null }, text: s.by === "me" ? "You can't strike" : `${rivalName} can't strike`, chips: [] };
    case "bar":
      return { kind: s.kind, side: "me", icon: { planned: "icon-stat-health", fallback: null }, text: `HP ${BAR_SHORT[s.level]}`, chips: [] };
    case "faint":
      return { kind: s.kind, side: s.who, icon: { planned: "icon-log-faint", fallback: null }, text: s.who === "me" ? "You fainted" : `${rivalName} fainted!`, chips: [] };
  }
}
