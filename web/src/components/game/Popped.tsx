// The cheater joke: a creature whose sealed setup was proven invalid is "popped". An "ADMIN" banner drops in, the
// creature pops (a UI effect: scale and fade, no drawn motion), and its card is stamped "Popped". Honest play can
// never trigger it: the Setup screen cannot submit an invalid setup.
import { useEffect, useState } from "react";
import type { CreatureRef, Look } from "../../art/manifest";
import { Still } from "../Sprite";
import { DrawnPart } from "./drawn";
import { usePrefersReducedMotion } from "./motion";

export function PoppedSequence({ creature, look = "plain", name, reducedMotion }: { creature: CreatureRef; look?: Look; name: string; reducedMotion?: boolean }) {
  const systemReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const [stage, setStage] = useState<"banner" | "pop" | "gone">(reduced ? "gone" : "banner");
  useEffect(() => {
    if (reduced) return setStage("gone");
    setStage("banner");
    const a = setTimeout(() => setStage("pop"), 1100);
    const b = setTimeout(() => setStage("gone"), 1600);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [reduced]);
  return (
    <div className={`popped-seq ${reduced ? "rm" : ""}`} role="status">
      <div className="admin-banner">
        <DrawnPart name="band-admin" alt="ADMIN" className="admin-band" />
      </div>
      <div className={`popped-creature ${stage}`}>
        {stage !== "gone" ? <Still creature={creature} look={look} size={160} /> : <DrawnPart name="fx-hit-4" alt="pop." className="pop-puff" />}
      </div>
      <p>
        <strong>{name}</strong> sealed a setup outside the rules. The proof is public, so: <strong>popped</strong>. Career over, score 0.
      </p>
      <PoppedStamp />
    </div>
  );
}

/** Stamp for cards and lists. */
export function PoppedStamp({ className = "" }: { className?: string }) {
  return <DrawnPart name="stamp-popped" alt="Popped" className={`popped-stamp ${className}`} />;
}
