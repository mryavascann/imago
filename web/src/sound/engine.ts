// The sound engine (Web Audio). Every sound file is fetched whole and decoded (decodeAudioData); nothing streams.
//
//   sources -> music voice gain -> music bus -> duck ┐
//   sources -> effect voice gain -> effects bus ─────┴-> master (on/off) -> limiter -> analyser -> speakers
//
// Rules: nothing plays before the first user gesture (pointer or key); the effects are preloaded in idle time after
// it, music when its scene first needs it. A hidden tab suspends the context. Every failure (no Web Audio, a missing
// or broken file) is swallowed: the game goes on silently.
import { ART_BASE } from "../config";
import { createStore } from "../lib/store";
import type { SceneId } from "../game/model/scene";
import { ClickGate, CLICK_SELECTOR, CLICK_WAIT_MS, clickKind, DOES_NOT_CLAIM, ROUTE_WAIT_MS, routeSound } from "./clicks";
import { effectiveGain, varied } from "./levels";
import { allFiles, EMPTY_MANIFEST, parseManifest, pickFile, resolveFirst, type Bus, type SoundManifest } from "./manifest";
import { musicFor, musicTarget } from "./scene";
import { soundSettings } from "./settings";

const BASE = `${ART_BASE}/audio/`;
/** Cross-fade between two music tracks (s). */
export const CROSSFADE_S = 0.8;
/** Music level while a jingle plays, and how long it takes to come back (s). */
export const DUCK_LEVEL = 0.3;
export const DUCK_RETURN_S = 0.6;
const DUCK_DOWN_S = 0.06;
/** A sound whose file arrives later than this after it was asked for is dropped (it would be out of place). */
const LATE_MS: Record<"sfx" | "sting", number> = { sfx: 250, sting: 1500 };
/** Samples quieter than this (about -80 dBFS) count as digital silence when trimming a loop. */
const SILENCE = 1e-4;
const HOVER_EVERY_MS = 120;
const ERROR_EVERY_MS = 600;

export type PlayOptions = { rate?: number; delayMs?: number; vary?: boolean };

export type LogEntry = { event: string; file: string; bus: Bus; gain: number; rate: number; at: number; fade?: number; from?: string | null };
export type EmitEntry = { event: string; played: boolean; at: number; wall: number; rate?: number; delayMs?: number };
export type LoopTrim = { file: string; duration: number; lead: number; tail: number; loopStart: number; loopEnd: number; loopLength: number };

type Voice = { event: string; file: string; src: AudioBufferSourceNode; gain: GainNode; volume: number };

type Graph = { ctx: AudioContext; master: GainNode; music: GainNode; duck: GainNode; effects: GainNode; analyser: AnalyserNode };

let g: Graph | null = null;
let unlocked = false;
let failed = false;
let manifest: SoundManifest = EMPTY_MANIFEST;
let manifestReady: Promise<void> | null = null;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
const trims = new Map<string, LoopTrim>();
const log: LogEntry[] = [];
const emits: EmitEntry[] = [];
let scene: SceneId | null = null;
/** The track the scenes asked for (a "keep" scene leaves it as it is). */
let wanted: string | null = null;
let music: Voice | null = null;
let musicToken = 0;
let duckEnd = 0;
let lastClaimAt = -1e9;
let lastHoverAt = -1e9;
let lastErrorAt = -1e9;
let lastGestureAt = -1e9;
let lastClickAt = -1e9;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/**
 * False until the sound is really running. Browsers hold it until the player's first press on the page (or let it
 * start at once where the player allowed that); the header button shows the wait (SoundButton).
 */
export const soundStarted = createStore(false);
let startedAt: number | null = null;
/** Milliseconds since the sound started, null while it has not. */
export const soundStartedAgo = (): number | null => (startedAt === null ? null : now() - startedAt);
function markStarted() {
  if (startedAt !== null) return;
  startedAt = now();
  soundStarted.set(true);
}
const MAX_LOG = 400;
function push<T>(list: T[], e: T) {
  list.push(e);
  if (list.length > MAX_LOG) list.splice(0, list.length - MAX_LOG);
}

