// The cheater joke: a creature whose sealed setup was proven invalid is "popped". An "ADMIN" banner drops in and
// the creature pops (a UI effect only: scale and fade, no drawn motion). Honest play can never trigger it: the
// Setup screen cannot submit an invalid setup.
import { useEffect, useState } from "react";
import type { CreatureRef, Look } from "../../art/manifest";
import { Still } from "../Sprite";

export function PoppedSequence({ creature, look = "plain", name }: { creature: CreatureRef; look?: Look; name: string }) {
  const [stage, setStage] = useState<"banner" | "pop" | "gone">("banner");
  useEffect(() => {
    const a = setTimeout(() => setStage("pop"), 1200);
    const b = setTimeout(() => setStage("gone"), 2000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  return (
    <div className="popped-seq" role="status">
      <div className="admin-banner">ADMIN</div>
      <div className={`popped-creature ${stage}`}>
        {stage !== "gone" ? <Still creature={creature} look={look} size={160} /> : <div className="pop-puff">pop!</div>}
      </div>
      <p>
        <strong>{name}</strong> sealed a setup that breaks the rules, and the proof is public. It has been <strong>popped</strong>: career over, score 0.
      </p>
    </div>
  );
}

/** Stamp for cards and lists. */
export function PoppedStamp() {
  return <span className="stamp popped">Popped</span>;
}
