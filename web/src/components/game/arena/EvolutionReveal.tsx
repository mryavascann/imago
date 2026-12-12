// An evolution happening: the creature alone on a dark stage, ribbons, a white silhouette, one flash, then the evolved
// form's drawing with what its class brings, its stamp, the two guesses and what the class means. Times, branches and
// sounds: game/model/evolveScene.ts. Motion: evolve.css. The drawings are swapped under the flash, never morphed.
import { evolutionEffect } from "@imago/rules";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { arenaUrl, stillFor, type CreatureRef, type Element as ElementIndex } from "../../../art/manifest";
import { EVOLVE_BURST_FX, EVOLVE_CRACK_FX, EVOLVE_FLASH_FX, EVOLVE_FX, EVOLVE_RAYS, EVOLVE_RIBBON_FRONT_FX, EVOLVE_RIBBON_FX, uiUrl, useUi, type UiManifest } from "../../../art/ui";
import { evolutionSeen, markEvolutionSeen, seenStore } from "../../../game/localState";
import { EVOLVE_MAX_WAIT_MS, isSkipKey, sceneAt, sceneCues, sceneMarks, skipCues, timesOf, type EvolveState, type EvolveTimes } from "../../../game/model/evolveScene";
import { CLASS_LABEL, ELEMENT_NAMES, STAT_NAMES } from "../../../game/types";
import { fadeStings, playSound, warmSound } from "../../../sound";
import { preloadFrames, Still, useManifest } from "../../Sprite";
import { useArtName } from "../bits";
import { ClassStamp, ElementIcon, StatIcon } from "../drawn";
import { usePrefersReducedMotion } from "../motion";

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