function graph(): Graph | null {
  if (g || failed) return g;
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) throw new Error("no Web Audio");
    const ctx = new Ctx();
    const master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    const musicBus = ctx.createGain();
    const duck = ctx.createGain();
    const effects = ctx.createGain();
    musicBus.connect(duck).connect(master);
    effects.connect(master);
    master.connect(limiter).connect(analyser).connect(ctx.destination);
    const s = soundSettings.get();
    master.gain.value = s.on ? 1 : 0;
    musicBus.gain.value = s.music ? 1 : 0;
    g = { ctx, master, music: musicBus, duck, effects, analyser };
    // running = the browser lets the page sound: after the first press, or at once where the player allowed it
    ctx.addEventListener("statechange", () => {
      if (ctx.state !== "running") return;
      begin();
      markStarted();
    });
    if (!s.on) void ctx.suspend().catch(() => undefined);
  } catch {
    failed = true;
    g = null;
  }
  return g;
}

function loadManifest(): Promise<void> {
  manifestReady ??= fetch(`${BASE}sounds.json`, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((raw) => {
      manifest = raw ? parseManifest(raw) : EMPTY_MANIFEST;
    })
    .catch(() => {
      manifest = EMPTY_MANIFEST;
    });
  return manifestReady;
}

/** Finds where the sound starts and ends (digital silence at both ends of a loop, e.g. mp3 encoder padding). */
function measureTrim(file: string, b: AudioBuffer): LoopTrim {
  let first = b.length;
  let last = -1;
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length && i < first; i++) if (Math.abs(d[i]!) > SILENCE) first = i;
    for (let i = d.length - 1; i > last; i--) if (Math.abs(d[i]!) > SILENCE) last = i;
  }
  if (last < first) {
    first = 0;
    last = b.length - 1;
  }
  const sr = b.sampleRate;
  const t: LoopTrim = {
    file,
    duration: b.duration,
    lead: first / sr,
    tail: (b.length - 1 - last) / sr,
    loopStart: first / sr,
    loopEnd: (last + 1) / sr,
    loopLength: (last + 1 - first) / sr,
  };
  trims.set(file, t);
  return t;
}

function buffer(file: string): Promise<AudioBuffer | null> {
  let p = buffers.get(file);
  if (!p) {
    const ctx = g?.ctx;
    p = !ctx
      ? Promise.resolve(null)
      : fetch(BASE + file)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))
          .then((data) => ctx.decodeAudioData(data))
          .catch(() => null);
    buffers.set(file, p);
  }
  return p;
}

/** Effects and jingles, one by one, when the browser is idle (never competing with the startup work). */
function preload() {
  const files = allFiles(manifest, ["sfx", "sting"]);
  const idle = (fn: () => void) =>
    typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(fn, { timeout: 3000 }) : window.setTimeout(fn, 1200);
  const next = () => {
    const f = files.shift();
    if (!f) return;
    void buffer(f).then(() => idle(next));
  };
  idle(next);
}

// ---- unlocking, visibility ----

/** The sound may play: read the manifest, start the scene's music, load the effects. Once. */
function begin() {
  if (unlocked) return;
  unlocked = true;
  void loadManifest().then(() => {
    applyScene();
    preload();
  });
}

function unlock() {
  lastGestureAt = now();
  const gr = graph();
  if (!gr) return;
  if (soundSettings.get().on && gr.ctx.state !== "running" && document.visibilityState === "visible") void gr.ctx.resume().catch(() => undefined);
  begin();
  if (gr.ctx.state === "running") markStarted();
}

/**
 * On page load, before any press: where the browser lets this page sound at once (the player allowed it, or came
 * from a page of the game), the music starts right away. Elsewhere the context waits, and the first press starts it.
 */
function autostart() {
  if (!soundSettings.get().on || document.visibilityState !== "visible") return;
  const gr = graph();
  if (!gr) return;
  if (gr.ctx.state === "running") {
    begin();
    markStarted();
  } else void gr.ctx.resume().catch(() => undefined);
}

function onVisibility() {
  if (!g || !unlocked) return;
  if (document.visibilityState === "hidden") void g.ctx.suspend().catch(() => undefined);
  else if (soundSettings.get().on) void g.ctx.resume().catch(() => undefined);
}

// ---- music ----

