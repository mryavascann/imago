// The entry screen (components/game/EntryScreen.tsx): browsers play no sound until the player's first press, so a
// fresh load of the village opens on a short intro and an "Enter the village" button; that press starts the sound and
// reveals the village (mounted underneath all along). Pure: when it shows, its states, and which intro plays.
//
// URL switches (read on load, and when the app navigates to `/` with one):
//   ?nointro  skips the entry screen (recording scripts and tools use it)
//   ?intro    forces it, even after it was passed in this page session (to replay it in development)
import { ART_BASE } from "../../config";

const flag = (search: string, name: string) => new URLSearchParams(search).has(name);

/**
 * Whether the entry screen shows: on the village route only (deep links open as they are), once per page session
 * (`passed`: it was already gone through since the page loaded), unless `?nointro`; `?intro` forces it.
 */
export function shouldShowEntry({ pathname, search, passed }: { pathname: string; search: string; passed: boolean }): boolean {
  if (pathname !== "/") return false;
  if (flag(search, "nointro")) return false;
  if (flag(search, "intro")) return true;
  return !passed;
}

/** playing: the intro runs · ready: the button is there · leaving: the village is being revealed · gone. */
export type EntryPhase = "playing" | "ready" | "leaving" | "gone";
/** `still`: the intro shows its last picture (the clip's end still, or the cracked egg) instead of moving. */
export type EntryState = { phase: EntryPhase; still: boolean };
export type EntryEvent =
  /** A press anywhere, or Enter / Space: enters at once, whatever is playing. */
  | { type: "press" }
  /** The in-engine intro reached its button beat. */
  | { type: "introDone" }
  /** The clip played to its end (its last frame holds). */
  | { type: "clipEnded" }
  /** The clip could not play (error, or the browser refused to autoplay it): the end still shows. */
  | { type: "clipFailed" }
  /** The clip took too long: the button shows anyway, the clip runs on. */
  | { type: "timeout" }
  /** The reveal finished. */
  | { type: "left" };

/** The button shows at the latest this long after a clip starts. */
export const CLIP_TIMEOUT_MS = 4000;
/** How long the reveal of the village takes (ms); entry.css matches it. Reduced motion: a plain short fade. */
export const LEAVE_MS = 460;
export const LEAVE_CALM_MS = 200;
/** How long the screen waits for intro.json before it plays the in-engine intro. */
export const MANIFEST_WAIT_MS = 500;

/** Reduced motion (system or the header switch): the last picture and the button at once. */
export function initialEntry(reduced: boolean): EntryState {
  return reduced ? { phase: "ready", still: true } : { phase: "playing", still: false };
}

export function entryStep(s: EntryState, e: EntryEvent): EntryState {
  if (s.phase === "gone") return s;
  if (s.phase === "leaving") return e.type === "left" ? { ...s, phase: "gone" } : s;
  switch (e.type) {
    case "press":
      return { ...s, phase: "leaving" };
    case "introDone":
    case "clipEnded":
    case "timeout":
      return s.phase === "playing" ? { ...s, phase: "ready" } : s;
    case "clipFailed":
      return { phase: "ready", still: true };
    case "left":
      return s;
  }
}

// ---- the clip slot (assets/intro/intro.json, delivered later by the art side) ----

/** A point in the frame, as fractions of its width and height. */
export type FramePoint = [number, number];
export type IntroClip = {
  video: string;
  poster: string | null;
  /** The last picture as a still: shown when the video cannot play, and with reduced motion. */
  end: string;
  /** Centre of the clean zone of the frame where the button goes. */
  button: FramePoint;
  /** Where the egg lies in the frame (nothing may cover it). */
  egg: FramePoint | null;
  /** The clean zone of the frame for the game's name: [left, top, right, bottom]. */
  title: [number, number, number, number] | null;
  /** The frame's size in pixels (known before the video's metadata arrives). */
  size: Size | null;
  /** The clip's length in seconds. */
  seconds: number | null;
};
export type IntroManifest = { landscape: IntroClip | null; portrait: IntroClip | null };

/** A plain file name inside assets/intro/ (no folders up, no absolute paths or other hosts). */
function file(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  if (!/^[\w][\w.\-/]*$/.test(v) || v.includes("..")) return null;
  return v;
}

function point(v: unknown): FramePoint | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [x, y] = v as unknown[];
  if (typeof x !== "number" || typeof y !== "number") return null;
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
  return [x, y];
}

function parseClip(v: unknown): IntroClip | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const video = file(o.video);
  const end = file(o.end);
  const button = point(o.button);
  if (!video || !end || !button) return null;
  return { video, poster: file(o.poster), end, button, egg: point(o.egg), title: zone(o.title), size: frameSize(o.size), seconds: typeof o.seconds === "number" && o.seconds > 0 ? o.seconds : null };
}

function zone(v: unknown): [number, number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === "number" && n >= 0 && n <= 1)) return null;
  const [l, t, r, b] = v as number[];
  return l! < r! && t! < b! ? [l!, t!, r!, b!] : null;
}

function frameSize(v: unknown): Size | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [width, height] = v as unknown[];
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? { width, height } : null;
}

/**
 * How long a clip that has started playing may take before the button shows anyway (CLIP_TIMEOUT_MS at least; a
 * longer clip gets its own length and a little more, never over 8 s). A clip that does not start within
 * CLIP_TIMEOUT_MS counts as failed: the end still shows.
 */
