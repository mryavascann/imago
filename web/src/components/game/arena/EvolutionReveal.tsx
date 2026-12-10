// Evolution reveal: the hunchling, a flash (UI effect), then the evolved form's still with its class stamp, the two
// guesses and what the class means. The form's drawing appears; nothing is morphed in code.
import { evolutionEffect } from "@imago/rules";
import { useEffect, useRef, useState } from "react";
import type { CreatureRef } from "../../../art/manifest";
import { CLASS_LABEL, ELEMENT_NAMES, STAT_NAMES } from "../../../game/types";
import { CreatureStill, useArtName } from "../bits";
import { ClassStamp, ElementIcon, StatIcon } from "../drawn";
import { usePrefersReducedMotion } from "../motion";
import { fadeStings, playSound } from "../../../sound";

type Cls = "radiant" | "plain" | "scarred";

const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);

export function classMeaning(cls: Cls): string {
  const fx = evolutionEffect(cls);
  if (cls === "radiant") return `Both guesses were right. The focus bonus is now permanent and every hit gets ${signed(fx.hit)}.`;
  if (cls === "plain") return `The element was right, the affinity guess was not. It gets ${signed(fx.hp)} HP, and that affinity is ruled out.`;
  return `The element guess was wrong. It takes ${signed(fx.hp)} HP for good, and its card counts against the score.`;
}

/** The three outcomes, short (Setup, How to play, tutorial). */
export function EvolutionOutcomes() {
  const r = evolutionEffect("radiant");
  const p = evolutionEffect("plain");
  const s = evolutionEffect("scarred");
  return (
    <ul className="outcomes">
      <li>
        <strong>Radiant</strong>: both guesses right. The focus bonus becomes permanent and every hit gets {signed(r.hit)}. The best card.
      </li>
      <li>
        <strong>Plain</strong>: element right, affinity wrong. {signed(p.hp)} HP.
      </li>
      <li>
        <strong>Scarred</strong>: element wrong. {signed(s.hp)} HP and a card that counts against the score.
      </li>
    </ul>
  );
}

export function EvolutionReveal({
  after,
  cls,
  element,
  creatureId,
  guesses,
  reducedMotion,
  note,
  sound = false,
}: {
  after: CreatureRef;
  cls: Cls;
  element: number;
  creatureId?: number;
  guesses?: { element: number; affinity: number };
  reducedMotion?: boolean;
  /** Replaces the closing line (the Card and Watch show a retired creature: everything is public). */
  note?: string;
  /** The reveal is a live moment (Arena intro, dev pages): the evolve jingle at the flash, the stamp at the stamp. */
  sound?: boolean;
}) {
  const systemReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const [stage, setStage] = useState(reduced ? 2 : 0);
  const jingle = [`sting-evolve-${cls}`, "sting-evolve"];
  const sounded = useRef("");
  useEffect(() => {
    if (reduced) {
      // no flash to wait for: the jingle and the stamp come with the result
      if (sound && sounded.current !== `${cls}:${element}`) {
        sounded.current = `${cls}:${element}`;
        playSound(jingle);
        playSound("stamp", { delayMs: 300 });
      }
      return setStage(2);
    }
    setStage(0);
    const t1 = setTimeout(() => {
      setStage(1);
      if (sound) playSound(jingle);
    }, 1000);
    const t2 = setTimeout(() => {
      setStage(2);
      if (sound) playSound("stamp");
    }, 1700);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [reduced, cls, element]);
  // leaving the reveal before the jingle is over (straight to the battle): the jingle fades instead of running on
  useEffect(
    () => () => {
      if (sound) fadeStings();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const name = useArtName(after);
  return (
    <div className={`card evolution ${reduced ? "rm" : ""}`}>
      <h2>Evolution</h2>
      {guesses && (
        <p className="guess-cards">
          <span className="guess-card">
            <ElementIcon element={guesses.element} /> Element guess: {ELEMENT_NAMES[guesses.element]}
          </span>
          <span className="guess-card">
            <StatIcon stat={guesses.affinity} /> Affinity guess: {STAT_NAMES[guesses.affinity]}
          </span>
        </p>
      )}
      <div className={`evo-stage s${stage}`}>
        {stage < 2 ? <CreatureStill refx={{ kind: "hatchling" }} look="plain" size={200} /> : <CreatureStill refx={after} look={cls} size={200} />}
        {stage === 1 && <div className="evo-flash" aria-hidden="true" />}
        {stage === 2 && <ClassStamp cls={cls} className="evo-stamp" />}
      </div>
      {stage === 2 && (
        <div className="evo-text">
          <p>
            {creatureId ? `Creature #${creatureId}` : "Your hunchling"} became <strong>{name}</strong>, a {ELEMENT_NAMES[element]} imago.{" "}
            <strong>{CLASS_LABEL[cls]}</strong>: {classMeaning(cls)}
          </p>
          {note !== undefined ? (
            <p className="muted">{note}</p>
          ) : (
          <p className="muted">
            Its element and class are public now
            {cls === "radiant" ? ", and so is its affinity." : "; its affinity stays sealed until it retires."} It fought this battle evolved.
          </p>
          )}
        </div>
      )}
    </div>
  );
}
