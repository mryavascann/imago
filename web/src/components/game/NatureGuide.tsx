// "How to read your nature": a compact helper, closed by default, available from Setup and Arena.
import { AFFINITY_SIGNS, ATTUNED_REMINDER, ELEMENT_SIGNS, ELEMENT_WHEEL, FOCUS_FEEDBACK, READING_CAVEATS, WHEEL_HINT } from "../../game/model/terms";
import { ELEMENT_NAMES } from "../../game/types";
import { DrawnIcon, ElementIcon } from "./drawn";
import { Term } from "./Term";

/** One sentence for the focus just picked (how its trace is read) and the constant "Attuned!" reminder (`brief`: the sentence only). */
export function FocusFeedback({ focus, brief = false }: { focus: number; brief?: boolean }) {
  const line = FOCUS_FEEDBACK[focus];
  if (!line) return null;
  return (
    <p className="focus-feedback" aria-live="polite" data-testid="focus-feedback">
      {line}{!brief && <> <span className="muted">{ATTUNED_REMINDER}</span></>}
    </p>
  );
}

/** The element wheel (each element is very effective against the next) and how to use an evolved rival's element. */
export function ElementWheel() {
  return (
    <div className="element-wheel">
      <p className="element-wheel-line" aria-label={`Element wheel: ${ELEMENT_WHEEL}`}>
        {ELEMENT_WHEEL.split(" > ").map((e, i, all) => (
          <span key={i}>
            <strong className="wheel-el">
              <ElementIcon element={ELEMENT_NAMES.indexOf(e as (typeof ELEMENT_NAMES)[number])} /> {e}
            </strong>
            {i < all.length - 1 && <span className="muted"> beats </span>}
          </span>
        ))}
      </p>
      <p className="small">{WHEEL_HINT}</p>
    </div>
  );
}

export function NatureGuide({ open = false }: { open?: boolean }) {
  return (
    <details className="nature-guide" open={open}>
      <summary>
        <DrawnIcon name="icon-nav-help" /> How to read your nature
      </summary>
      <div className="nature-guide-body">
        <div>
          <h4>Affinity: what each focus can show</h4>
          <ul>
            {AFFINITY_SIGNS.map((a) => (
              <li key={a.stat}>
                <strong>{a.stat}</strong>: {a.sign}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4>Element: two separate signs</h4>
          <ol className="element-rules">
            {ELEMENT_SIGNS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <ElementWheel />
        </div>
        <div>
          <h4>Before you trust a sign</h4>
          <ul>
            {READING_CAVEATS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <p className="muted small">
            Terms: <Term k="focus" />, <Term k="attuned" />, <Term k="expected" />, <Term k="effectiveness" />, <Term k="arena" />, <Term k="surge" />,{" "}
            <Term k="crit" />.
          </p>
        </div>
      </div>
    </details>
  );
}
