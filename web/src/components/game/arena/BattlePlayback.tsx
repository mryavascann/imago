// Battle playback: the stage (own creature left facing right, rival right facing left, arena behind), played beat by
// beat from game/model/playback.ts, with skip and replay, the battle log and the one-line reason of the result.
// Used by the real Arena and by /dev/arena and /dev/tutorial alike.
//
// Only the drawn frames move the creatures. Coded effects are UI transitions on a wrapper around the drawing
// (shake, flash, faint fade), the damage pop, banners and the own HP bar. prefers-reduced-motion (or `reducedMotion`)
// turns the effects off and holds the idle frame; the drawn attack and hit frames still play.
import type { BarLevel } from "@imago/rules";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { arenaUrl, framesFor, mirrorFor, type CreatureRef, type Element, type Look } from "../../../art/manifest";
import type { Outcome } from "../../../game/model/outcome";
import { timeline, type Beat, type FighterBeat, type Pace, type Pop } from "../../../game/model/playback";
import type { Step, Who } from "../../../game/model/script";
import { Sprite, useManifest } from "../../Sprite";
import { HpBar } from "../bits";
import { usePrefersReducedMotion } from "../motion";
import { Term } from "../Term";

export type FighterInfo = { ref: CreatureRef; look: Look; name: string };

export function BattlePlayback({
  arena,
  me,
  rival,
  steps,
  outcome,
  reducedMotion,
  pace,
  onDone,
  children,
}: {
  arena: number;
  me: FighterInfo;
  rival: FighterInfo;
  steps: Step[];
  /** Shown once the playback reaches the end (or is skipped). */
  outcome: Outcome | null;
  /** Force reduced motion (dev pages); otherwise the system setting decides. */
  reducedMotion?: boolean;
  pace?: Pace;
  onDone?: () => void;
  /** Extra content under the result line (next steps). */
  children?: ReactNode;
}) {
  const { manifest } = useManifest();
  const systemReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const beats = useMemo(() => timeline(steps, pace, rival.name), [steps, pace, rival.name]);
  const [index, setIndex] = useState(0);
  const [run, setRun] = useState(0);
  const beat = beats[Math.min(index, beats.length - 1)]!;
  const done = beat.done;

  // preload every frame of both creatures, so no action starts on a blank image
  useEffect(() => {
    if (!manifest) return;
    for (const f of [me, rival])
      for (const a of ["idle", "attack", "hit"] as const) for (const src of framesFor(manifest, f.ref, "plain", a)) new Image().src = src;
  }, [manifest, me, rival]);

  // a new script starts from the beginning
  useEffect(() => setIndex(0), [beats]);
  useEffect(() => {
    if (beat.done) return;
    const t = setTimeout(() => setIndex((i) => i + 1), beat.ms);
    return () => clearTimeout(t);
  }, [index, beats, run]);

  const notified = useRef(false);
  useEffect(() => {
    if (done && !notified.current) {
      notified.current = true;
      onDone?.();
    }
  }, [done, onDone]);

  const skip = () => setIndex(beats.length - 1);
  const replay = () => {
    setIndex(0);
    setRun((r) => r + 1);
  };

  return (
    <div className={`card stage-card ${reduced ? "rm" : ""}`}>
      <div
        key={run}
        className="stage"
        style={manifest ? { backgroundImage: `url(${arenaUrl(manifest, arena as Element)})` } : undefined}
        aria-label={`Battle in the ${manifest?.arenas[String(arena)]?.displayName ?? ""} arena`}
      >
        <div className="round-ind">{beat.round ? `Round ${beat.round}/3` : done ? "Done" : "Ready"}</div>
        {beat.banner && beat.banner.side === null && (
          <div key={beat.banner.id} className={`banner center tone-${beat.banner.tone}`}>
            {beat.banner.text}
          </div>
        )}
        <FighterSlot side="left" who="me" info={me} f={beat.me} beat={beat} reduced={reduced} bar={beat.bar} />
        <FighterSlot side="right" who="rival" info={rival} f={beat.rival} beat={beat} reduced={reduced} />
      </div>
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
          {children}
        </div>
      )}
    </div>
  );
}

function FighterSlot({
  side,
  who,
  info,
  f,
  beat,
  reduced,
  bar,
}: {
  side: "left" | "right";
  who: Who;
  info: FighterInfo;
  f: FighterBeat;
  beat: Beat;
  reduced: boolean;
  bar?: BarLevel;
}) {
  const { manifest } = useManifest();
  const mirror = manifest ? mirrorFor(manifest, info.ref, side) : false;
  const pop = beat.pop?.on === who ? beat.pop : null;
  const banner = beat.banner && beat.banner.side === who ? beat.banner : null;
  const fx = [f.shake && !reduced ? (f.heavy ? "shake-heavy" : "shake") : "", f.flash && !reduced ? "flash" : "", f.fainted ? "fainted" : ""].join(" ");
  return (
    <div className={`fighter ${side}`}>
      {banner && (
        <div key={banner.id} className={`banner tone-${banner.tone}`}>
          {banner.tone === "attuned" ? <Term k="attuned">Attuned!</Term> : banner.tone === "surge" ? <Term k="surge">Surge!</Term> : banner.tone === "crit" ? <Term k="crit">Critical!</Term> : banner.text}
        </div>
      )}
      {pop && <HitPop key={pop.id} pop={pop} />}
      <div key={`fx-${f.key}`} className={`fx ${fx}`}>
        <Sprite key={f.key} creature={info.ref} look="plain" action={f.action} size={190} mirror={mirror} paused={reduced && f.action === "idle"} className="fighter-art" />
      </div>
      {bar && <HpBar level={bar} pulse={beat.barChanged ? beat.pop?.id : undefined} />}
      <div className="fighter-name">
        {info.name}
        {f.fainted && <span className="tag fainted-tag">fainted</span>}
      </div>
    </div>
  );
}

const COMPARE_WORD = { above: "above", inside: "inside", below: "below" } as const;

function HitPop({ pop }: { pop: Pop }) {
  return (
    <div className={`hit-pop ${pop.on === "me" ? "on-me" : "on-rival"} ${pop.crit ? "crit" : ""}`} aria-hidden="true">
      <span className="hit-pop-label">{pop.label}</span>
      {pop.crit && <span className="hit-pop-tag">Critical!</span>}
      {pop.surge && <span className="hit-pop-tag">Surge!</span>}
      {pop.effectiveness && <span className="hit-pop-effect">{pop.effectiveness}</span>}
      {pop.expected && (
        <span className={`hit-pop-expected ${pop.expected.compare}`}>
          expected {pop.expected.label} · {COMPARE_WORD[pop.expected.compare]}
        </span>
      )}
    </div>
  );
}

const BAR_WORDS: Record<BarLevel, string> = { aboveHalf: "above half", halfToQuarter: "half to a quarter", belowQuarter: "below a quarter", fainted: "fainted" };

function StepLine({ s, rivalName }: { s: Step; rivalName: string }) {
  switch (s.kind) {
    case "first":
      return (
        <>
          {s.who === "me" ? "You are faster: you strike first." : `${rivalName} is faster and strikes first.`}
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
            {rivalName} hits you for {s.label}.{extras}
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
