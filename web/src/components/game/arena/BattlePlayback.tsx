// Battle playback: the stage (BattleStage: own creature from behind at the bottom left, rival from the front at the top
// right, arena behind, drawn plates and effects), played beat by beat from game/model/playback.ts, with skip and
// replay, the battle log and the one-line reason of the result under the stage.
// Used by the real Arena (owner views), /watch replays, /dev/arena and /dev/tutorial alike.
//
// Only the drawn frames move the creatures. prefers-reduced-motion (or `reducedMotion`) turns the shakes, flashes and
// bounces off and holds the idle frame; the drawn attack and hit frames still play.
import type { BarLevel } from "@imago/rules";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { actionFrames } from "../../../art/manifest";
import { STAGE_PARTS, uiUrl, useUi } from "../../../art/ui";
import { attunedNote, type Outcome } from "../../../game/model/outcome";
import { timeline, type Pace } from "../../../game/model/playback";
import type { Step } from "../../../game/model/script";
import { useManifest } from "../../Sprite";
import { usePrefersReducedMotion } from "../motion";
import { Term } from "../Term";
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
  /** Extra content under the result line (next steps). */
  children?: ReactNode;
}) {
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
      for (const a of ["idle", "attack", "hit"] as const) for (const src of actionFrames(manifest, f.ref, "plain", a, view).urls) new Image().src = src;
  }, [manifest, me, rival]);
  useEffect(() => {
    if (!ui) return;
    for (const name of STAGE_PARTS) {
      const src = uiUrl(ui, name);
      if (src) new Image().src = src;
    }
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

  const noAttuned = attunedNote(steps, me.look);
  const skip = () => setIndex(beats.length - 1);
  const replay = () => {
    setIndex(0);
    setRun((r) => r + 1);
  };

  return (
    <div className={`card stage-card ${reduced ? "rm" : ""}`}>
      <BattleStage arena={arena} me={me} rival={rival} beat={beat} won={outcome ? outcome.won : null} hearts={hearts} reduced={reduced} run={run} />
      <div className="row playback-controls">
        {!done ? (
          <button onClick={skip}>Skip to the result</button>
        ) : (
          <button onClick={replay}>Replay the battle</button>
        )}
        <span className="muted small">
          {done ? "Every number above is a range: the exact hits stay sealed." : `Round ${beat.round || 1} of 3`}
        </span>
      </div>
      <BattleLog steps={steps} count={beat.log} rivalName={rival.name} />
      {done && outcome && (
        <div className={`result-block ${outcome.won ? "win" : "loss"}`} role="status">
          <h2 className={`result ${outcome.won ? "win" : "loss"}`}>{outcome.headline}</h2>
          <p className="result-reason">{outcome.reason}</p>
          {noAttuned && <p className="result-attuned">{noAttuned}</p>}
          {children}
        </div>
      )}
    </div>
  );
}

const COMPARE_WORD = { above: "above", inside: "inside", below: "below" } as const;

const BAR_WORDS: Record<BarLevel, string> = { aboveHalf: "above half", halfToQuarter: "half to a quarter", belowQuarter: "below a quarter", fainted: "fainted" };

function StepLine({ s, rivalName }: { s: Step; rivalName: string }) {
  switch (s.kind) {
    case "first":
      return (
        <>
          {s.who === "me" ? "You are faster: you strike first." : "The rival is faster and strikes first."}
          {s.surge && (
            <>
              {" "}
              The lead is big enough for <Term k="surge" />.
            </>
          )}
        </>
      );
    case "attuned":
      return (
        <>
          <Term k="attuned">Attuned!</Term> Your focus matched your hidden affinity.
        </>
      );
    case "round":
      return <>Round {s.round}/3</>;
    case "strike": {
      const extras = (
        <>
          {s.surge && (
            <>
              {" "}
              <Term k="surge">Surge!</Term>
            </>
          )}
          {s.crit && (
            <>
              {" "}
              <Term k="crit">Critical!</Term>
            </>
          )}
          {s.effectiveness && (
            <>
              {" "}
              <Term k="effectiveness">{s.effectiveness}</Term>
            </>
          )}
        </>
      );
      if (s.by === "rival")
        return (
          <>
            The rival hits you for {s.label}.{extras}
          </>
        );
      return (
        <>
          You hit {s.label}.{extras}
          {s.expected && (
            <span className={`hit ${s.expected.compare}`}>
              {" "}
              (<Term k="expected">expected</Term> {s.expected.label}: {COMPARE_WORD[s.expected.compare]})
            </span>
          )}
        </>
      );
    }
    case "noStrike":
      return <>{s.by === "me" ? "You cannot strike: fainted." : `${rivalName} cannot strike: fainted.`}</>;
    case "bar":
      return <>Your HP: {BAR_WORDS[s.level]}.</>;
    case "faint":
      return <>{s.who === "me" ? "Your creature fainted." : `${rivalName} fainted!`}</>;
  }
}

function BattleLog({ steps, count, rivalName }: { steps: Step[]; count: number; rivalName: string }) {
  const ref = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [count]);
  return (
    <ol className="battle-log" ref={ref} aria-live="polite" aria-label="Battle log">
      {steps.slice(0, count).map((s, i) => (
        <li key={i} className={`log-${s.kind} ${"by" in s ? s.by : ""}`}>
          <StepLine s={s} rivalName={rivalName} />
        </li>
      ))}
    </ol>
  );
}