export function clipDeadlineMs(seconds: number | null): number {
  if (!seconds) return CLIP_TIMEOUT_MS;
  return Math.min(8000, Math.max(CLIP_TIMEOUT_MS, Math.round(seconds * 1000 + 400)));
}

/** Reads intro.json; null when nothing usable is in it (the in-engine intro plays then). */
export function parseIntroManifest(raw: unknown): IntroManifest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const m = { landscape: parseClip(o.landscape), portrait: parseClip(o.portrait) };
  return m.landscape || m.portrait ? m : null;
}

export const introUrl = (name: string, base = ART_BASE) => `${base}/intro/${name}`;

export type IntroPick = { kind: "engine" } | { kind: "clip"; orientation: "landscape" | "portrait"; clip: IntroClip };

/** The clip of the screen's orientation, else the other one (cropped to cover), else the in-engine intro. */
export function pickIntro(m: IntroManifest | null, portrait: boolean): IntroPick {
  if (!m) return { kind: "engine" };
  const order = portrait ? (["portrait", "landscape"] as const) : (["landscape", "portrait"] as const);
  for (const orientation of order) {
    const clip = m[orientation];
    if (clip) return { kind: "clip", orientation, clip };
  }
  return { kind: "engine" };
}

type Size = { width: number; height: number };
export type Rect = { left: number; top: number; width: number; height: number };
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The rect a frame is drawn in with object-fit: cover, centred in `box`. */
export function coverRect(frame: Size, box: Rect): Rect {
  const scale = Math.max(box.width / frame.width, box.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  return { left: r3(box.left + (box.width - width) / 2), top: r3(box.top + (box.height - height) / 2), width: r3(width), height: r3(height) };
}

/** `translate(x, y) scale(sx, sy)` with the origin at the top left: moves rect `from` exactly onto rect `to`. */
export function rectTransform(from: Rect, to: Rect): { x: number; y: number; sx: number; sy: number } {
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  return { x: r3(to.left - from.left * sx) || 0, y: r3(to.top - from.top * sy) || 0, sx, sy };
}

/** How far each edge of `b` is from the same edge of `a` (px; positive = right / down). */
export function rectEdges(a: Rect, b: Rect) {
  return { left: r3(b.left - a.left), top: r3(b.top - a.top), right: r3(b.left + b.width - a.left - a.width), bottom: r3(b.top + b.height - a.top - a.height) };
}

/** True when no edge is more than `px` off (the reveal is then a plain cross-fade). */
export function sameRect(a: Rect, b: Rect, px = 2): boolean {
  return Object.values(rectEdges(a, b)).every((d) => Math.abs(d) <= px);
}

/**
 * The name and the button on the clip: the name fitted into the clip's title zone (mapped through object-fit: cover)
 * and the button at its clean zone, kept inside the screen. The button moves up if it would touch the disclaimer
 * (`footTop`); the name's box then ends above the button, or, if too little of it would be left, moves up whole.
 */
export function clipLayout(
  clip: { title: [number, number, number, number] | null; button: FramePoint },
  frame: Size,
  view: Size,
  button: Size,
  footTop: number,
): { title: Rect; fontSize: number; button: { x: number; y: number } } {
  const b = clipButtonAt(clip.button, frame, view, button, 12);
  const btn = { x: b.x, y: Math.min(b.y, r3(footTop - 8 - button.height / 2)) };
  const [l, t, r, bt] = clip.title ?? [0.2, 0.06, 0.8, 0.2];
  const a = coverPoint([l, t], frame, view);
  const z = coverPoint([r, bt], frame, view);
  const m = 8;
  const left = Math.max(m, a.x);
  const right = Math.min(view.width - m, z.x);
  let top = Math.max(m, a.y);
  let bottom = Math.min(view.height - m, z.y);
  const height = bottom - top;
  const limit = btn.y - button.height / 2 - 4;
  if (bottom > limit) {
    if (limit - top >= height * 0.8) bottom = limit;
    else {
      // short screens: the name moves up just above the button, a little smaller (so it stays off the buildings)
      bottom = limit;
      top = Math.max(m, limit - height * 0.8);
    }
  }
  const title = { left: r3(left), top: r3(top), width: r3(right - left), height: r3(bottom - top) };
  const fontSize = Math.floor(Math.min(title.height * 0.85, title.width / 2.75, 150) * 10) / 10;
  return { title, fontSize, button: btn };
}

/** Where a point of the frame lands on screen when the frame is drawn with object-fit: cover, centred. */
export function coverPoint([fx, fy]: FramePoint, frame: Size, view: Size): { x: number; y: number } {
  const scale = Math.max(view.width / frame.width, view.height / frame.height);
  const x = (view.width - frame.width * scale) / 2 + fx * frame.width * scale;
  const y = (view.height - frame.height * scale) / 2 + fy * frame.height * scale;
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}

/** The button's centre on screen: the clip's clean zone, pulled back inside the screen (with a margin) if cropped. */
export function clipButtonAt(at: FramePoint, frame: Size, view: Size, button: Size, margin: number): { x: number; y: number } {
  const p = coverPoint(at, frame, view);
  const fit = (v: number, half: number, size: number) => (size - 2 * margin < 2 * half ? size / 2 : Math.min(size - margin - half, Math.max(margin + half, v)));
  return { x: fit(p.x, button.width / 2, view.width), y: fit(p.y, button.height / 2, view.height) };
}
