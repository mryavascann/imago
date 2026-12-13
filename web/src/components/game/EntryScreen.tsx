// The entry screen: a fresh load of the village opens on a short intro, then "Enter the village". A press anywhere,
// Enter or Space enters at any moment: the global gesture listeners start the sound, the entry jingle plays, the
// village (mounted underneath all along, inert until now) is revealed and its music starts (held until then). When
// it shows: game/model/entry.ts (`?nointro` skips it, `?intro` replays it).
//
// The clip has its own sound. It starts with it where the browser allows; where the browser holds the sound until the
// first press (a fresh visit), it plays muted with a "Click for sound" hint, and that first press turns the clip's
// sound on instead of entering (pressAction). The game's sound switch off: always muted. The button always enters.
//
// It covers the whole window, the header included: it is the game's title screen, and the header's controls (the
// sound button's "click anywhere" hint, the wallet) would only compete with the one thing to press.
//
// Two intros behind one interface: the cinematic clip once assets/intro/intro.json is delivered (art/intro.ts), else
// the in-engine intro drawn from the game's own parts (game/model/introMotion.ts). Reduced motion (system or the
// header switch): the last picture and the button at once.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from "react";
import { loadIntroManifest } from "../../art/intro";
import { actionFrames, mirrorFor, type ArtManifest, type CreatureRef } from "../../art/manifest";
import { uiUrl, useUi } from "../../art/ui";
import { usePortrait, useVillageArt } from "../../art/village";
import { ART_BASE } from "../../config";
import {
  CLIP_TIMEOUT_MS,
  clipDeadlineMs,
  clipLayout,
  clipSoundStart,
  clipVolume,
  coverRect,
  engineTitleRect,
  inviteSideBySide,
  pressAction,
  type ClipSound,
  entryStep,
  initialEntry,
  introUrl,
  LEAVE_CALM_MS,
  LEAVE_MS,
  MANIFEST_WAIT_MS,
  pickIntro,
  rectTransform,
  sameRect,
  type IntroClip,
  type IntroPick,
} from "../../game/model/entry";
import { BEAT, introFrame, introLayout, type IntroLayout } from "../../game/model/introMotion";
import { playSound, soundReady, soundSettings, warmSound } from "../../sound";
import { ENTER_SOUND } from "../../sound/clicks";
import { useManifest } from "../Sprite";
import { usePrefersReducedMotion } from "./motion";
import { Wordmark } from "./Wordmark";
import { DISCLAIMER, REPO_LINK, REPO_URL } from "../../game/model/disclaimer";
import { ProgramLine } from "./ProgramLine";
import { DESKTOP_NOTE } from "../../wallet/guestFlow";
import { useTouchScreen } from "./touch";

/** Narrow touch screens only: the game is made for a desktop browser; a phone plays as a guest. */
function DesktopNote() {
  return (
    <p className="entry-desktop-note" data-testid="desktop-note">
      {DESKTOP_NOTE}
    </p>
  );
}
import { WatchInvite } from "./WatchInvite";

/** The intro starts when its drawings are loaded, or after this long whatever is missing (it never waits longer). */
const ART_WAIT_MS = 1200;

function useViewport() {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const on = () => setSize(read());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}

/** How long the clip's picture takes to settle onto the village (ms); the screen fades over its last part. */
const SETTLE_MS = 450;

