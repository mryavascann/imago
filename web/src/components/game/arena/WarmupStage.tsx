// The warm-up stage: from the seal until the decrypted battle can play, the arena with both creatures already on it,
// sparring without contact (game/model/warmup.ts). Same stage, same places as the playback, so the battle starts on
// the spot; the plaque says "Warm-up" until the playback's own "Ready". Reduced motion: both creatures stand idle.
// The loop's clock belongs to the battle attempt, so moving from /arena/pending to /arena/<id> carries on in step.
import { useEffect, useState, type ReactNode } from "react";
import type { Beat, FighterBeat } from "../../../game/model/playback";
import { WARMUP_LOOP, warmAction, warmFrames, warmupAt, type WarmScene, type WarmSide } from "../../../game/model/warmup";
import { preloadFrames, useManifest } from "../../Sprite";
import { useArtName } from "../bits";
import { useCreatureName } from "../../../names/names";
import { usePrefersReducedMotion } from "../motion";
import { BattleStage } from "./BattleStage";
import "../../../warmup.css";

const clocks = new Map<string, number>();
function startOf(key: string): number {
  let t = clocks.get(key);
  if (t === undefined) {
    t = performance.now();
    clocks.set(key, t);
  }
  return t;
}

const fighter = (s: WarmSide, key: number): FighterBeat => ({
  action: warmAction(s),
  key,
  frozen: false,
  shake: false,
  flash: false,
  heavy: false,
  fainted: false,
});

/** How long the creatures take to step back to their places before the battle starts. */
export const WARMUP_SETTLE_MS = 550;

export function WarmupStage({
  scene,
  clockKey,
  ending = false,
  onEnded,
  children,
}: {
  scene: WarmScene;
  /** One per battle attempt (the persisted record's id): a remount continues the same loop. */
  clockKey: string;
  /** The battle is ready: both creatures go back to their places, then `onEnded`. */
  ending?: boolean;
  onEnded?: () => void;
  /** The transaction's steps and messages, small over (or under) the stage. */
  children?: ReactNode;
}) {
  const reduced = usePrefersReducedMotion();
  const { manifest } = useManifest();
  // every frame a beat can show, loaded and decoded ahead: the first feint must not swap to a frame still on its way
  useEffect(() => {
    if (!manifest) return;
    preloadFrames(warmFrames(manifest, scene.me.ref, "me"));
    preloadFrames(warmFrames(manifest, scene.rival.ref, "rival"));
  }, [manifest, scene.me.ref, scene.rival.ref]);
  const t0 = startOf(clockKey);
  const [now, setNow] = useState(() => performance.now());
  const at = warmupAt(now - t0);
  useEffect(() => {
    if (reduced || ending) return;
    const t = setTimeout(() => setNow(performance.now()), Math.max(16, at.left + 5));
    return () => clearTimeout(t);
  }, [reduced, ending, at.index, at.cycle, at.left]);
  useEffect(() => {
    if (!ending) return;
    const t = setTimeout(() => onEnded?.(), reduced ? 0 : WARMUP_SETTLE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ending, reduced]);

  const still = reduced || ending;
  const b = still ? WARMUP_LOOP[0]! : at.beat;
  const k = 1 + at.cycle * WARMUP_LOOP.length + at.index;
  const beat: Beat = {
    ms: b.ms,
    round: 0,
    me: fighter(b.me, b.me.attack ? k : 0),
    rival: fighter(b.rival, b.rival.attack ? k : 0),
    bar: "full",
    barChanged: false,
    pop: null,
    banner: null,
    sticker: null,
    stageShake: null,
    log: 0,
    done: false,
  };
  const myName = useArtName(scene.me.ref);
  const rivalName = useArtName(scene.rival.ref);
  // a named creature goes by its name on the plates, as in the battle itself (pages/game/Arena.tsx)
  const myGiven = useCreatureName(scene.me.id);
  const rivalGiven = useCreatureName(scene.rival.id);
  return (
    <div className={`card stage-card scene-mode warmup is-playing ${reduced ? "rm" : ""}`}>
      <div className="stage-holder">
        <BattleStage
          arena={scene.arena}
          me={{ ref: scene.me.ref, look: scene.me.look, name: `${myGiven ?? myName} #${scene.me.id}` }}
          rival={{ ref: scene.rival.ref, look: scene.rival.look, name: `${rivalGiven ?? rivalName} #${scene.rival.id}`, tag: scene.rival.training ? "Training rival" : undefined }}
          beat={beat}
          won={null}
          reduced={reduced}
          run={0}
          warm={{ me: b.me.move, rival: b.rival.move }}
          plaque="Warm-up"
        />
        {/* inside the holder: wide screens place it over the sky (the holder is the whole card there), a portrait
            phone right under the square stage (warmup.css) */}
        {children}
      </div>
    </div>
  );
}
