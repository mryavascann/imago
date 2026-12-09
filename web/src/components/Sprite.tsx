// Plays the drawn frames of one action in order, at the frame duration given by the manifest. Movement lives in the
// art: nothing here moves or deforms the creature. `mirror` only flips the image horizontally (CSS transform).
import { useEffect, useMemo, useState } from "react";
import { creatureEntry, framesFor, loadManifest, peekManifest, stillFor, type Action, type ArtManifest, type CreatureRef, type Look } from "../art/manifest";

export function useManifest(): { manifest: ArtManifest | null; error: string | null } {
  const [manifest, setManifest] = useState<ArtManifest | null>(peekManifest);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (manifest) return;
    let live = true;
    loadManifest().then(
      (m) => live && setManifest(m),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { manifest, error };
}

type Props = {
  creature: CreatureRef;
  look?: Look;
  action?: Action;
  /** Rendered height in CSS pixels; the width follows the manifest frame box. Defaults to the frame height. */
  size?: number;
  /** Called once when a non-looping action reaches its last frame. */
  onEnd?: () => void;
  /** Mirror horizontally (see mirrorFor in art/manifest). This is layout, not motion. */
  mirror?: boolean;
  className?: string;
  /** Hold the first frame (reduced motion: no idle loop). */
  paused?: boolean;
};

const refKeyOf = (r: CreatureRef) => (r.kind === "hatchling" ? "h" : `${r.element}:${r.path}`);

export function Sprite({ creature, look = "plain", action = "idle", size, onEnd, mirror, className, paused }: Props) {
  const { manifest } = useManifest();
  const refKey = refKeyOf(creature);
  const frames = useMemo(() => (manifest ? framesFor(manifest, creature, look, action) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manifest, refKey, look, action]);
  const spec = manifest ? creatureEntry(manifest, creature).actions[action] : null;
  const [index, setIndex] = useState(0);

  // preload
  useEffect(() => {
    for (const src of frames) {
      const img = new Image();
      img.src = src;
    }
  }, [frames]);

  useEffect(() => {
    setIndex(0);
    if (!spec || frames.length === 0 || paused) return;
    let i = 0;
    const timer = setInterval(() => {
      i++;
      if (i >= frames.length) {
        if (spec.loop) i = 0;
        else {
          clearInterval(timer);
          onEnd?.();
          return;
        }
      }
      setIndex(i);
    }, spec.frameMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, spec?.frameMs, spec?.loop, paused]);

  const box = boxSize(manifest, size);
  if (!manifest || !frames.length) return <div className={className} style={box} aria-busy="true" />;
  const name = creatureEntry(manifest, creature).displayName;
  return (
    <img
      className={className}
      src={frames[Math.min(index, frames.length - 1)]}
      width={box.width}
      height={box.height}
      alt={`${name} (${look}, ${action})`}
      draggable={false}
      style={mirror ? { transform: "scaleX(-1)" } : undefined}
    />
  );
}

/** The still image of a look (evolution result, card), on the same frame box as the battle frames. */
export function Still({ creature, look = "plain", size, mirror, className }: Omit<Props, "action" | "onEnd">) {
  const { manifest } = useManifest();
  const box = boxSize(manifest, size);
  if (!manifest) return <div className={className} style={box} aria-busy="true" />;
  const name = creatureEntry(manifest, creature).displayName;
  return (
    <img
      className={className}
      src={stillFor(manifest, creature, look)}
      width={box.width}
      height={box.height}
      alt={`${name} (${look})`}
      draggable={false}
      style={mirror ? { transform: "scaleX(-1)" } : undefined}
    />
  );
}

function boxSize(m: ArtManifest | null, size?: number): { width: number; height: number } {
  const fw = m?.frameSize.width ?? 640;
  const fh = m?.frameSize.height ?? 512;
  const height = size ?? fh;
  return { width: Math.round((height * fw) / fh), height };
}