export function EntryScreen({ onLeaving, onGone, onWatch }: { onLeaving: (from: "clip" | "engine") => void; onGone: () => void; /** "Watch a verified career": leave for /watch (no wallet needed). */ onWatch?: () => void }) {
  const reduced = usePrefersReducedMotion();
  const portrait = usePortrait();
  const view = useViewport();
  const touch = useMemo(() => typeof window !== "undefined" && !!window.matchMedia?.("(hover: none)").matches, []);
  const L =useMemo(() => introLayout(view.width, view.height), [view.width, view.height]);
  const phone = useTouchScreen(true);
  const [state, dispatch] = useReducer(entryStep, reduced, initialEntry);
  const phase = useRef(state.phase);
  phase.current = state.phase;
  const button = useRef<HTMLButtonElement | null>(null);
  // a press during the intro leaves without the button ever popping in
  const hadButton = useRef(false);

  // which intro: the clip if intro.json is there in time, else the in-engine one
  const [pick, setPick] = useState<IntroPick | null>(null);
  if (state.phase === "ready" && pick) hadButton.current = true;
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => live && setPick((p) => p ?? { kind: "engine" }), MANIFEST_WAIT_MS);
    void loadIntroManifest().then((m) => live && setPick((p) => p ?? pickIntro(m, portrait)));
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the jingle's file is read and decoded now, so the press that enters is heard at once (nothing plays before it)
  useEffect(() => warmSound(ENTER_SOUND), []);

  const enter = useCallback(() => {
    if (phase.current !== "playing" && phase.current !== "ready") return;
    phase.current = "leaving";
    dispatch({ type: "press" });
    // the global gesture listeners have just started the sound (capture phase, before this handler)
    void soundReady().then(() => playSound([...ENTER_SOUND]));
  }, []);

  // the clip's own sound (see the top of the file)
  const video = useRef<HTMLVideoElement | null>(null);
  const [clipSound, setClipSoundState] = useState<ClipSound>("none");
  const soundNow = useRef<ClipSound>("none");
  const setClipSound = useCallback((s: ClipSound) => {
    soundNow.current = s;
    setClipSoundState(s);
  }, []);
  const press = useCallback(() => {
    const act = pressAction(phase.current, soundNow.current);
    if (act === "enter") return enter();
    if (act !== "unmute") return;
    // this press is the player's gesture: the browser lets the clip sound now
    const v = video.current;
    if (!v) return enter();
    v.volume = clipVolume(soundSettings.get());
    v.muted = false;
    setClipSound("audible");
    if (v.paused && !v.ended)
      void v.play().catch(() => {
        v.muted = true;
        setClipSound("held");
        void v.play().catch(() => undefined);
      });
  }, [enter, setClipSound]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      // a focused link (the code on GitHub, the way to watch) opens itself
      if (e.target instanceof Element && e.target.closest("a")) return;
      e.preventDefault();
      press();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [press]);

  // the button takes the focus as it appears
  useEffect(() => {
    if (state.phase === "ready") button.current?.focus({ preventScroll: true });
  }, [state.phase, pick]);

  // where the name and the button go (the clip says where its clean zones are) and where the reveal zooms in
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
  const clip = pick?.kind === "clip" ? pick : null;
  const clipFrame = frame ?? clip?.clip.size ?? (clip?.orientation === "portrait" ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 });
  const onClip = clip ? clipLayout(clip.clip, clipFrame, view, { width: L.button.w, height: L.button.h }, L.foot.top) : null;
  // the corner's two links side by side where that row clears the name, else the demo under the watch link
  const demoStacked = !inviteSideBySide(view.width, onClip ? onClip.title : engineTitleRect(view.width, L.title));
  const btn = onClip ? onClip.button : { x: L.w / 2, y: L.button.y };
  const zoom = clip ? { x: L.w / 2, y: L.h / 2 } : { x: L.egg.x, y: L.egg.foot - L.egg.h / 2 };

  // the reveal, then gone. From the clip: its picture (the village without signs) settles exactly onto the village's
  // painted scene underneath, then the screen fades; the in-engine intro zooms in on its egg and fades.
  const calm = reduced;
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const [reveal, setReveal] = useState<"zoom" | "settle" | "fade">("zoom");
  useEffect(() => {
    if (state.phase !== "leaving") return;
    let how: "zoom" | "settle" | "fade" = "zoom";
    if (clip && !calm) {
      const stage = document.querySelector(".village .village-stage")?.getBoundingClientRect();
      const media = sceneRef.current?.querySelector<HTMLElement>(".entry-media");
      const from = coverRect(clipFrame, { left: 0, top: 0, width: view.width, height: view.height });
      const to = stage && stage.width > 0 ? { left: stage.left, top: stage.top, width: stage.width, height: stage.height } : null;
      if (to && sameRect(from, to)) how = "fade";
      else if (to && media) {
        how = "settle";
        const m = rectTransform(from, to);
        media.style.transformOrigin = "0 0";
        media.animate([{ transform: "none" }, { transform: `translate(${m.x}px, ${m.y}px) scale(${m.sx}, ${m.sy})` }], { duration: SETTLE_MS, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)", fill: "forwards" });
      }
    }
    setReveal(how);
    // entering mid-clip: its sound fades out over the reveal (it never runs on under the village)
    const v = video.current;
    if (v && !v.muted && !v.ended) {
      const v0 = v.volume;
      const t0 = performance.now();
      const ms = calm ? LEAVE_CALM_MS : LEAVE_MS;
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / ms);
        v.volume = v0 * (1 - k);
        if (k < 1) requestAnimationFrame(step);
        else v.pause();
      };
      requestAnimationFrame(step);
    }
    setClipSound("none");
    onLeaving(clip ? "clip" : "engine");
    const t = window.setTimeout(() => dispatch({ type: "left" }), calm ? LEAVE_CALM_MS : LEAVE_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase]);
  useEffect(() => {
    if (state.phase === "gone") onGone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase]);

  const style = { "--zx": `${zoom.x}px`, "--zy": `${zoom.y}px` } as CSSProperties;
  // with the clip, the name comes in at the end together with the button (it would cover the flight before)
  const showTitle = !!pick && (!clip || state.phase === "ready" || (state.phase === "leaving" && hadButton.current));
  const titleStyle: CSSProperties = onClip
    ? { left: onClip.title.left, top: onClip.title.top, width: onClip.title.width, height: onClip.title.height, fontSize: onClip.fontSize }
    : { top: L.title.top, fontSize: L.title.size };
  return (
    <div
      className={`entry skin ${state.phase} ${calm ? "calm" : ""} ${state.phase === "leaving" && clip ? `clip-${reveal}` : ""}`}
      style={style}
      role="dialog"
      aria-modal="true"
      aria-label="Imago"
      data-sound-off
      data-entry={state.phase}
      data-intro={pick?.kind ?? "pending"}
      onClick={press}
    >
      <div className="entry-scene" ref={sceneRef}>
        {clip ? (
          <ClipIntro
            clip={clip.clip}
            still={state.still || reduced}
            videoRef={video}
            onSound={setClipSound}
            onFrame={setFrame}
            onEnded={() => {
              setClipSound("none");
              dispatch({ type: "clipEnded" });
            }}
            onFailed={() => dispatch({ type: "clipFailed" })}
            onTimeout={() => dispatch({ type: "timeout" })}
          />
        ) : (
          // nothing but the table colour while intro.json is looked up (at most MANIFEST_WAIT_MS, usually a moment)
          pick && <EngineIntro L={L} portrait={portrait} still={reduced} start={pick?.kind === "engine"} onDone={() => dispatch({ type: "introDone" })} />
        )}
        {showTitle && (
          <h1 className={`entry-title ${onClip ? "on-clip" : ""}`} style={titleStyle}>
            <Wordmark />
          </h1>
        )}
      </div>
      {/* not before the intro is known: its spot depends on it */}
      {pick && (state.phase === "ready" || (state.phase === "leaving" && hadButton.current)) && (
        <span className="entry-btn-spot" style={{ left: btn.x, top: btn.y }}>
          <button
            ref={button}
            type="button"
            className="primary big entry-btn"
            style={{ maxWidth: L.button.w }}
            onClick={(e) => {
              // the button always enters (a press elsewhere may first turn the clip's sound on)
              e.stopPropagation();
              enter();
            }}
          >
            Enter the village
          </button>
        </span>
      )}
      {clipSound === "held" && state.phase === "playing" && (
        <span className="entry-sound-hint" style={{ left: btn.x, top: btn.y }} aria-hidden="true">
          {touch ? "Tap for sound" : "Click for sound"}
        </span>
      )}
      {/* the way in without a wallet, from the first moment: secondary, in the corner, away from the name and the button */}
      {/* portrait: the program line under it (the bottom has no line to spare), else over the disclaimer */}
      {/* a phone: one quiet line that the game is made for a desktop browser, under the corner's lines */}
      {state.phase !== "leaving" && state.phase !== "gone" &&
        (onWatch ? (
          <WatchInvite className="entry-watch" onWatch={onWatch} demo={{ stacked: demoStacked }}>
            {!L.programInFoot && <ProgramLine className="entry-program-top" />}
            {phone && <DesktopNote />}
          </WatchInvite>
        ) : (
          (!L.programInFoot || phone) && (
            <div className="entry-watch">
              {!L.programInFoot && <ProgramLine className="entry-program-top" />}
              {phone && <DesktopNote />}
            </div>
          )
        ))}
      <p className="entry-foot" style={{ top: L.foot.top }}>
        {L.programInFoot && <ProgramLine />}
        {/* the link is its own press (the screen enters on a press anywhere) */}
        <span className="entry-disclaimer">
          {DISCLAIMER} ·{" "}
          <a href={REPO_URL} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            {REPO_LINK}
          </a>
        </span>
      </p>
    </div>
  );
}

