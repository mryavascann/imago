// Evolution gate status: always visible on Setup, never buried. Text from game/model/career.ts (gateFor).
import type { ReactNode } from "react";
import type { gateFor } from "../../game/model/career";
import { Lock } from "./drawn";

export function GateBanner({ gate, children }: { gate: ReturnType<typeof gateFor>; children?: ReactNode }) {
  return (
    <div className={`gate-banner tone-${gate.tone}`} role="status">
      <span className="gate-label">
        <Lock open={gate.tone === "open" || gate.tone === "last"} title={gate.tone === "open" || gate.tone === "last" ? "Gate open" : "Gate closed"} /> Evolution
      </span>
      <div className="gate-text">
        <strong>{gate.headline}.</strong>
        {gate.detail && <span className="muted"> {gate.detail}</span>}
        {children}
      </div>
    </div>
  );
}