function stopVoice(v: Voice, fade: number) {
  if (!g) return;
  const t = g.ctx.currentTime;
  try {
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + fade);
    v.src.stop(t + fade + 0.05);
  } catch {
    /* already stopped */
  }
}

/** Starts, keeps or cross-fades the music to what the scene and the settings ask for. */
function syncMusic() {
  if (!g || !unlocked || !manifestReady) return;
  const s = soundSettings.get();
  const target = musicTarget({ on: s.on, music: s.music, held: musicHeld, wanted });
  if ((music?.event ?? null) === target) {
    musicToken++; // a track still loading for an earlier scene must not start now
    return;
  }
  const token = ++musicToken;
  if (!target) {
    if (music) stopVoice(music, CROSSFADE_S);
    music = null;
    return;
  }
  const entry = manifest.music[target];
  if (!entry) return;
  const file = pickFile(entry.files, Math.random());
  void buffer(file).then((b) => {
    if (!b || !g || token !== musicToken) return;
    try {
      const trim = trims.get(file) ?? measureTrim(file, b);
      const ctx = g.ctx;
      const t = ctx.currentTime;
      const from = music;
      if (from) stopVoice(from, CROSSFADE_S);
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.loop = entry.loop;
      if (entry.loop) {
        src.loopStart = trim.loopStart;
        src.loopEnd = trim.loopEnd;
      }
      const gain = ctx.createGain();
      const level = effectiveGain(entry.volume, "music", soundSettings.get());
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(level, t + CROSSFADE_S);
      src.connect(gain).connect(g.music);
      src.start(t, trim.loopStart);
      music = { event: target, file, src, gain, volume: entry.volume };
      push(log, { event: target, file, bus: "music", gain: level, rate: 1, at: t, fade: CROSSFADE_S, from: from?.event ?? null });
    } catch {
      /* the game goes on silently */
    }
  });
}

function applyScene() {
  if (!scene) return;
  const pick = musicFor(manifest, scene);
  if (pick !== "keep") wanted = pick;
  syncMusic();
}

/** No scene music while the entry screen is up (its clip has its own sound); effects and jingles still play. */
let musicHeld = false;
export function setMusicHold(held: boolean) {
  if (musicHeld === held) return;
  musicHeld = held;
  syncMusic();
}

/** The scene changed (Layout). Before the first gesture it is only remembered (the manifest is read then). */
export function setMusicScene(id: SceneId) {
  scene = id;
  if (unlocked && manifest !== EMPTY_MANIFEST) applyScene();
}

// ---- one-shots ----

/** The jingles playing now, so a scene that ends before its jingle can fade it out (fadeStings). */
const stings = new Set<{ src: AudioBufferSourceNode; gain: GainNode }>();

function duck(start: number, length: number) {
  if (!g) return;
  const p = g.duck.gain;
  const t = g.ctx.currentTime;
  const end = Math.max(duckEnd, start + length);
  duckEnd = end;
  try {
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.linearRampToValueAtTime(DUCK_LEVEL, Math.max(t, start) + DUCK_DOWN_S);
    p.setValueAtTime(DUCK_LEVEL, end);
    p.linearRampToValueAtTime(1, end + DUCK_RETURN_S);
  } catch {
    /* ignore */
  }
}

