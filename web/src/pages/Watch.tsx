// Watch (/watch): finished careers, verified from chain data alone. No wallet and no decryption service: the page
// reads the game contract's events over the public RPC (CreaturePublished / BattlePublished carry the revealed
// values, checked against the KMS proof by the contract) and recomputes every battle with @imago/rules, then plays
// it through the same BattlePlayback as the Arena, from the engine's result.
// Deep link: /watch?creature=<id>&battle=<n>&hold=<beat> opens that career, plays battle n and can stop on one beat.
import { battle as runBattle, expectedRange, PATH_OF_AFFINITY, viewFor } from "@imago/rules";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { CreatureRef, Element } from "../art/manifest";
import { BattlePlayback } from "../components/game/arena/BattlePlayback";
import { EvolutionReveal } from "../components/game/arena/EvolutionReveal";
import { CopyNote, ErrorBox, Waiting, useArtName } from "../components/game/bits";
import { CardFrame } from "../components/game/CardFrame";
import { ClassStamp, DrawnIcon, DrawnPart, Lock, VerdictMark } from "../components/game/drawn";
import { PlayerName } from "../components/game/names";
import { useManifest } from "../components/Sprite";
import { addressUrl, txUrl } from "../config";
import { GAME } from "../game/deployment";
import { formatX2 } from "../game/model/career";
import { parseWatchLink, type WatchLink } from "../game/model/deepLink";
import { outcomeOf } from "../game/model/outcome";
import { buildScript } from "../game/model/script";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, STAT_NAMES } from "../game/types";
import { careerState, verificationText, watchOrder, type CareerState, type WatchCareer } from "../game/model/watch";
import type { useWatchData } from "./Hall";

const NO_RELAYER_NOTE = "Verified from chain data alone — no decryption service used.";

export function Watch({ data }: { data: ReturnType<typeof useWatchData> }) {
  const progress = data.progress;
  const [params, setParams] = useSearchParams();
  const link = parseWatchLink(params);
  const selectedId = link.creature;

  if (data.error && !data.data)
    return (
      <section className="page watch">
        <h1>Watch</h1>
        <ErrorBox error={data.error} onRetry={data.reload} />
      </section>
    );
  if (!data.data)
    return (
      <section className="page watch">
        <h1>Watch</h1>
        <Waiting
          text={
            progress
              ? `Reading the game's events from Sepolia (blocks ${progress.from.toLocaleString("en-US")}–${progress.to.toLocaleString("en-US")} of ${progress.head.toLocaleString("en-US")}, ${progress.logs} events so far)…`
              : "Reading the game's events from Sepolia…"
          }
        />
      </section>
    );

  const { careers, best, copyTo } = data.data;
  const published = careers.filter((c) => c.published);
  const selected = careers.find((c) => c.creature.id === selectedId) ?? best;
  const select = (id: number) => setParams({ creature: String(id) });

  return (
    <section className="page watch">
      <h1 className="page-title">
        <DrawnIcon name="icon-nav-watch" className="title-icon" /> Watch
      </h1>
      {copyTo === null ? (
        <>
          <p className="lead">
            Finished careers, replayed and checked in your browser. Every value below comes from the contract's events on Sepolia; every battle is
            recomputed with the game's rule module. No wallet needed.
          </p>
          <p className="notice ok" data-testid="no-relayer-note">
            <Lock open title="Opened" />{" "}
            <strong>{NO_RELAYER_NOTE}</strong> Contract{" "}
            <a href={addressUrl(GAME)} target="_blank" rel="noreferrer" className="mono">
              {GAME}
            </a>{" "}
            on Etherscan.
          </p>
        </>
      ) : (
        <>
          <p className="lead">Finished careers, replayed and checked in your browser. Every battle is recomputed with the game's rule module. No wallet needed.</p>
          <CopyNote toBlock={copyTo} />
        </>
      )}

      {published.length === 0 ? (
        <div className="card" data-testid="watch-empty">
          <h2>No published career yet</h2>
          <p className="muted">
            {careers.length > 0
              ? `${careers.length} career${careers.length === 1 ? " has" : "s have"} finished on this deployment, but none has published its proof on-chain yet. A player publishes it from the card of a finished creature (one transaction).`
              : "No career has finished on this deployment yet."}
          </p>
        </div>
      ) : (
        <>
          {selected && (
            <CareerStory
              key={`${selected.creature.id}-${link.battle}-${link.hold}`}
              career={selected}
              isShowcase={selected === best}
              link={selected.creature.id === link.creature ? link : null}
              fromCopy={copyTo !== null}
            />
          )}
          <h2>Finished careers</h2>
          <CareerList careers={careers} selected={selected?.creature.id ?? null} onSelect={select} />
        </>
      )}
      <p className="muted small">
        Events read up to block {data.data.head.toLocaleString("en-US")}.{" "}
        <button className="link" onClick={data.reload}>
          Read new blocks
        </button>
      </p>
    </section>
  );
}

