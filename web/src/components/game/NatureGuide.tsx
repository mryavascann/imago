// "How to read your nature": a compact helper, closed by default, available from Setup and Arena.
import { AFFINITY_SIGNS, ELEMENT_SIGNS, READING_CAVEATS } from "../../game/model/terms";
import { Term } from "./Term";

export function NatureGuide({ open = false }: { open?: boolean }) {
  return (
    <details className="nature-guide" open={open}>
      <summary>How to read your nature</summary>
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
          <h4>Element</h4>
          <ul>
            {ELEMENT_SIGNS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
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
