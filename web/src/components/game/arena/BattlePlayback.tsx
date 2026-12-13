// Battle playback: the stage (BattleStage: own creature from behind at the bottom left, rival from the front at the top
// right, arena behind, drawn plates and effects), played beat by beat from game/model/playback.ts, with skip and
// replay, the battle log and the one-line reason of the result under the stage.
// Used by the real Arena (owner views), /watch replays, /dev/arena and /dev/tutorial alike.
//
// Only the drawn frames move the creatures. prefers-reduced-motion (or `reducedMotion`) turns the shakes, flashes and
// bounces off and holds the idle frame; the drawn attack and hit frames still play.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { actionFrames } from "../../../art/manifest";
import { STAGE_PARTS, uiUrl, useUi } from "../../../art/ui";
import { attunedNote, otherClue, type ClueWhen, type Outcome } from "../../../game/model/outcome";
import { LABEL } from "../../../game/model/battleReport";
import { logRow } from "../../../game/model/logRows";
import { timeline, type Beat, type Pace } from "../../../game/model/playback";
import type { MoveId } from "../../../game/model/moves";
import type { Step, Who } from "../../../game/model/script";
import { preloadFrames, useManifest } from "../../Sprite";
import { playSound, usePanelSound } from "../../../sound";
import { soundsForBeat } from "../../../sound/beats";
import { usePrefersReducedMotion } from "../motion";
import { Term } from "../Term";
import { DrawnIcon } from "../drawn";
import { BattleStage, type FighterInfo, type StageHearts } from "./BattleStage";

export type { FighterInfo, StageHearts };

export function BattlePlayback({
  arena,
  me,
  rival,
  steps,
  outcome,
  reducedMotion,
  pace,
  onDone,
  hearts,
  holdBeat,
  children,
  scene = false,
  extra,
  reportTop,
  reportFoot,
  battle,
  force,
  clue,
}: {
  arena: number;
  me: FighterInfo;
  rival: FighterInfo;
  steps: Step[];
  /** Shown once the playback reaches the end (or is skipped). */
  outcome: Outcome | null;
  /** Own hearts around this battle, drawn on the corner of the own plate (left off when not known). */
  hearts?: StageHearts;
  /** Dev pages: show this beat (index into the timeline) and stay on it, to look at one moment. */
  holdBeat?: number;
  /** Force reduced motion (dev pages); otherwise the system setting decides. */
  reducedMotion?: boolean;
  pace?: Pace;
  onDone?: () => void;
  /** The result's actions (the one "Continue"), shown once the playback ends. */
  children?: ReactNode;
  /** The battle fills the scene (Arena): result and report float over the stage. */
  scene?: boolean;
  /** More in the battle report drawer (the notes helper). */
  extra?: ReactNode;
  /** First in the battle report, above the log (the setup the player sealed for this battle). */
  reportTop?: ReactNode;
  /** Last in the battle report (the way to the career notes). */
  reportFoot?: ReactNode;
  /** The battle's number: it picks the attack moves (game/model/moves.ts), so every replay shows the same ones. */
  battle: string;
  /** Dev pages only: always this attack move. */
  force?: Partial<Record<Who, MoveId>>;
  /** The owner's first game only (game/model/outcome.ts clueFor): after "No 'Attuned!'", how to read the other clue. */
  clue?: ClueWhen;
}) {
  const [report, setReport] = useState(false);
  const { manifest } = useManifest();
  const ui = useUi();
  const systemReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const beats = useMemo(() => timeline(steps, pace, rival.name), [steps, pace, rival.name]);
  const [index, setIndex] = useState(0);
  const [run, setRun] = useState(0);
  const beat = beats[Math.min(index, beats.length - 1)]!;
  const done = beat.done;

  // preload every frame of both creatures (the own one from behind) and the stage parts, so nothing starts blank
  useEffect(() => {
    if (!manifest) return;
    for (const [f, view] of [
      [me, "back"],
      [rival, "front"],
    ] as const)
      for (const a of ["idle", "attack", "hit"] as const) preloadFrames(actionFrames(manifest, f.ref, "plain", a, view).urls);
  }, [manifest, me, rival]);
  useEffect(() => {
    if (!ui) return;
    // decoded ahead and kept: a 70 ms effect frame has no time to load on its first use
    preloadFrames(STAGE_PARTS.map((name) => uiUrl(ui, name)).filter((u): u is string => !!u));
  }, [ui]);

  // a new script starts from the beginning
  useEffect(() => setIndex(0), [beats]);
  useEffect(() => {
    if (holdBeat !== undefined) setIndex(Math.min(holdBeat, beats.length - 1));
  }, [holdBeat, beats]);
  useEffect(() => {
    if (beat.done || holdBeat !== undefined) return;
    const t = setTimeout(() => setIndex((i) => i + 1), beat.ms);
    return () => clearTimeout(t);
  }, [index, beats, run, holdBeat]);

  const notified = useRef(false);
  useEffect(() => {
    if (done && !notified.current) {
      notified.current = true;
      onDone?.();
    }
  }, [done, onDone]);

  // the battle's sounds: one cue list per shown beat (sound/beats.ts). A jump (Skip) sounds only the result; a held
  // beat (Watch, dev pages) sounds nothing; a replay starts over. The ref keeps React's dev double effects silent.
  const heard = useRef<{ key: string; index: number; run: number; beat: Beat | null; beats: Beat[] | null; seen: Set<number> }>({ key: "", index: -1, run: -1, beat: null, beats: null, seen: new Set() });
  const won = outcome ? outcome.won : null;
  const heartsLost = hearts ? Math.max(0, hearts.before - hearts.after) : 0;
  useEffect(() => {
    const h = heard.current;
    const key = `${run}:${index}`;
    if (h.key === key && h.beats === beats) return;
    // a new script: silent until it starts from its first beat
    if (h.beats !== beats && index !== 0) {
      Object.assign(h, { key: "", index: -1, run, beat: null, beats });
      return;
    }
    const fresh = h.run !== run || h.beats !== beats || index === 0 || h.beat === null;
    if (fresh) h.seen = new Set();
    const mode = holdBeat !== undefined ? "hold" : fresh || index === h.index + 1 ? "play" : "skip";
    const prev = fresh ? null : h.beat;
    const r = soundsForBeat(prev, beat, { mode, seen: h.seen, won, heartsLost });
    r.seen.forEach((id) => h.seen.add(id));
    for (const c of r.cues) playSound(c.event, { rate: c.rate, delayMs: c.delayMs });
    Object.assign(h, { key, index, run, beat, beats });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, run, beats]);
  usePanelSound(report);

  const noAttuned = attunedNote(steps, me.look);
  const otherSign = clue ? otherClue(steps, me.look, clue) : null;
  const skip = () => setIndex(beats.length - 1);
  const replay = () => {
    setIndex(0);
    setRun((r) => r + 1);
  };

  return (
    <div className={`card stage-card ${scene ? "scene-mode" : ""} ${reduced ? "rm" : ""} ${done ? "is-done" : "is-playing"}`}>
      <div className="stage-holder">
        <BattleStage arena={arena} me={me} rival={rival} beat={beat} won={outcome ? outcome.won : null} hearts={hearts} reduced={reduced} run={run} battle={battle} force={force} />
        {!done && (
          <button type="button" className="stage-skip" onClick={skip}>
            Skip ›
          </button>
        )}
      </div>
      {done && (
        <div className={`result-panel ${outcome ? (outcome.won ? "win" : "loss") : ""}`} role="status">
          {outcome && (
            <>
              <h2 className={`result ${outcome.won ? "win" : "loss"}`}>{outcome.headline}</h2>
              <p className="result-reason">{outcome.reason}</p>
              {noAttuned && <p className="result-attuned">{noAttuned}</p>}
              {otherSign && <p className="result-clue">{otherSign}</p>}
            </>
          )}
          <div className="row result-actions">
            {children}
            <button type="button" onClick={() => setReport(true)} aria-expanded={report}>
              <DrawnIcon name={["icon-history", "icon-nav-notes"]} /> {LABEL.report}
            </button>
            <button type="button" className="replay-link" onClick={replay}>
              Replay
            </button>
          </div>
        </div>
      )}
      {report && (
        <aside className="report-drawer panel" aria-label={LABEL.report}>
          <div className="report-head">
            <h2>{LABEL.report}</h2>
            <button type="button" className="icon-btn report-close" onClick={() => setReport(false)} aria-label="Close the battle report">
              <DrawnIcon name={["icon-close"]} />
              <span className="close-x dark" aria-hidden="true">
                ×
              </span>
            </button>
          </div>
          {reportTop}
          <BattleLog steps={steps} count={steps.length} rivalName={rival.name} />
          <p className="muted small">Every number is a range: the exact hits stay sealed.</p>
          {report && extra}
          {reportFoot}
        </aside>
      )}
    </div>
  );
}