/** Plays the first of `names` the manifest has (a single name is the usual case). Silent when it has none. */
export function playSound(names: string | string[], opts: PlayOptions = {}) {
  try {
    const list = typeof names === "string" ? [names] : names;
    if (!unlocked || !g || !soundSettings.get().on) return;
    const asked = now();
    const r = resolveFirst(manifest, list);
    push(emits, { event: r?.name ?? list[0]!, played: !!r, at: g.ctx.currentTime, wall: asked, rate: opts.rate, delayMs: opts.delayMs });
    if (!DOES_NOT_CLAIM.has(list[0]!)) {
      gate.claim();
      lastClaimAt = asked;
    }
    if (!r || r.group === "music") return;
    const group = r.group;
    const file = pickFile(r.files, Math.random());
    void buffer(file).then((b) => {
      if (!b || !g || !soundSettings.get().on) return;
      if (now() - asked > LATE_MS[group] + (opts.delayMs ?? 0)) return;
      try {
        const ctx = g.ctx;
        const wait = Math.max(0, (opts.delayMs ?? 0) - (now() - asked)) / 1000;
        const at = ctx.currentTime + wait;
        const rate = (opts.rate ?? 1) * (group === "sfx" && opts.vary !== false ? varied(1, Math.random()) : 1);
        const src = ctx.createBufferSource();
        src.buffer = b;
        src.playbackRate.value = rate;
        const gain = ctx.createGain();
        const level = effectiveGain(r.volume, "effects", soundSettings.get());
        gain.gain.value = level;
        src.connect(gain).connect(g.effects);
        src.start(at);
        if (group === "sting") {
          const shot = { src, gain };
          stings.add(shot);
          src.onended = () => stings.delete(shot);
        }
        if (r.duck) duck(at, b.duration / rate);
        push(log, { event: r.name, file, bus: "effects", gain: level, rate, at });
      } catch {
        /* the game goes on silently */
      }
    });
  } catch {
    /* never break the game */
  }
}

/**
 * Resolves once sounds.json has been read. Reading it makes no sound, so it may happen before the first press: a
 * sound asked for by that very press (the entry screen's jingle) then finds its file.
 */
export function soundReady(): Promise<void> {
  return typeof window === "undefined" ? Promise.resolve() : loadManifest();
}

/** Reads sounds.json and decodes the first of `names` it has, before any press (nothing is played). */
export function warmSound(names: readonly string[]) {
  void soundReady().then(() => {
    const r = resolveFirst(manifest, [...names]);
    if (!r || r.group === "music" || !g) return;
    for (const f of r.files) void buffer(f);
  });
}

/**
 * Fades out the jingles still playing and lets the music come back: for a scene that the player leaves before its
 * jingle is over (the evolution reveal before the battle), so the jingle does not run on over the next scene.
 */
export function fadeStings(ms = 350) {
  try {
    if (!g || !stings.size) return;
    const t = g.ctx.currentTime;
    const end = t + ms / 1000;
    for (const s of stings) {
      s.gain.gain.cancelScheduledValues(t);
      s.gain.gain.setValueAtTime(s.gain.gain.value, t);
      s.gain.gain.linearRampToValueAtTime(0, end);
      s.src.stop(end + 0.02);
    }
    stings.clear();
    if (duckEnd > end) {
      duckEnd = end;
      const p = g.duck.gain;
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
      p.linearRampToValueAtTime(1, end + DUCK_RETURN_S);
    }
    push(emits, { event: "fade-stings", played: true, at: t, wall: now() });
  } catch {
    /* never break the game */
  }
}

/** Village buildings and big primary buttons: a soft tick when the pointer moves onto one (throttled). */
export function playHover() {
  const t = now();
  if (t - lastHoverAt < HOVER_EVERY_MS) return;
  lastHoverAt = t;
  playSound("ui-hover");
}

/** Errors (an error box, a wallet toast): at most one sound per moment, however many places show it. */
export function playError() {
  const t = now();
  if (t - lastErrorAt < ERROR_EVERY_MS) return;
  lastErrorAt = t;
  playSound("error");
}

// ---- clicks and page changes ----

const gate = new ClickGate(
  () => {
    lastClickAt = now();
    playSound("ui-click");
  },
  (fn, ms) => window.setTimeout(fn, ms),
);