/** Loads and decodes what the scene shows (the same set for every class) and the evolved drawing once it is known. */
export function useEvolveArt(on: boolean, after: CreatureRef | null, cls: Cls | null): boolean {
  const ui = useUi();
  const { manifest } = useManifest();
  const [ready, setReady] = useState(false);
  const key = after?.kind === "creature" ? `${after.element}:${after.path}` : "h";
  useEffect(() => {
    if (!on || !ui || !manifest) return;
    let live = true;
    const parts = [...EVOLVE_FX, "stamp-radiant", "stamp-plain", "stamp-scarred"].map((n) => uiUrl(ui, n)).filter((u): u is string => !!u);
    const stills = [stillFor(manifest, { kind: "hatchling" }, "plain"), ...(after && cls ? [stillFor(manifest, after, cls)] : [])];
    void preloadFrames([...stills, ...parts]).then(() => live && setReady(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, ui, manifest, key, cls]);
  return ready;
}

function GuessCards({ guesses, className = "" }: { guesses: { element: number; affinity: number }; className?: string }) {
  return (
    <p className={`guess-cards ${className}`}>
      <span className="guess-card">
        <ElementIcon element={guesses.element} /> Element guess: {ELEMENT_NAMES[guesses.element]}
      </span>
      <span className="guess-card">
        <StatIcon stat={guesses.affinity} /> Affinity guess: {STAT_NAMES[guesses.affinity]}
      </span>
    </p>
  );
}

const ms = (v: number) => `${v}ms`;
/** Every drawn frame of a flipbook, stacked; the CSS turns them on one after the other. */
function Frames({ names, ui }: { names: readonly string[]; ui: UiManifest | null }) {
  return names.map((n, i) => {
    const src = uiUrl(ui, n);
    return src ? <img key={n} src={src} alt="" draggable={false} className={i === names.length - 1 ? "last" : undefined} style={{ "--i": i } as CSSProperties} /> : null;
  });
}

/** The creature's drawing with its own white silhouette over it (a CSS filter on the same file). */
function SceneCreature({ state, o }: { state: EvolveState; o?: CSSProperties }) {
  const before = state.cls === null;
  return (
    <div className={`evo-creature ${before ? "before" : "after"}`} style={o}>
      <Still creature={state.creature} look={state.look} />
      <span className="evo-white" aria-hidden="true" style={{ position: "absolute", inset: 0 }}>
        <Still creature={state.creature} look={state.look} />
      </span>
    </div>
  );
}

/**
 * The stage of the scene, drawn from `state` alone: before the flash the state carries no class and no creature, so
 * neither does anything here. `play` adds the motion; `held` stops it at that time (dev page).
 */
function EvolutionStage({ state, times, play, held, arena }: { state: EvolveState; times: EvolveTimes; play: boolean; held?: number; arena: number }) {
  const ui = useUi();
  const { manifest } = useManifest();
  const rays = uiUrl(ui, EVOLVE_RAYS);
  const vars = {
    "--t-ribbons": ms(times.ribbons),
    "--t-white": ms(times.white),
    "--t-flash": ms(times.flash),
    "--t-swap": ms(times.swap),
    "--t-effect": ms(times.effect),
    "--t-stamp": ms(times.stamp),
    "--t-end": ms(times.end),
    ...(held !== undefined ? { "--o": ms(held) } : {}),
  } as CSSProperties;
  // what is mounted later counts its own start from the moment it was mounted at
  const from = (t: number) => (held === undefined ? ({ "--o": ms(t) } as CSSProperties) : undefined);
  const fx = state.effect;
  return (
    <div className={`evo-scene ${play ? "play" : ""} ${held !== undefined ? "held" : ""} ${state.cls ? `is-${state.cls}` : ""}`} style={vars} data-moment={state.moment}>
      {manifest && <img className="evo-arena" src={arenaUrl(manifest, (arena & 3) as ElementIndex)} alt="" draggable={false} />}
      <div className="evo-dim" />
      <div className="evo-actor">
        <div className="evo-rays-box">{rays && <img src={rays} alt="" draggable={false} />}</div>
        {play && !state.cls && (
          <div className="evo-ribbon" aria-hidden="true">
            <Frames names={EVOLVE_RIBBON_FX} ui={ui} />
          </div>
        )}
        <SceneCreature key={state.cls ? "after" : "before"} state={state} o={state.cls ? from(times.swap) : undefined} />
        {play && !state.cls && (
          <div className="evo-ribbon" aria-hidden="true">
            <Frames names={EVOLVE_RIBBON_FRONT_FX} ui={ui} />
          </div>
        )}
        {play && !state.over && (
          <div className="evo-flash" aria-hidden="true">
            <Frames names={EVOLVE_FLASH_FX} ui={ui} />
          </div>
        )}
        {play && fx && (
          <div
            className={`evo-effect k-${fx.kind}`}
            aria-hidden="true"
            style={{ ...from(times.effect), "--frame": ms(fx.frameMs), "--size": fx.size, "--strength": fx.opacity } as CSSProperties}
          >
            <Frames names={fx.kind === "crack" ? EVOLVE_CRACK_FX : EVOLVE_BURST_FX} ui={ui} />
          </div>
        )}
        {state.stamp && state.cls && (
          <span style={from(times.stamp)}>
            <ClassStamp cls={state.cls} className="evo-stamp" />
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * An evolution happening: the scene (once per creature in this browser), then its end state with the guesses, the
 * class and what it means. `full` fills the positioned parent (Arena); otherwise it is a card that starts when its
 * stage is on screen. `children` is the way on; it comes with the words.
 */
export function EvolutionReveal({
  after,
  cls,
  element,
  creatureId,
  guesses,
  reducedMotion,
  note,
  arena = 1,
  full = false,
  hold,
  children,
}: {
  after: CreatureRef;
  cls: Cls;
  element: number;
  /** Remembers that this evolution was watched (a later visit shows the end state). Without it the scene always plays. */
  creatureId?: number;
  guesses?: { element: number; affinity: number };
  reducedMotion?: boolean;
  /** Replaces the closing line (the Card and Watch show a retired creature: everything is public). */
  note?: string;
  /** The battle's arena behind the scene (public; never the creature's element). */
  arena?: number;
  full?: boolean;
  /** Dev page: the scene stopped at this time (ms). */
  hold?: number;
  children?: ReactNode;
}) {
  const systemReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const [seen] = useState(() => creatureId !== undefined && evolutionSeen(seenStore.get(), creatureId));
  const [phase, setPhase] = useState<"wait" | "play" | "done">(seen ? "done" : "wait");
  const [t, setT] = useState(0);
  const root = useRef<HTMLDivElement | null>(null);

  // the drawings load when the scene is near (in a page: one screen away); it starts when they are ready and it is in view
  const [near, setNear] = useState(full);
  const [inView, setInView] = useState(full);
  useEffect(() => {
    if (full || phase !== "wait") return;
    const el = root.current?.querySelector(".evo-window");
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return setInView(true);
    }
    const a = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "100% 0px" });
    const b = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setInView(true), { threshold: 0.6 });
    a.observe(el);
    b.observe(el);
    return () => {
      a.disconnect();
      b.disconnect();
    };
  }, [full, phase]);
  const ready = useEvolveArt(near && phase !== "done", after, cls);
  useEffect(() => {
    if (phase === "wait" && ready && inView) setPhase("play");
  }, [phase, ready, inView]);

  // the sounds: each once; a skip plays what is left at once
  const x = { cls, after, reduced };
  const begun = useRef(0);
  const rang = useRef(false);
  const ring = (c: { sound: string[]; delayMs?: number }) => {
    rang.current = true;
    playSound(c.sound, { delayMs: c.delayMs });
  };
  const finish = () => {
    if (creatureId !== undefined) markEvolutionSeen(creatureId);
  };
  const skip = (byPlayer = true) => {
    if (phase === "done" || state.over || hold !== undefined) return;
    const at = phase === "play" ? performance.now() - begun.current : -1;
    for (const c of skipCues(x, at)) ring(c);
    setPhase("done");
    if (byPlayer) finish();
  };
  useEffect(() => {
    if (phase === "done") return;
    warmSound(sceneCues(x)[0]!.sound);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cls]);
  useEffect(() => {
    if (phase !== "play" || hold !== undefined) return;
    begun.current = performance.now();
    setT(0);
    const timers = sceneMarks(reduced).map((at) => setTimeout(() => setT(at), at));
    for (const c of sceneCues(x)) timers.push(setTimeout(() => ring(c), c.at));
    // the end is the still end state, whatever the motion did (a tab in the background stops it)
    timers.push(
      setTimeout(() => {
        setPhase("done");
        finish();
      }, timesOf(reduced).end),
    );
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, reduced, hold]);
  // on the Arena nobody waits for a slow picture: the result shows without the scene (which may still play next time)
  const skipRef = useRef(skip);
  skipRef.current = skip;
  useEffect(() => {
    if (!full || phase !== "wait") return;
    const timer = setTimeout(() => skipRef.current(false), EVOLVE_MAX_WAIT_MS);
    return () => clearTimeout(timer);
  }, [full, phase]);

  const state = sceneAt(x, hold ?? (phase === "done" ? Infinity : phase === "play" ? t : 0));
  const over = state.over;
  const playing = phase === "play" && !over && hold === undefined;
  useEffect(() => {
    if (!playing) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isSkipKey(e) || (e.target as HTMLElement | null)?.closest?.("input, select, textarea")) return;
      e.preventDefault();
      skipRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing]);
  // leaving before the jingle is over (straight to the battle): it fades instead of running on
  useEffect(() => () => void (rang.current && fadeStings()), []);

  const name = useArtName(after);
  const stage = <EvolutionStage state={state} times={timesOf(reduced)} play={phase === "play" && !reduced} held={hold} arena={arena} />;
  const skipButton = playing && (
    <button
      type="button"
      className="evo-skip"
      onClick={(e) => {
        e.stopPropagation(); // the stage under it skips too
        skip();
      }}
    >
      Skip ›
    </button>
  );
  const words = (
    <>
      <p>
        {creatureId ? `Creature #${creatureId}` : "Your hunchling"} became <strong>{name}</strong>, {ELEMENT_NAMES[element] === "Earth" ? "an" : "a"} {ELEMENT_NAMES[element]} imago. <strong>{CLASS_LABEL[cls]}</strong>:{" "}
        {classMeaning(cls)}
      </p>
      <p className="muted">
        {note ?? `Its element and class are public now${cls === "radiant" ? ", and so is its affinity." : "; its affinity stays sealed until it retires."} It fought this battle evolved.`}
      </p>
    </>
  );
  if (full)
    return (
      <div className={`evo-full ${over ? "over" : ""} ${reduced ? "rm" : ""}`} ref={root} onClick={over ? undefined : () => skip()}>
        {stage}
        {!over && guesses && <GuessCards guesses={guesses} className="evo-caption" />}
        {skipButton}
        {over && (
          <div className="card evolution evo-result" aria-live="polite">
            <div className="evo-head">
              <h2>Evolution</h2>
              {guesses && <GuessCards guesses={guesses} />}
            </div>
            <div className="evo-text">{words}</div>
            {children && <div className="evo-actions">{children}</div>}
          </div>
        )}
      </div>
    );
  return (
    <div className={`card evolution ${reduced ? "rm" : ""}`} ref={root}>
      <div className="evo-head">
        <h2>Evolution</h2>
        {guesses && <GuessCards guesses={guesses} />}
      </div>
      <div className="evo-window" onClick={over ? undefined : () => skip()}>
        {stage}
        {skipButton}
      </div>
      {over && (
        <div className="evo-text" aria-live="polite">
          {words}
          {children}
        </div>
      )}
      {over && creatureId !== undefined && !reduced && (
        <button type="button" className="link" onClick={() => (setT(0), setPhase("wait"))}>
          Watch the evolution again
        </button>
      )}
    </div>
  );
}
