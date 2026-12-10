// A choice of one among a few, as drawn icon buttons (focus, element and affinity guesses). A radio group: arrow keys
// move the choice, every button is at least 40 px.
import type { KeyboardEvent, ReactNode } from "react";
import { playSound } from "../../sound";

export function IconPicker({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: { name: string; icon: ReactNode; note?: string }[];
  value: number;
  disabled?: boolean;
  onChange: (i: number) => void;
}) {
  const pick = (i: number) => {
    if (i !== value) playSound("ui-toggle");
    onChange(i);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d || disabled) return;
    e.preventDefault();
    const next = (value + d + options.length) % options.length;
    pick(next);
    (e.currentTarget.querySelectorAll("button")[next] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <div className="icon-picker" role="radiogroup" aria-label={label} onKeyDown={key}>
      <span className="icon-picker-label">{label}</span>
      <span className="icon-picker-options">
        {options.map((o, i) => (
          <button
            key={o.name}
            type="button"
            role="radio"
            aria-checked={value === i}
            tabIndex={value === i ? 0 : -1}
            className={`icon-btn pick ${value === i ? "on" : ""}`}
            disabled={disabled}
            onClick={() => pick(i)}
          >
            {o.icon}
            <span className="pick-name">{o.name}</span>
            {o.note && <small className="pick-note">{o.note}</small>}
          </button>
        ))}
      </span>
    </div>
  );
}