function describe(el: Element) {
  return {
    tag: el.tagName,
    classes: [...el.classList],
    role: el.getAttribute("role"),
    type: el.getAttribute("type"),
    disabled: (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true",
    href: el.getAttribute("href"),
    target: el.getAttribute("target"),
  };
}

function onClick(e: MouseEvent) {
  if (!unlocked || !soundSettings.get().on) return;
  const el = (e.target as Element | null)?.closest?.(CLICK_SELECTOR);
  if (!el || el.closest("[data-sound-off]")) return;
  const kind = clickKind(describe(el));
  if (kind === "click") gate.click(CLICK_WAIT_MS);
  else if (kind === "route") gate.click(ROUTE_WAIT_MS);
}

function onPointerOver(e: PointerEvent) {
  if (e.pointerType !== "mouse") return;
  const big = (e.target as Element | null)?.closest?.("button.primary.big, a.button.primary.big");
  if (!big || (e.relatedTarget instanceof Node && big.contains(e.relatedTarget))) return;
  if ((big as HTMLButtonElement).disabled) return;
  playHover();
}

/**
 * A page change the player made (a link, a building): back to the village, into a place, a step inside one. A page
 * change the game made by itself (after a transaction) is silent, and so is one whose click already sounded.
 */
export function routeChanged(from: SceneId, to: SceneId) {
  const t = now();
  const waiting = gate.waiting;
  if (!waiting && (t - lastGestureAt > 1000 || t - lastClaimAt < 300)) return;
  if (!waiting && t - lastClickAt < 300) return;
  playSound(routeSound(from, to));
}

let installed = false;
/** Called once by the shell: gesture unlock, the delegated click, the hover of big buttons, the tab's visibility. */
export function installSound() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // every event a browser counts as the player's press (mouse down, key down, the end of a touch)
  for (const type of ["pointerdown", "mousedown", "keydown", "touchend", "pointerup"] as const) window.addEventListener(type, unlock, { capture: true, passive: true });
  // capture: the click is registered before React's handlers run, so a specific sound they start can replace it
  window.addEventListener("click", onClick, { capture: true, passive: true });
  window.addEventListener("pointerover", onPointerOver, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  soundSettings.subscribe(applySettings);
  exposeDebug();
  autostart();
}

let prevSettings = soundSettings.get();
function applySettings() {
  const s = soundSettings.get();
  const p = prevSettings;
  prevSettings = s;
  if (!g) return;
  const t = g.ctx.currentTime;
  try {
    if (s.on !== p.on) {
      g.master.gain.cancelScheduledValues(t);
      g.master.gain.setValueAtTime(g.master.gain.value, t);
      g.master.gain.linearRampToValueAtTime(s.on ? 1 : 0, t + 0.08);
      if (s.on) {
        if (document.visibilityState === "visible") void g.ctx.resume().catch(() => undefined);
      } else {
        // silent first, then asleep (no CPU while the sound is off)
        window.setTimeout(() => {
          if (g && !soundSettings.get().on) void g.ctx.suspend().catch(() => undefined);
        }, 200);
      }
    }
    if (s.music !== p.music) {
      g.music.gain.cancelScheduledValues(t);
      g.music.gain.setValueAtTime(g.music.gain.value, t);
      g.music.gain.linearRampToValueAtTime(s.music ? 1 : 0, t + 0.3);
    }
    if (music && s.musicLevel !== p.musicLevel) music.gain.gain.setTargetAtTime(effectiveGain(music.volume, "music", s), t, 0.05);
  } catch {
    /* ignore */
  }
  syncMusic();
}

// ---- measurement (dev server, or ?sounddebug) ----

function rms(): number {
  if (!g) return 0;
  const a = new Float32Array(g.analyser.fftSize);
  g.analyser.getFloatTimeDomainData(a);
  let sum = 0;
  for (const x of a) sum += x * x;
  return Math.sqrt(sum / a.length);
}

function exposeDebug() {
  const on = import.meta.env.DEV || /[?&]sounddebug\b/.test(window.location.search);
  if (!on) return;
  (window as unknown as { __imagoSound: unknown }).__imagoSound = {
    state: () => ({
      context: g ? g.ctx.state : "none",
      time: g?.ctx.currentTime ?? 0,
      unlocked,
      failed,
      settings: soundSettings.get(),
      scene,
      wanted,
      held: musicHeld,
      music: music ? { event: music.event, file: music.file, gain: music.gain.gain.value } : null,
      duck: g?.duck.gain.value ?? 1,
      master: g?.master.gain.value ?? 0,
      musicBus: g?.music.gain.value ?? 0,
      buffers: [...buffers.keys()],
    }),
    log,
    emits,
    trims: () => [...trims.values()],
    rms,
    clear: () => {
      log.length = 0;
      emits.length = 0;
    },
    /** Decodes a music file now and returns its loop trim (measurement only). */
    measure: async (file: string) => {
      const b = await buffer(file);
      return b ? (trims.get(file) ?? measureTrim(file, b)) : null;
    },
  };
}
