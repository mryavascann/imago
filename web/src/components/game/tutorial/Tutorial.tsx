// Presentational pieces of the first-game tutorial (content in game/model/tutorial.ts). The first-game flow will
// place them on its screens: a lesson card before and after each battle, a highlight ring around the one control
// the lesson is about, the three-frame intro shown while the encryption library loads, and the nature step (one press
// of the real "Decrypt my nature") right after the hatch.
import { useState, type ReactNode } from "react";
import type { NatureAttempt } from "../../../game/decrypt";
import { useElapsed } from "../../../game/hooks";
import { INTRO_FRAMES, NATURE_STEP, natureStepActions, relayerProof, type Lesson, type TutorialControl } from "../../../game/model/tutorial";
import { LIFESPAN } from "../../../game/types";
import { DrawnPart, Encrypted } from "../drawn";
import { MiniStage } from "../MiniStage";
import { FheStatus } from "../FheStatus";
import { NatureButton, NotEntitledLine } from "../NatureButton";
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

/**
 * Right after the hatch, before the first lesson: the real “Decrypt my nature” on the sheet, ringed until the relayer
 * answered, and its answer under it, kept short: the refusal explained, one proof line, the relayer's full answer
 * folded away. Skip at once; Next once answered, failed, or slow (game/model/tutorial.ts natureStepActions).
 * `onRefusal` runs as the real refusal arrives; `onDone` once the sheet has left, whichever way it was closed.
 */
export function NatureStep({ creatureId, owner, onRefusal, onDone }: { creatureId: number; owner: string; onRefusal?: () => void; onDone: () => void }) {
  const [askedAt, setAskedAt] = useState<number | undefined>(undefined);
  const [attempt, setAttempt] = useState<NatureAttempt | null>(null);
  const [full, setFull] = useState(false);
  const answer = attempt?.outcome ?? null;
  const waited = useElapsed(askedAt !== undefined && answer === null ? askedAt : undefined);
  const a = natureStepActions({ asked: askedAt !== undefined, answer, waitedMs: waited * 1000 });
  const raw = attempt?.message;
  return (
    <Parchment
      className="lesson-parchment nature-step"
      eyebrow={NATURE_STEP.eyebrow}
      title={NATURE_STEP.title}
      closeLabel={a.next ? NATURE_STEP.next : null}
      onClose={onDone}
      secondary={a.skip ? { label: NATURE_STEP.skip, onClick: onDone } : undefined}
    >
      <p>{NATURE_STEP.line}</p>
      <div className="nature-step-stage">
        <div className="nature-step-try">
          <Highlight on={answer === null} label="Try it">
            <NatureButton
              creatureId={creatureId}
              owner={owner}
              showAnswer={false}
              onAsk={() => {
                setAttempt(null);
                setFull(false);
                setAskedAt(Date.now());
              }}
              onAnswer={(r) => {
                setAttempt(r);
                if (r.outcome === "not-entitled") onRefusal?.();
              }}
            />
          </Highlight>
        </div>
        {attempt && (
          <div className={`nature-result nature-step-answer ${answer === "not-entitled" ? "ok" : ""}`}>
            {answer === "not-entitled" && <NotEntitledLine />}
            {/* the same words as NatureButton's own answer for the rare other outcomes */}
            {answer === "error" && <p className="error-text">The attempt did not reach the relayer's answer: {raw}</p>}
            {answer === "decrypted" && <p className="error-text">Unexpected: the nature decrypted ({attempt.values?.join(", ")}). Please report this.</p>}
            {answer === "not-entitled" && (
              <p className="nature-step-proof">
                <span>{relayerProof(raw)}</span>
                {raw && (
                  <button type="button" className="link" aria-expanded={full} onClick={() => setFull((f) => !f)}>
                    {full ? NATURE_STEP.less : NATURE_STEP.more}
                  </button>
                )}
              </p>
            )}
            {answer === "not-entitled" && full && raw && <small className="nature-step-raw">{raw}</small>}
          </div>
        )}
        {a.slow && <p className="nature-step-slow">{NATURE_STEP.slow}</p>}
      </div>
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
