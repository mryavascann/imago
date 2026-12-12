// The setup the player sealed for one battle (game/model/battleReport.ts): the four numbers with their drawn stat icons
// and the focus. At the top of the battle report, and in one compact line on the after-battle panel.
import type { SealedSetupView } from "../../game/model/battleReport";
import { StatIcon } from "./drawn";

export function SealedSetup({ view, compact = false }: { view: SealedSetupView; compact?: boolean }) {
  if (view.kind === "missing") return compact ? null : <p className="muted small sealed-missing">{view.text}</p>;
  return (
    <p className={`sealed-setup ${compact ? "compact" : ""}`}>
      <span className="visually-hidden">
        You sealed {view.stats.map((s) => `${s.name} ${s.value}`).join(", ")}, focus {view.focus.name}.
      </span>
      <span className="sealed-title" aria-hidden="true">
        You sealed
      </span>
      {view.stats.map((s) => (
        <span key={s.stat} className="sealed-stat" title={s.name} aria-hidden="true">
          <StatIcon stat={s.stat} /> {s.value}
        </span>
      ))}
      <span className="sealed-focus" aria-hidden="true">
        focus <StatIcon stat={view.focus.stat} /> {view.focus.name}
      </span>
    </p>
  );
}
