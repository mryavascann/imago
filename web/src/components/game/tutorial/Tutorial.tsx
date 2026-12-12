// Presentational pieces of the first-game tutorial (content in game/model/tutorial.ts). The first-game flow will
// place them on its screens: a lesson card before and after each battle, a highlight ring around the one control
// the lesson is about, and the three-frame intro shown while the encryption library loads.
import { useState, type ReactNode } from "react";
import { INTRO_FRAMES, type Lesson, type TutorialControl } from "../../../game/model/tutorial";
import { LIFESPAN } from "../../../game/types";
import { DrawnPart, Encrypted } from "../drawn";
import { MiniStage } from "../MiniStage";
import { FheStatus } from "../FheStatus";
import { Parchment } from "../Parchment";
import { Waiting } from "../bits";

const CONTROL_NAME: Record<TutorialControl, string> = {
  stats: "the four stat rails",
  focus: "the focus picker",
  expected: "the “expected” line",
  arena: "the arena",
  gate: "the evolution gate",
  evolve: "the evolution guesses",
  nature: "“Decrypt my nature”",
  signs: "your career notes",
  retire: "the retirement",
};

export function LessonCard({ lesson, phase, onNext, nextLabel }: { lesson: Lesson; phase: "before" | "after"; onNext?: () => void; nextLabel?: string }) {
  const lines = phase === "before" ? lesson.before : lesson.after;
  const control = phase === "before" ? lesson.highlight : lesson.afterHighlight;
  return (
    <aside className="lesson-card" aria-label={`Lesson ${lesson.battle}`}>
      <p className="eyebrow">
        Battle {lesson.battle} of {LIFESPAN} · {phase === "before" ? "before the battle" : "after the battle"}
      </p>
      <h3>{lesson.title}</h3>
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
      {control && <p className="lesson-look">Look at {CONTROL_NAME[control]}.</p>}
      {onNext && (
        <button className="primary" onClick={onNext}>
          {nextLabel ?? "Got it"}
        </button>
      )}
    </aside>
  );
}

/** A lesson on the parchment sheet: the same words as the card, read once and closed (`onClose` runs after it left). */
export function LessonParchment({ lesson, phase, onClose, closeLabel = "Got it" }: { lesson: Lesson; phase: "before" | "after"; onClose: () => void; closeLabel?: string }) {
  const lines = phase === "before" ? lesson.before : lesson.after;
  const control = phase === "before" ? lesson.highlight : lesson.afterHighlight;
  return (
    <Parchment
      className="lesson-parchment"
      eyebrow={
        <>
          Battle {lesson.battle} of {LIFESPAN} · {phase === "before" ? "before the battle" : "after the battle"}
        </>
      }
      title={lesson.title}
      closeLabel={closeLabel}
      onClose={onClose}
    >
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
      {control && <p className="lesson-look">Look at {CONTROL_NAME[control]}.</p>}
    </Parchment>
  );
}

/** Rings the control a lesson is about. */
export function Highlight({ on, children, label = "New" }: { on: boolean; children: ReactNode; label?: string }) {
  return (
    <div className={`tutorial-highlight ${on ? "on" : ""}`}>
      {on && <span className="tutorial-highlight-tag">{label}</span>}
      {children}
    </div>
  );
}

/**
 * The intro: three frames, skippable at any time. Hatching needs no encryption, so nothing here waits for it: the
 * encryption warm-up is only shown (it must be ready by the first "Seal").
 */
export function TutorialIntro({ onDone, waiting = null }: { onDone: () => void; /** The hatch was asked for and waits (the wallet, its test ETH): this line instead of the buttons. */ waiting?: string | null }) {
  const [i, setI] = useState(0);
  // frame 2: the egg cracks step by step first, then the hunchling appears beside the broken shell
  const [hatched, setHatched] = useState(false);
  const frame = INTRO_FRAMES[i]!;
  const last = i === INTRO_FRAMES.length - 1;
  const egg = frame.art === "silhouette" ? 1 : frame.art === "hatchling" && !hatched ? 4 : undefined;
  return (
    <div className="tutorial-intro panel pop-in" role="dialog" aria-label="Intro">
      <MiniStage
        arena={1}
        egg={egg}
        onEgg={egg === 4 ? () => setTimeout(() => setHatched(true), 450) : undefined}
        me={egg ? undefined : { ref: { kind: "hatchling" }, look: "plain", animate: true }}
        className={`intro-stage art-${frame.art} ${frame.art === "hatchling" && hatched ? "just-hatched" : ""}`}
        label={frame.title}
      >
        {frame.art === "hatchling" && hatched && <DrawnPart name={["egg-seq-4", "egg-3"]} className="intro-shell" />}
        {frame.art === "sealed" && (
          <div className="intro-tags">
            <Encrypted what="Element" />
            <Encrypted what="Affinity" />
          </div>
        )}
        <div className="ms-words">
          <h2 className="scene-title">{frame.title}</h2>
          <p className="scene-line">{frame.text}</p>
        </div>
      </MiniStage>
      <div className="intro-dots" aria-hidden="true">
        {INTRO_FRAMES.map((_, k) => (
          <span key={k} className={k === i ? "on" : ""} />
        ))}
      </div>
      <div className="row intro-actions">
        {waiting !== null && <Waiting text={waiting} />}
        {waiting === null && !last && (
          <button className="primary" onClick={() => setI(i + 1)}>
            Next
          </button>
        )}
        {waiting === null && last && (
          <button className="primary" onClick={onDone}>
            Hatch your egg
          </button>
        )}
        {waiting === null && (
          <button className="link" onClick={onDone}>
            Skip the intro
          </button>
        )}
        <span className="muted small">
          {i + 1}/{INTRO_FRAMES.length}
        </span>
        <FheStatus className="intro-fhe" />
      </div>
    </div>
  );
}
