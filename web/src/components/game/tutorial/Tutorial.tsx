// Presentational pieces of the first-game tutorial (content in game/model/tutorial.ts). The first-game flow will
// place them on its screens: a lesson card before and after each battle, a highlight ring around the one control
// the lesson is about, and the three-frame intro shown while the encryption library loads.
import { useState, type ReactNode } from "react";
import { INTRO_FRAMES, type Lesson, type TutorialControl } from "../../../game/model/tutorial";
import { LIFESPAN } from "../../../game/types";
import { Still } from "../../Sprite";

const CONTROL_NAME: Record<TutorialControl, string> = {
  stats: "the four stat sliders",
  focus: "the focus picker",
  expected: "the “expected” line",
  arena: "the arena",
  gate: "the evolution gate",
  evolve: "the evolution guesses",
  nature: "“Decrypt my nature”",
  signs: "your notes",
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
 * The intro: three frames, skippable at any time. `ready` tells whether the encryption library has loaded; the last
 * frame waits for it (with a named wait), the skip button never does.
 */
export function TutorialIntro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const [i, setI] = useState(0);
  const frame = INTRO_FRAMES[i]!;
  const last = i === INTRO_FRAMES.length - 1;
  return (
    <div className="tutorial-intro card" role="dialog" aria-label="Intro">
      <div className={`intro-art art-${frame.art}`}>
        <Still creature={{ kind: "hatchling" }} size={200} />
        {frame.art === "sealed" && (
          <div className="intro-tags">
            <span className="tag">Element: encrypted</span>
            <span className="tag">Affinity: encrypted</span>
          </div>
        )}
      </div>
      <h2>{frame.title}</h2>
      <p>{frame.text}</p>
      <div className="row">
        {!last && (
          <button className="primary" onClick={() => setI(i + 1)}>
            Next
          </button>
        )}
        {last && (
          <button className="primary" onClick={onDone} disabled={!ready}>
            {ready ? "Hatch your egg" : "Preparing encryption…"}
          </button>
        )}
        <button className="link" onClick={onDone}>
          Skip the intro
        </button>
        <span className="muted small">
          {i + 1}/{INTRO_FRAMES.length} · {ready ? "Encryption ready in your browser." : "Preparing encryption in your browser…"}
        </span>
      </div>
    </div>
  );
}