/**
 * The cinematic clip: inline, once, no controls; its last frame holds. Fails over to its end still. It tries to start
 * with its own sound; where the browser refuses (no press yet) it plays muted ("held"), and muted for good when the
 * game's sound is off.
 */
function ClipIntro({
  clip,
  still,
  videoRef,
  onSound,
  onFrame,
  onEnded,
  onFailed,
  onTimeout,
}: {
  clip: IntroClip;
  still: boolean;
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  onSound: (s: ClipSound) => void;
  onFrame: (size: { width: number; height: number }) => void;
  onEnded: () => void;
  onFailed: () => void;
  onTimeout: () => void;
}) {
  const video = videoRef;
  useEffect(() => {
    if (still) return;
    const v = video.current;
    if (!v) return;
    let live = true;
    const settings = soundSettings.get();
    v.volume = clipVolume(settings);
    // the browser may refuse to start it (data saver, autoplay blocked): the end still and the button then
    const muted = (sound: ClipSound) => {
      v.muted = true;
      void v.play().then(
        () => live && onSound(sound),
        () => live && onFailed(),
      );
    };
    if (clipSoundStart({ soundOn: settings.on, still }) === "try") {
      v.muted = false;
      void v.play().then(
        () => live && onSound("audible"),
        // refused with sound (no press yet): muted, exactly as before; the first press turns the sound on
        () => live && muted("held"),
      );
    } else muted("off");
    // it must start within CLIP_TIMEOUT_MS (else the end still); once it plays, the button comes at its end, or at
    // its length plus a little (clipDeadlineMs) if it stalls
    let t = window.setTimeout(onFailed, CLIP_TIMEOUT_MS);
    const playing = () => {
      window.clearTimeout(t);
      t = window.setTimeout(onTimeout, clipDeadlineMs(clip.seconds) - v.currentTime * 1000);
    };
    v.addEventListener("playing", playing, { once: true });
    return () => {
      live = false;
      window.clearTimeout(t);
      v.removeEventListener("playing", playing);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);
  if (still)
    return (
      <img
        className="entry-media"
        src={introUrl(clip.end)}
        alt=""
        draggable={false}
        onLoad={(e) => onFrame({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
      />
    );
  return (
    <video
      ref={video}
      className="entry-media"
      src={introUrl(clip.video)}
      poster={clip.poster ? introUrl(clip.poster) : undefined}
      muted
      playsInline
      preload="auto"
      disablePictureInPicture
      aria-hidden="true"
      onLoadedMetadata={(e) => onFrame({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
      onEnded={onEnded}
      onError={onFailed}
    />
  );
}

/** The moth of the game's art (its existing idle frames), else the Fire attack creature of the manifest. */
function flyerOf(m: ArtManifest): CreatureRef {
  const moth = m.creatures.embermoth;
  if (moth && moth.element !== null && moth.path !== null) return { kind: "creature", element: moth.element, path: moth.path };
  return { kind: "creature", element: 0, path: "attack" };
}

function eggUrls(ui: ReturnType<typeof useUi>): (string | null)[] {
  return [1, 2, 3, 4].map((s) => uiUrl(ui, `egg-seq-${s}`) ?? uiUrl(ui, `egg-${s === 4 ? 3 : s === 3 ? 2 : s}`));
}

/** Waits until the images are decoded (or failed), at most `ms`. */
function decodeAll(urls: string[], ms: number): Promise<void> {
  const each = urls.map((u) => {
    const img = new Image();
    img.src = u;
    return img.decode().catch(() => undefined);
  });
  return Promise.race([Promise.all(each).then(() => undefined), new Promise<void>((r) => window.setTimeout(r, ms))]);
}

const TWINKLES: [number, number][] = [
  [-0.62, -0.95],
  [0.6, -0.72],
  [0.12, -1.28],
];

/** The in-engine intro on the village's own painted ground (without its buildings): see game/model/introMotion.ts. */
function EngineIntro({ L, portrait, still, start, onDone }: { L: IntroLayout; portrait: boolean; still: boolean; start: boolean; onDone: () => void }) {
  const ui = useUi();
  const { manifest } = useManifest();
  const village = useVillageArt(portrait);
  const bg = village.image ?? `${ART_BASE}/scenes/${portrait ? "village-portrait" : "village"}.webp`;
  const flyer = manifest ? flyerOf(manifest) : null;
  const moth = useMemo(() => (manifest && flyer ? actionFrames(manifest, flyer, "plain", "idle").urls : []), [manifest, flyer?.kind]);
  const mirror = manifest && flyer ? mirrorFor(manifest, flyer, "left") : false;
  const eggs = eggUrls(ui);
  const dust = [1, 2, 3].map((k) => uiUrl(ui, `fx-stamp-dust-${k}`));
  const sparkles = [1, 2, 3, 4].map((k) => uiUrl(ui, `fx-sparkle-${k}`));
  const shadow = uiUrl(ui, "ground-shadow");

  const scene = useRef<HTMLDivElement | null>(null);
  const ground = useRef<HTMLDivElement | null>(null);
  const r = {
    flyer: useRef<HTMLDivElement | null>(null),
    flap: useRef<HTMLDivElement | null>(null),
    moth: useRef<(HTMLImageElement | null)[]>([]),
    egg: useRef<HTMLDivElement | null>(null),
    eggs: useRef<(HTMLImageElement | null)[]>([]),
    shadow: useRef<HTMLImageElement | null>(null),
    dust: useRef<HTMLDivElement | null>(null),
    dusts: useRef<(HTMLImageElement | null)[]>([]),
    sparkle: useRef<HTMLDivElement | null>(null),
    sparkles: useRef<(HTMLImageElement | null)[]>([]),
    twinkles: useRef<(HTMLImageElement | null)[]>([]),
  };
  const layout = useRef(L);
  layout.current = L;

  /** Writes one frame of the intro to the DOM (no React render per frame). */
  const paint = useCallback((t: number) => {
    const Lc = layout.current;
    const f = introFrame(t, Lc);
    const px = (n: number) => `${Math.round(n * 10) / 10}px`;
    // the landing's jolt moves the ground and everything on it
    const jolt = f.shake.x || f.shake.y ? `translate(${f.shake.x}px, ${f.shake.y}px)` : "";
    if (scene.current) scene.current.style.transform = jolt;
    if (ground.current) ground.current.style.transform = jolt;
    const fl = r.flyer.current;
    if (fl) {
      fl.style.visibility = f.flyer.visible ? "visible" : "hidden";
      fl.style.transform = `translate(${px(f.flyer.x - Lc.flyer.w / 2)}, ${px(f.flyer.y - Lc.flyer.h / 2)}) rotate(${f.flyer.rot.toFixed(2)}deg)`;
    }
    if (r.flap.current) r.flap.current.style.transform = `scale(${mirror ? -1 : 1}, ${f.flyer.flap.toFixed(3)})`;
    r.moth.current.forEach((img, i) => img && (img.style.opacity = i === f.flyer.frame ? "1" : "0"));
    const eg = r.egg.current;
    if (eg) eg.style.transform = `translate(${px(f.egg.x - Lc.egg.h / 2)}, ${px(f.egg.foot - Lc.egg.h * EGG_FOOT)}) rotate(${f.egg.rot.toFixed(2)}deg) scale(${f.egg.sx.toFixed(3)}, ${f.egg.sy.toFixed(3)})`;
    r.eggs.current.forEach((img, i) => img && (img.style.opacity = i === f.egg.stage - 1 ? "1" : "0"));
    const sh = r.shadow.current;
    if (sh) {
      sh.style.transform = `translate(${px(Lc.egg.x)}, ${px(Lc.egg.foot)}) translate(-50%, -50%) scale(${f.shadow.scale.toFixed(3)})`;
      sh.style.opacity = f.shadow.opacity.toFixed(3);
    }
    const du = r.dust.current;
    if (du) {
      du.style.opacity = f.dust.frame ? f.dust.opacity.toFixed(3) : "0";
      du.style.transform = `translate(${px(Lc.egg.x)}, ${px(Lc.egg.foot - Lc.egg.h * 0.1)}) translate(-50%, -50%) scale(${f.dust.scale.toFixed(3)})`;
    }
    r.dusts.current.forEach((img, i) => img && (img.style.opacity = i === f.dust.frame - 1 ? "1" : "0"));
    const sp = r.sparkle.current;
    if (sp) {
      sp.style.opacity = f.sparkle.frame ? f.sparkle.opacity.toFixed(3) : "0";
      sp.style.transform = `translate(${px(Lc.egg.x)}, ${px(Lc.egg.foot - Lc.egg.h * 0.55)}) translate(-50%, -50%) scale(${f.sparkle.scale.toFixed(3)})`;
    }
    r.sparkles.current.forEach((img, i) => img && (img.style.opacity = i === f.sparkle.frame - 1 ? "1" : "0"));
    r.twinkles.current.forEach((img, i) => {
      if (!img) return;
      const [dx, dy] = TWINKLES[i]!;
      const s = f.sparkle.twinkles[i]!;
      img.style.opacity = s > 0 ? "1" : "0";
      img.style.transform = `translate(${px(Lc.egg.x + dx * Lc.egg.h)}, ${px(Lc.egg.foot + dy * Lc.egg.h)}) translate(-50%, -50%) scale(${s.toFixed(3)}) rotate(${(s * 40).toFixed(1)}deg)`;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mirror]);

  // the still (reduced motion), and the first frame before the intro starts
  const [running, setRunning] = useState(false);
  useLayoutEffect(() => {
    if (!running) paint(still ? Infinity : 0);
  }, [paint, still, running, L, ui, manifest]);

  // start when the drawings are in (at most ART_WAIT_MS), then run to the button beat and a little past it
  const done = useRef(onDone);
  done.current = onDone;
  const [artIn, setArtIn] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setArtIn(true), ART_WAIT_MS);
    return () => window.clearTimeout(t);
  }, []);
  useEffect(() => {
    if (artIn || !ui || !manifest) return;
    let live = true;
    const urls = [...eggs, ...dust, ...sparkles, shadow, ...moth, bg].filter((u): u is string => !!u);
    void decodeAll(urls, ART_WAIT_MS).then(() => live && setArtIn(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui, manifest, moth]);
  useEffect(() => {
    if (still || !start || !artIn) return;
    setRunning(true);
    let raf = 0;
    let told = false;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = now - t0;
      paint(t);
      if (!told && t >= BEAT.ready) {
        told = true;
        done.current();
      }
      if (t < BEAT.ready + 1200) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still, start, artIn, paint]);

  const sized = (w: number, h: number) => ({ width: `${w}px`, height: `${h}px` }) as CSSProperties;
  return (
    <>
      <div className="entry-bg" ref={ground} aria-hidden="true">
        <img src={bg} alt="" draggable={false} />
      </div>
      <div className="entry-actors" ref={scene} aria-hidden="true" data-running={running || undefined}>
        {shadow && <img className="entry-shadow" ref={r.shadow} src={shadow} alt="" draggable={false} style={{ width: L.egg.h * 0.8 }} />}
        <div className="entry-dust" ref={r.dust} style={sized(L.egg.h * 2.1, L.egg.h * 2.1)}>
          {dust.map((u, i) => u && <img key={u} ref={(el) => void (r.dusts.current[i] = el)} src={u} alt="" draggable={false} />)}
        </div>
        <div className="entry-egg" ref={r.egg} style={{ ...sized(L.egg.h, L.egg.h), transformOrigin: `50% ${EGG_FOOT * 100}%` }}>
          {eggs.map((u, i) => u && <img key={u} ref={(el) => void (r.eggs.current[i] = el)} src={u} alt="" draggable={false} />)}
        </div>
        <div className="entry-sparkle" ref={r.sparkle} style={sized(L.egg.h * 1.5, L.egg.h * 1.5)}>
          {sparkles.map((u, i) => u && <img key={u} ref={(el) => void (r.sparkles.current[i] = el)} src={u} alt="" draggable={false} />)}
        </div>
        {sparkles[1] &&
          TWINKLES.map((_, i) => (
            <img key={i} className="entry-twinkle" ref={(el) => void (r.twinkles.current[i] = el)} src={sparkles[1]!} alt="" draggable={false} style={sized(L.egg.h * 0.32, L.egg.h * 0.32)} />
          ))}
        <div className="entry-flyer" ref={r.flyer} style={sized(L.flyer.w, L.flyer.h)}>
          <div className="entry-flap" ref={r.flap}>
            {moth.map((u, i) => (
              <img key={u} ref={(el) => void (r.moth.current[i] = el)} src={u} alt="" draggable={false} />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

/** Where the egg drawing's base sits in its square box (egg-seq-*, 384x384: the shell ends about 7% above the bottom). */
const EGG_FOOT = 0.93;
