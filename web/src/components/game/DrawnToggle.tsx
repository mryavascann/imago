// A two-state choice as drawn parts. With the drawn toggle (`toggle-on` / `toggle-off`) it is one switch; until that
// exists it is a pair of drawn buttons, the chosen one shown pressed (`button-pressed` through the skin). A real
// switch for assistive technology either way (role="switch" / aria-pressed).
import { uiUrl, useUi } from "../../art/ui";

export function DrawnToggle({ on, onChange, offLabel, onLabel, disabled }: { on: boolean; onChange: (on: boolean) => void; offLabel: string; onLabel: string; disabled?: boolean }) {
  const ui = useUi();
  const onUrl = uiUrl(ui, "toggle-on");
  const offUrl = uiUrl(ui, "toggle-off");
  if (onUrl && offUrl)
    return (
      <button type="button" role="switch" aria-checked={on} className="icon-btn drawn-switch" disabled={disabled} onClick={() => onChange(!on)}>
        <img src={on ? onUrl : offUrl} alt="" draggable={false} />
        <span>{on ? onLabel : offLabel}</span>
      </button>
    );
  return (
    <span className="toggle-pair" role="group">
      <button type="button" className={`toggle-btn ${!on ? "chosen" : ""}`} aria-pressed={!on} disabled={disabled} onClick={() => onChange(false)}>
        {offLabel}
      </button>
      <button type="button" className={`toggle-btn ${on ? "chosen" : ""}`} aria-pressed={on} disabled={disabled} onClick={() => onChange(true)}>
        {onLabel}
      </button>
    </span>
  );
}