/** One short log row: a small drawn icon (the planned `icon-log-*` once drawn, else an existing icon), a few words and chips. */
function LogLine({ s, rivalName }: { s: Step; rivalName: string }) {
  const ui = useUi();
  const r = logRow(s, rivalName);
  const iconUrl = r.icon ? (uiUrl(ui, r.icon.planned) ?? (r.icon.fallback ? uiUrl(ui, r.icon.fallback) : null)) : null;
  if (r.heading) return <span className="log-heading">{r.text}</span>;
  return (
    <>
      <span className="log-icon" aria-hidden="true">
        {iconUrl && <img src={iconUrl} alt="" draggable={false} />}
      </span>
      <span className="log-text">{r.text}</span>
      {r.chips.map((c, i) => {
        const chipIcon = c.icon ? uiUrl(ui, c.icon) : null;
        return (
          <span key={i} className={`tag log-chip ${c.tone ?? ""}`}>
            {chipIcon && <img className="icon" src={chipIcon} alt="" draggable={false} />}
            {c.term ? <Term k={c.term}>{c.text}</Term> : c.text}
          </span>
        );
      })}
    </>
  );
}

function BattleLog({ steps, count, rivalName }: { steps: Step[]; count: number; rivalName: string }) {
  const ref = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [count]);
  return (
    <ol className="battle-log" ref={ref} aria-live="polite" aria-label="Battle log">
      {steps.slice(0, count).map((s, i) => (
        <li key={i} className={`log-row log-${s.kind} ${"by" in s ? s.by : "who" in s ? s.who : ""}`}>
          <LogLine s={s} rivalName={rivalName} />
        </li>
      ))}
    </ol>
  );
}
