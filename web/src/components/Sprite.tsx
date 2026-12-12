// Plays the drawn frames of one action in order, at the frame duration given by the manifest. Movement lives in the
// art: nothing here moves or deforms the creature. `mirror` only flips the image horizontally (CSS transform).
import { useEffect, useMemo, useRef, useState } from "react";
import { actionFrames, creatureEntry, loadManifest, peekManifest, stillFor, type Action, type ArtManifest, type CreatureRef, type Look, type View } from "../art/manifest";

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
  /** Front (default) or back view; a creature without back frames shows its front frames (see actionFrames). */
  view?: View;
  /** Hold the current frame without restarting (hit-stop); the action continues from it when released. */
  frozen?: boolean;
  /** A new value plays the action again from its first frame (the next attack), without a new image element. */
  restart?: number;
};

const refKeyOf = (r: CreatureRef) => (r.kind === "hatchling" ? "h" : `${r.element}:${r.path}`);

// Frames loaded and decoded ahead, held so the browser keeps them ready: a frame swap then paints at once.
const loaded = new Map<string, { img: HTMLImageElement; done: Promise<void> }>();
/**
 * Loads and decodes drawn frames ahead of their first use (a feint, a hit), so none starts on an empty frame.
 * Resolves when all of them are ready (or could not be read: a missing picture never holds a scene up).
 */
export function preloadFrames(urls: readonly string[]): Promise<void> {
  for (const src of urls) {
    if (loaded.has(src)) continue;
    const img = new Image();
    img.decoding = "async";
    img.src = src;
    const done = (img.decode?.() ?? Promise.resolve()).catch(() => void loaded.delete(src));
    loaded.set(src, { img, done });
  }
  return Promise.all(urls.map((u) => loaded.get(u)?.done)).then(() => undefined);
}

export function Sprite({ creature, look = "plain", action = "idle", size, onEnd, mirror, className, paused, view = "front", frozen = false, restart = 0 }: Props) {
  const { manifest } = useManifest();
  const refKey = refKeyOf(creature);
  const played = useMemo(() => (manifest ? actionFrames(manifest, creature, look, action, view) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manifest, refKey, look, action, view]);
  const frames = played?.urls ?? [];
  const spec = played?.spec ?? null;
  // the frame shown belongs to one run of one action: a new action (or a restart) shows its first frame at once,
  // in the SAME <img>, which keeps painting the last frame until the new one has loaded (never an empty box)
  const run = `${refKey}|${look}|${action}|${view}|${restart}`;
  const [at, setAt] = useState({ run, index: 0 });
  const index = at.run === run ? at.index : 0;
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;

  useEffect(() => void preloadFrames(frames), [frames]);

  useEffect(() => {
    setAt({ run, index: 0 });
    if (!spec || frames.length === 0 || paused) return;
    let i = 0;
    const timer = setInterval(() => {
      if (frozenRef.current) return;
      i++;
      if (i >= frames.length) {
        if (spec.loop) i = 0;
        else {
          clearInterval(timer);
          onEnd?.();
          return;
        }
      }
      setAt({ run, index: i });
    }, spec.frameMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, frames, spec?.frameMs, spec?.loop, paused]);

  const box = boxSize(manifest, size);
  if (!manifest || !frames.length) return <div className={className} style={box} aria-busy="true" />;
  const name = creatureEntry(manifest, creature).displayName;
  return (
    <img
      className={className}
      src={frames[Math.min(index, frames.length - 1)]}
      width={box.width}
      height={box.height}
      alt={`${name} (${look}, ${action}${played?.view === "back" ? ", from behind" : ""})`}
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
