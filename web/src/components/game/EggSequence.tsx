// The egg, step by step: whole (1), a first thin crack (2), a zigzag crack (3), broken with light (4), drawn as
// egg-seq-1..4 (the older egg-1..3 stand in when the sequence is not drawn). The egg never jumps: when the target
// stage rises, it wobbles 2-3 times (±4°) before each new crack, and a drawn sparkle (fx-sparkle-1..4) plays on
// the last. Reduced motion: the stage changes without wobble or sparkle. Every frame shares one box and base line.
import { useEffect, useRef, useState } from "react";
import { uiUrl, useUi } from "../../art/ui";
import { usePrefersReducedMotion } from "./motion";
import { playSound } from "../../sound";

export type EggStage = 1 | 2 | 3 | 4;

const WOBBLE_MS = 720;
const ALT = ["An egg", "The egg cracks", "The crack spreads", "The egg breaks open"];

function eggFrame(ui: ReturnType<typeof useUi>, stage: EggStage): string | null {
  return uiUrl(ui, `egg-seq-${stage}`) ?? uiUrl(ui, `egg-${stage === 4 ? 3 : stage === 3 ? 2 : stage}`);
}

export function EggSequence({ stage, idle = true, className = "", onDone }: { stage: EggStage; /** Gentle idle rock while whole. */ idle?: boolean; className?: string; /** Called once the egg shows `stage`. */ onDone?: () => void }) {
  const ui = useUi();
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = useState<EggStage>(reduced ? stage : 1);
  const [wobble, setWobble] = useState(false);
  const [sparkle, setSparkle] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  // sounds: a wobble before each crack, the crack, and the hatch jingle when it breaks open (once per stage reached)
  const wobbled = useRef(0);
  const crack = (next: EggStage) => {
    playSound("egg-crack");
    if (next === 4) playSound("sting-hatch");
  };

  // preload every frame so a crack never shows a blank
  useEffect(() => {
    for (const s of [1, 2, 3, 4] as EggStage[]) {
      const u = eggFrame(ui, s);
      if (u) new Image().src = u;
    }
    for (let k = 1; k <= 4; k++) {
      const u = uiUrl(ui, `fx-sparkle-${k}`);
      if (u) new Image().src = u;
    }
  }, [ui]);

  useEffect(() => {
    if (shown === stage) {
      done.current?.();
      return;
    }
    if (shown > stage || reduced) {
      if (stage > shown) crack(stage);
      setShown(stage);
      return;
    }
    // wobble, then the next crack
    setWobble(true);
    if (wobbled.current !== shown) {
      wobbled.current = shown;
      playSound("egg-wobble");
    }
    const t = setTimeout(() => {
      setWobble(false);
      const next = (shown + 1) as EggStage;
      setShown(next);
      crack(next);
      if (next === 4) setSparkle((n) => n + 1);
    }, WOBBLE_MS);
    return () => clearTimeout(t);
  }, [stage, shown, reduced]);

  const src = eggFrame(ui, shown);
  const sparkles = [1, 2, 3, 4].map((k) => uiUrl(ui, `fx-sparkle-${k}`)).filter((u): u is string => !!u);
  return (
    <span className={`egg-seq ${className} ${wobble ? "wobble" : shown === 1 && idle ? "idle" : ""} stage-${shown}`} role="img" aria-label={ALT[shown - 1]}>
      {src && <img key={src} className="egg-seq-img" src={src} alt="" draggable={false} />}
      {sparkle > 0 && !reduced && (
        <span key={sparkle} className="egg-sparkle" aria-hidden="true">
          {sparkles.map((u, i) => (
            <img key={u} src={u} alt="" draggable={false} style={{ animationDelay: `${i * 90}ms` }} />
          ))}
        </span>
      )}
    </span>
  );
}
