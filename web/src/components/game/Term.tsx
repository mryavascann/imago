// A game term with its short explanation where it appears: hover or keyboard focus shows it, a tap toggles it
// (touch screens). The text lives in game/model/terms.ts.
import { useId, useState, type ReactNode } from "react";
import { TERMS, type TermKey } from "../../game/model/terms";

export function Term({ k, children }: { k: TermKey; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const t = TERMS[k];
  return (
    <span className={`term ${open ? "open" : ""}`} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className="term-word"
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      >
        {children ?? t.title}
      </button>
      <span role="tooltip" id={id} className="term-tip">
        <strong>{/[.!?]$/.test(t.title) ? t.title : `${t.title}.`}</strong> {t.text}
      </span>
    </span>
  );
}
