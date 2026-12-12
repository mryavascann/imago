// Notes of past battles, laid out to compare: per battle the arena, focus, who struck first, expected vs. what you
// hit, what you took, "Attuned!" and the element effect; under it the same signs added up per focus and per arena.
import { Link } from "react-router";
import { firstWords, summarizeSigns, type BattleSigns } from "../../game/model/script";
import { FIRST_STRIKE_LINE } from "../../game/model/terms";
import { STAT_NAMES } from "../../game/types";
import { useManifest } from "../Sprite";
import { Waiting } from "./bits";
import { DrawnIcon, StatIcon } from "./drawn";
import { Term } from "./Term";
import { ArenaHint } from "./ArenaHint";
import { ARENA_BONUS, ARENA_COUNT, arenaElement } from "../../game/model/arenaElement";
import { ELEMENT_ICON } from "../../art/ui";
import { ELEMENT_NAMES } from "../../game/types";

const ARROW = { above: "↑", inside: "", below: "↓" } as const;

/** `toWatch`: a fought battle not watched yet; its row only says so (with the way to the replay), never its signs. */
export function SignsStrip({ signs, loading, toWatch }: { signs: BattleSigns[]; loading: boolean; toWatch?: { battleId: number; battleNo: number; marker: string } | null }) {
  const { manifest } = useManifest();
  const arenaName = (a: number) => manifest?.arenas[String(a)]?.displayName ?? String(a);
  const summary = summarizeSigns(signs);
  return (
    <div className="card signs">
      <h2>
        <DrawnIcon name="icon-nav-notes" /> Career notes
      </h2>
      {loading && signs.length === 0 && <Waiting text="Collecting the signs of your earlier battles…" />}
      {!loading && signs.length === 0 && !toWatch && <p className="muted">No battles in this browser yet. After each battle its signs are noted here, side by side.</p>}
      {(signs.length > 0 || !!toWatch) && (
        <div className="table-scroll">
          <table className="kv signs-table stack">
            <thead>
              <tr>
                <th>Battle</th>
                <th>
                  <Term k="arena">Arena</Term>
                </th>
                <th>
                  <Term k="focus">Focus</Term>
                </th>
                <th>First strike</th>
                <th>
                  <Term k="expected">Expected</Term> → you hit
                </th>
                <th>You took</th>
                <th>Signs</th>
              </tr>
            </thead>
            <tbody>
              {signs.map((s) => (
                <tr key={s.battleId}>
                  <td data-label="Battle">
                    <Link to={`/arena/${s.battleId}`}>{s.battleNo}</Link>
                    {s.won !== undefined && <span className={s.won ? "ok-text" : "error-text"}> {s.won ? "won" : "lost"}</span>}
                  </td>
                  <td data-label="Arena">
                    <span className="signs-arena">
                      {arenaName(s.arena)} <ArenaHint arena={s.arena} arenaName={arenaName(s.arena)} />
                    </span>
                  </td>
                  <td data-label="Focus">
                    {s.focus !== undefined ? (
                      <>
                        <StatIcon stat={s.focus} /> {STAT_NAMES[s.focus]}
                      </>
                    ) : (
                      <span className="muted">not on this device</span>
                    )}
                  </td>
                  <td data-label="First strike">
                    {firstWords(s.first)}
                    {s.surge && <span className="tag"> Surge</span>}
                  </td>
                  <td data-label="Expected → you hit">
                    <span className="muted">{s.expected ?? "?"}</span> →{" "}
                    {s.myHits.map((h, i) => (
                      <span key={i} className={`hit ${h.compare ?? ""}`}>
                        {h.label}
                        {h.crit ? "!" : ""}
                        {h.compare ? ARROW[h.compare] : ""}{" "}
                      </span>
                    ))}
                  </td>
                  <td data-label="You took">{s.taken.join(" ") || "–"}</td>
                  <td data-label="Signs">
                    {s.attuned && <span className="tag attuned">Attuned!</span>} {s.effectiveness && <span className="tag">{s.effectiveness}</span>}
                    {s.crits > 0 && <span className="tag">{s.crits} crit</span>}
                  </td>
                </tr>
              ))}
              {toWatch && (
                <tr className="to-watch-row">
                  <td data-label="Battle">{toWatch.battleNo}</td>
                  <td colSpan={6}>
                    <Link className="to-watch" to={`/arena/${toWatch.battleId}`}>
                      {toWatch.marker}
                    </Link>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {signs.length > 1 && (
        <div className="signs-summary">
          <div>
            <h4>By focus</h4>
            <ul>
              {summary.byFocus.map((f) => (
                <li key={f.focus}>
                  <strong>{STAT_NAMES[f.focus]}</strong>: {f.battles} battle{f.battles === 1 ? "" : "s"}, Attuned! ×{f.attuned}, {f.above}/{f.hits} hits above expected
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4>By arena</h4>
            <ul>
              {summary.byArena.map((a) => (
                <li key={a.arena}>
                  <strong>{arenaName(a.arena)}</strong> <ArenaHint arena={a.arena} arenaName={arenaName(a.arena)} />: {a.battles} battle{a.battles === 1 ? "" : "s"}, {a.above}/{a.hits} hits above expected
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <p className="muted small">↑ above expected · ↓ below · ! critical hit. One battle proves little: every hit carries a hidden die.</p>
      {(signs.length > 0 || !!toWatch) && manifest && (
        <p className="muted small arena-legend">
          Each arena favours one element:{" "}
          {Array.from({ length: ARENA_COUNT }, (_, a) => (
            <span key={a} className="arena-legend-item">
              {arenaName(a)} <DrawnIcon name={ELEMENT_ICON[arenaElement(a)]!} alt={ELEMENT_NAMES[arenaElement(a)]} />
              {a < ARENA_COUNT - 1 ? " · " : ""}
            </span>
          ))}
          . Every hit of a creature of that element gets +{ARENA_BONUS} there.
        </p>
      )}
      {(signs.length > 0 || !!toWatch) && <p className="muted small">{FIRST_STRIKE_LINE}</p>}
    </div>
  );
}
