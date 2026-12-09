// Plays the drawn frames of one action in order, at the fps given by the manifest. Movement lives in the art:
// nothing here moves or deforms the creature.
import { useEffect, useMemo, useState } from "react";
import { creatureEntry, frameUrls, loadManifest, type Action, type ArtManifest, type CreatureRef, type Look } from "../art/manifest";

export function useManifest(): { manifest: ArtManifest | null; error: string | null } {
  const [manifest, setManifest] = useState<ArtManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadManifest().then(
      (m) => live && setManifest(m),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, []);
  return { manifest, error };
}

type Props = {
  creature: CreatureRef;
  look?: Look;
  action?: Action;
  /** Rendered size in CSS pixels (square). Defaults to the manifest frame width. */
  size?: number;
  /** Called once when a non-looping action reaches its last frame. */
  onEnd?: () => void;
  /** Mirror horizontally (opponent side). This is layout, not motion. */
  flip?: boolean;
  className?: string;
};

export function Sprite({ creature, look = "plain", action = "idle", size, onEnd, flip, className }: Props) {
  const { manifest } = useManifest();
  const refKey = creature.kind === "hatchling" ? "h" : `${creature.element}:${creature.path}`;
  const frames = useMemo(() => (manifest ? frameUrls(manifest, creature, look, action) : []),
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
    if (!spec || frames.length === 0) return;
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
    }, 1000 / spec.fps);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, spec?.fps, spec?.loop]);

  if (!manifest || !frames.length) return <div className={className} style={{ width: size ?? 256, height: size ?? 256 }} aria-busy="true" />;
  const name = creatureEntry(manifest, creature).displayName;
  const px = size ?? manifest.frameSize.width;
  return (
    <img
      className={className}
      src={frames[Math.min(index, frames.length - 1)]}
      width={px}
      height={px}
      alt={`${name} (${look}, ${action})`}
      draggable={false}
      style={flip ? { transform: "scaleX(-1)" } : undefined}
    />
  );
}