const classText = (c: WatchCareer) => (c.creature.evoClass !== "none" ? CLASS_LABEL[c.creature.evoClass] : "unevolved");

/** Text style of a career's verification: green when verified, red only for a real mismatch, calm otherwise. */
const STATE_TEXT: Record<CareerState, string> = { verified: "ok-text", waiting: "muted", pending: "muted", mismatch: "error-text", unpublished: "muted" };

function CareerList({ careers, selected, onSelect }: { careers: WatchCareer[]; selected: number | null; onSelect: (id: number) => void }) {
  const rows = useMemo(() => watchOrder(careers), [careers]);
  return (
    <table className="kv watch-list stack rows">
      <thead>
        <tr>
          <th>Creature</th>
          <th>Mode</th>
          <th>Evolution</th>
          <th>Record</th>
          <th>Score</th>
          <th>Verified</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.creature.id} className={c.creature.id === selected ? "on" : ""}>
            <td data-label="Creature">#{c.creature.id}</td>
            <td data-label="Mode">{c.creature.mode === 0 ? "first game" : "free play"}</td>
            <td data-label="Evolution">{classText(c)}</td>
            <td data-label="Record">
              {c.wins}–{c.battles.length - c.wins}
            </td>
            <td data-label="Score">{formatX2(c.creature.retired?.scoreX2 ?? 0)}</td>
            <td data-label="Verified" className={STATE_TEXT[careerState(c)]}>
              <CareerVerified career={c} />
            </td>
            <td>
              {c.published && (
                <button onClick={() => onSelect(c.creature.id)}>
                  <DrawnIcon name="icon-nav-watch" /> Watch
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The list's Verified cell: "6/6" with the verified mark; otherwise the career's line ("Opens when its rivals retire"…). */
function CareerVerified({ career: c }: { career: WatchCareer }) {
  const state = careerState(c);
  if (state === "unpublished") return <>not published</>;
  if (state === "verified")
    return (
      <>
        <VerdictMark status="verified" /> {`${c.verified}/${c.total}`}
      </>
    );
  return (
    <>
      <VerdictMark status={state} /> {verificationText(c)}
    </>
  );
}

function evolvedRef(c: WatchCareer["creature"]): CreatureRef {
  return { kind: "creature", element: (c.element & 3) as Element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" };
}

function CareerStory({ career, isShowcase, link, fromCopy }: { career: WatchCareer; isShowcase: boolean; link: WatchLink | null; fromCopy: boolean }) {
  const c = career.creature;
  const evoCls = c.evoClass === "none" ? null : c.evoClass;
  const evolved = !!evoCls;
  const finalRef: CreatureRef = evolved ? evolvedRef(c) : { kind: "hatchling" };
  const finalName = useArtName(finalRef);
  const nature = career.check.nature;
  const linked = link?.battle && link.battle <= career.check.rows.length ? link.battle - 1 : null;
  const [open, setOpen] = useState<number | null>(linked);
  const state = careerState(career);
  return (
    <article className="panel watch-story" data-testid="watch-story">
      <p className="eyebrow">{isShowcase ? "Showcase career" : "Career"}</p>
      <div className="setup-head">
        <CardFrame
          cls={evoCls ?? "none"}
          creature={finalRef}
          look={evoCls ?? "plain"}
          name={
            <>
              {finalName} <small>#{c.id}</small>
            </>
          }
          className={`watch-card ${isShowcase ? "showcase" : ""}`}
          overlays={
            <>
              {evoCls && <ClassStamp cls={evoCls} className="card-stamp" />}
              {career.fullyVerified ? (
                <DrawnPart name="seal-verified" alt={`${career.verified}/${career.total} verified`} className="card-seal" />
              ) : state !== "mismatch" ? (
                <DrawnPart name="mark-pending" alt={verificationText(career)} className="card-seal waiting" />
              ) : (
                <DrawnPart name="badge-pending" alt="Not fully verified" className="card-seal pending" />
              )}
            </>
          }
        />
        <div>
          <h2>
            {finalName} #{c.id} · {classText(career)} · score {formatX2(c.retired?.scoreX2 ?? 0)}
          </h2>
          <p className={STATE_TEXT[state]} data-testid="watch-verified">
            <strong>{state === "verified" ? `${career.verified}/${career.total} verified` : verificationText(career)}</strong>
            {career.check.evolution && <> · evolution class {career.check.evolution.ok ? "matches the guesses" : "does NOT match the guesses"}</>}
          </p>
          {career.waiting > 0 && (
            <p className="muted small" data-testid="watch-waiting-note">
              A battle's dice open once both creatures have retired. Some of its rivals are still playing: those battles are checked then.
            </p>
          )}
          <p className="muted">
            {c.mode === 0 ? "First game" : "Free play"} · owner{" "}
            <PlayerName
              address={c.owner}
              fallback={
                <a href={addressUrl(c.owner)} target="_blank" rel="noreferrer" className="mono" title={c.owner}>
                  {c.owner.slice(0, 8)}…
                </a>
              }
            />
            {c.hatchTx && (
              <>
                {" "}
                ·{" "}
                <a href={txUrl(c.hatchTx)} target="_blank" rel="noreferrer">
                  hatch
                </a>
              </>
            )}
            {c.retired && (
              <>
                {" "}
                ·{" "}
                <a href={txUrl(c.retired.txHash)} target="_blank" rel="noreferrer">
                  retirement
                </a>
              </>
            )}{" "}
            · <Link to={`/card/${c.id}`}>card</Link>
          </p>
        </div>
      </div>

      <h3>1. Hatch</h3>
      <p>
        A hunchling hatched with a sealed nature. Opened at retirement:{" "}
        {nature ? (
          <>
            element <strong>{ELEMENT_NAMES[nature.element]}</strong>, affinity <strong>{STAT_NAMES[nature.affinity]}</strong>.
          </>
        ) : (
          "not published."
        )}
      </p>

      <h3>2. Battles</h3>
      <ol className="watch-battles">
        {career.check.rows.map((row, i) => (
          <WatchBattleRow
            key={row.battle.id}
            career={career}
            index={i}
            open={open === i}
            onToggle={() => setOpen(open === i ? null : i)}
            linked={i === linked}
            hold={i === linked ? (link?.hold ?? undefined) : undefined}
          />
        ))}
      </ol>

      <h3>3. Evolution</h3>
      {evoCls ? (
        <>
          <p>
            {c.evolvedAt > LIFESPAN ? "At the end of its life" : `In battle ${c.evolvedAt}`} it evolved with the public guesses {ELEMENT_NAMES[c.guessElement]} /{" "}
            {STAT_NAMES[c.guessAffinity]}.
          </p>
          <EvolutionReveal after={finalRef} cls={evoCls} element={c.element} creatureId={c.id} guesses={{ element: c.guessElement, affinity: c.guessAffinity }} note="Retired: its whole nature is public now." arena={career.battles.find((b) => b.battleNo === c.evolvedAt)?.arena} />
        </>
      ) : (
        <p className="muted">It never evolved{c.retired?.reason === "fled" ? ": it ran out of hearts first" : ""}.</p>
      )}

      <h3>4. Final card</h3>
      <p>
        {career.wins} won of {career.battles.length} · card value {formatX2(c.cardX2)} · score <strong>{formatX2(c.retired?.scoreX2 ?? 0)}</strong>.
      </p>
      {!fromCopy && <p className="muted small">{NO_RELAYER_NOTE}</p>}
    </article>
  );
}

function WatchBattleRow({
  career,
  index,
  open,
  onToggle,
  linked,
  hold,
}: {
  career: WatchCareer;
  index: number;
  open: boolean;
  onToggle: () => void;
  /** Opened from a deep link: scrolled into view once. */
  linked: boolean;
  hold: number | undefined;
}) {
  const row = career.check.rows[index]!;
  const b = career.battles[index]!;
  const { manifest } = useManifest();
  const s = row.sides;
  const res = row.verdict.result;
  const waiting = row.verdict.status === "waiting";
  const defenderKind = row.sides.defender?.seedWeakening ? "training rival" : "rival";
  const arenaName = manifest?.arenas[String(b.arena)]?.displayName ?? ELEMENT_NAMES[b.arena];
  const ref = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (linked) ref.current?.scrollIntoView({ block: "start" });
  }, [linked]);
  return (
    <li ref={ref} className={`panel slim watch-battle verdict-${row.verdict.status}`} id={`battle-${b.battleNo}`}>
      <p>
        <strong>
          Battle {b.battleNo} · {arenaName} arena · vs {defenderKind} #{b.defender}
        </strong>{" "}
        ·{" "}
        <a href={txUrl(b.txHash)} target="_blank" rel="noreferrer">
          battle tx
        </a>
        {b.settleTx && (
          <>
            {" "}
            ·{" "}
            <a href={txUrl(b.settleTx)} target="_blank" rel="noreferrer">
              result tx
            </a>
          </>
        )}
      </p>
      <p className="small">
        Setups (P-A-S-HP · focus): #{b.challenger} {s.challenger ? `${s.challenger.setup.join("-")} · ${STAT_NAMES[s.challenger.focus]}` : "not published"} — #{b.defender}{" "}
        {s.defender ? `${s.defender.setup.join("-")} · ${STAT_NAMES[s.defender.focus]}` : waiting ? "sealed while it plays" : "not published"}
        {s.defender?.seedWeakening && ` (training: every hit ${s.defender.seedWeakening.hit}, HP ${s.defender.seedWeakening.hp})`}
        <br />
        Dice (hits · crits · coins): {s.dice ? `${s.dice.hits.join(" ")} · ${s.dice.crits.join(" ")} · ${s.dice.coins.join(" ")}` : waiting ? "sealed until both have retired" : "not published"}
        {res && (
          <>
            <br />
            Exact hits in strike order: {res.strikeHits.slice(0, res.strikeCount).join(", ")} · recomputed winner: {res.challengerWins ? `#${b.challenger}` : `#${b.defender}`} · on-chain:{" "}
            {b.challengerWins ? `#${b.challenger}` : `#${b.defender}`}
          </>
        )}
      </p>
      <p className={`verdict-line small ${row.verdict.status === "verified" ? "ok-text" : row.verdict.status === "mismatch" ? "error-text" : "muted"}`}>
        <VerdictMark status={row.verdict.status} /> {row.verdict.reason}
      </p>
      {res && s.challenger && s.defender && (
        <button className={open ? "" : "primary"} onClick={onToggle}>
          {open ? "Hide the battle" : "Play this battle"}
        </button>
      )}
      {open && res && <WatchPlayback career={career} index={index} hold={hold} />}
    </li>
  );
}

function WatchPlayback({ career, index, hold }: { career: WatchCareer; index: number; hold?: number }) {
  const row = career.check.rows[index]!;
  const b = career.battles[index]!;
  const c = career.creature;
  const s = row.sides;
  const played = useMemo(() => {
    const result = runBattle({ challenger: s.challenger!, defender: s.defender!, arena: b.arena, dice: s.dice! });
    const view = viewFor(result.privateView, "challenger");
    const cls = s.challenger!.evolution ?? "none";
    const expected = expectedRange({ setup: s.challenger!.setup, evolution: cls, effectiveness: view.effectiveness });
    const steps = buildScript(view, { suppressAttuned: cls === "radiant", expected });
    const outcome = outcomeOf({
      steps,
      won: result.challengerWins,
      role: "challenger",
      valid: { me: result.valid.challenger, rival: result.valid.defender },
      hpLeft: { me: result.hpLeft.challenger, rival: result.hpLeft.defender },
    });
    return { steps, outcome, cls };
  }, [s, b.arena]);
  const meRef: CreatureRef = played.cls !== "none" ? evolvedRef(c) : { kind: "hatchling" };
  const meName = useArtName(meRef);
  const training = !!s.defender?.seedWeakening;
  const rivalName = useArtName({ kind: "hatchling" });
  return (
    <div className="watch-playback">
      <p className="muted small">Told from the challenger's side: “you” is #{c.id}. The engine's result plays exactly as its owner saw it.</p>
      <BattlePlayback
        arena={b.arena}
        me={{ ref: meRef, look: played.cls === "none" ? "plain" : played.cls, name: `${meName} #${c.id}` }}
        rival={{ ref: { kind: "hatchling" }, look: "plain", name: `${rivalName} #${b.defender}`, tag: training ? "Training rival" : undefined }}
        steps={played.steps}
        battle={String(b.id)}
        outcome={played.outcome}
        holdBeat={hold}
      />
    </div>
  );
}

