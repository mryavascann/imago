// The in-engine intro of the entry screen, as pure functions of time: the Embermoth flies in over the village carrying
// an egg, sinks a little under its weight and lets go, then pops up and leaves; the egg falls (constant gravity), lands
// with a squash, a small rebound and a dust puff, wobbles and cracks through the four drawn egg frames, and sparkles.
// Then the button. Everything is in screen pixels of the entry screen (introLayout), so the motion and the layout
// (name, egg, button, disclaimer) share one source; EntryScreen.tsx writes each frame's transforms to the DOM.

import { disclaimerLines, programLines } from "./disclaimer";

/** The beats (ms from the start of the intro). */
export const BEAT = {
  /** The flyer starts coming in. */
  enter: 120,
  /** It is over the spot (decelerating), and sinks a little under the egg's weight (the anticipation). */
  arrive: 880,
  /** It lets go. */
  release: 1060,
  /** The egg hits the ground. */
  land: 1530,
  /** The cracks (each after a wobble). */
  crack2: 2010,
  crack3: 2240,
  crack4: 2470,
  /** The button. */
  ready: 2920,
} as const;

const WOBBLE_MS = 170;
const FLY_OUT_MS = 700;

export type EggStage = 1 | 2 | 3 | 4;

export function eggStageAt(t: number): EggStage {
  if (t >= BEAT.crack4) return 4;
  if (t >= BEAT.crack3) return 3;
  if (t >= BEAT.crack2) return 2;
  return 1;
}

export type IntroLayout = {
  w: number;
  h: number;
  /** The game's name: top edge, font size and the bottom of its ink (stroke and shadow included). */
  title: { top: number; size: number; bottom: number };
  /** Where the egg lands (centre x, foot y) and its drawn height. */
  egg: { x: number; foot: number; h: number };
  /** The button's centre y and its size. */
  button: { y: number; h: number; w: number };
  /** The disclaimer line(s), with the program line over them when `programInFoot`. */
  foot: { top: number; h: number };
  /** The program line sits over the disclaimer (landscape); else in the top corner under the way in (portrait). */
  programInFoot: boolean;
  /** The flyer's drawn box (the 640x512 creature frame) and its flight line (centre y). */
  flyer: { w: number; h: number; sky: number };
  /** How far the egg drifts forward while it falls. */
  drift: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The entry screen's layout for a screen of w x h CSS pixels (the overlay covers the whole window). */
export function introLayout(w: number, h: number): IntroLayout {
  const portrait = h > w;
  const pad = Math.max(10, h * 0.02);
  // the program line (10 px capitals, 13 px a line) over the disclaimer (12 px text, 1.25 line height): as many lines
  // as each takes at 92 % of the width. On a portrait screen the bottom has no line to spare (the clip's button and
  // name sit right above the disclaimer): the program line goes to the top corner, under the way in.
  const programInFoot = !portrait;
  const footH = (programInFoot ? programLines(w) * 13 : 0) + disclaimerLines(w) * 15;
  const foot = { top: h - pad - footH, h: footH };
  const button = { h: 58, w: Math.min(330, w - 48), y: foot.top - Math.max(14, h * 0.045) - 29 };
  const size = clamp(portrait ? Math.min(w * 0.2, h * 0.11) : Math.min(w * 0.11, h * 0.15), 44, 132);
  const top = pad + h * 0.03;
  // the drawn name is 1.3em tall (entry.css .entry-title .wordmark)
  const title = { top, size, bottom: top + size * 1.3 };
  const gap = Math.max(12, h * 0.03);
  const buttonTop = button.y - button.h / 2;
  const room = buttonTop - gap - (title.bottom + gap);
  const eggH = Math.round(Math.min(room * 0.75, w * (portrait ? 0.5 : 0.4), h * 0.32, 300));
  const egg = { x: w / 2, foot: buttonTop - gap, h: eggH };
  const fw = clamp(eggH * 1.6, 120, 440);
  return { w, h, title, egg, button, foot, programInFoot, flyer: { w: fw, h: fw * 0.8, sky: top + size * 0.55 }, drift: w * 0.03 };
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const easeOutCubic = (p: number) => 1 - (1 - p) ** 3;
const easeInCubic = (p: number) => p ** 3;
const easeOutQuad = (p: number) => 1 - (1 - p) ** 2;
const easeInOutSine = (p: number) => -(Math.cos(Math.PI * p) - 1) / 2;
const easeOutBack = (p: number) => 1 + 2.4 * (p - 1) ** 3 + 1.4 * (p - 1) ** 2;
const unit = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);

export type IntroFrame = {
  /** The flyer's centre, tilt (deg), wing-beat stretch and which idle frame (0-2) shows. */
  flyer: { x: number; y: number; rot: number; flap: number; frame: number; visible: boolean };
  /** The egg's foot point, tilt about its base, squash and stretch, and drawn stage. */
  egg: { x: number; foot: number; rot: number; sx: number; sy: number; stage: EggStage; carried: boolean };
  /** The ground shadow under the landing spot. */
  shadow: { scale: number; opacity: number };
  /** Dust puff frame (1-3, 0 = none). */
  dust: { frame: number; opacity: number; scale: number };
  /** Sparkle frame (1-4, 0 = none), plus three small twinkles around the egg (scale 0-1 each). */
  sparkle: { frame: number; opacity: number; scale: number; twinkles: [number, number, number] };
  /** The whole scene's jolt on the landing (px). */
  shake: { x: number; y: number };
};

/** The flyer's flight (without the wing-beat bob). */
function flight(t: number, L: IntroLayout) {
  const startX = -L.flyer.w * 0.75;
  const endX = L.w + L.flyer.w * 0.75;
  const holdX = L.egg.x - L.drift;
  const approachX = holdX - L.w * 0.025;
  const dip = L.h * 0.025;
  const sky = L.flyer.sky;
  if (t <= BEAT.arrive) {
    const e = easeOutCubic(unit(t, BEAT.enter, BEAT.arrive));
    // comes in fast and nose down, leans back to brake
    return { x: lerp(startX, approachX, e), y: sky - L.h * 0.05 * (1 - e), rot: lerp(10, -8, e) };
  }
  if (t <= BEAT.release) {
    const p = unit(t, BEAT.arrive, BEAT.release);
    // creeps forward and sinks under the egg's weight
    return { x: lerp(approachX, holdX, easeInOutSine(p)), y: sky + dip * Math.sin((p * Math.PI) / 2), rot: lerp(-8, -2, p) };
  }
  const p = unit(t, BEAT.release, BEAT.release + FLY_OUT_MS);
  // relieved of the weight it pops up (overshoot), then speeds away leaning forward
  return { x: lerp(holdX, endX, easeInCubic(p)), y: sky + dip - L.h * 0.09 * easeOutBack(clamp(p * 1.7, 0, 1)), rot: lerp(-12, 12, p) };
}

const bob = (t: number, L: IntroLayout) => Math.sin((t / 1000) * 2 * Math.PI * 3.2) * L.flyer.h * 0.025;
/** How far below the flyer's centre the carried egg's foot hangs (its top tucked into the feet). */
const hang = (L: IntroLayout) => L.flyer.h * 0.36 + L.egg.h * 0.8;

function still(L: IntroLayout): IntroFrame {
  return {
    flyer: { x: L.w + L.flyer.w, y: L.flyer.sky, rot: 0, flap: 1, frame: 0, visible: false },
    egg: { x: L.egg.x, foot: L.egg.foot, rot: 0, sx: 1, sy: 1, stage: 4, carried: false },
    shadow: { scale: 1, opacity: 0.5 },
    dust: { frame: 0, opacity: 0, scale: 1 },
    sparkle: { frame: 0, opacity: 0, scale: 1, twinkles: [0, 0, 0] },
    shake: { x: 0, y: 0 },
  };
}

/** The picture at `t` ms into the intro. `Infinity` (reduced motion) is the still: the cracked egg on its spot. */
export function introFrame(t: number, L: IntroLayout): IntroFrame {
  if (!Number.isFinite(t)) return still(L);
  const out = still(L);

  // the flyer
  const f = flight(t, L);
  const fy = f.y + bob(t, L);
  out.flyer = {
    x: f.x,
    y: fy,
    rot: f.rot,
    flap: 1 + 0.06 * Math.sin((t / 1000) * 2 * Math.PI * 8),
    frame: [0, 1, 2, 1][Math.floor(Math.max(0, t) / 70) % 4]!,
    visible: t < BEAT.release + FLY_OUT_MS,
  };

  // the egg
  const egg = out.egg;
  egg.stage = eggStageAt(t);
  if (t < BEAT.release) {
    // carried: it hangs from the feet and swings against the flyer's lean (a pendulum lagging behind)
    const p = unit(t, BEAT.arrive, BEAT.release);
    Object.assign(egg, { x: f.x, foot: fy + hang(L), rot: -f.rot * 0.7 + 5 * Math.sin(p * Math.PI), sx: 1, sy: 1, carried: true });
    out.shadow = { scale: 0.3, opacity: 0 };
  } else if (t < BEAT.land) {
    // falling: from rest, constant gravity, drifting a little forward, stretching with speed
    const p = unit(t, BEAT.release, BEAT.land);
    const r = flight(BEAT.release, L);
    const from = r.y + bob(BEAT.release, L) + hang(L);
    const r0 = -r.rot * 0.7;
    Object.assign(egg, { x: L.egg.x - L.drift + L.drift * p, foot: lerp(from, L.egg.foot, p * p), rot: lerp(r0, 9, p), sx: 1 - 0.06 * p * p, sy: 1 + 0.1 * p * p, carried: false });
    out.shadow = { scale: 0.3 + 0.7 * p * p, opacity: 0.5 * p * p };
  } else {
    const q = t - BEAT.land;
    let sx = 1;
    let sy = 1;
    let lift = 0;
    let rot = 0;
    if (q < 80) {
      const k = easeOutQuad(q / 80);
      sy = lerp(1.1, 0.72, k);
      sx = lerp(0.94, 1.24, k);
      rot = lerp(9, 0, k);
    } else if (q < 210) {
      const k = easeOutQuad((q - 80) / 130);
      sy = lerp(0.72, 1.1, k);
      sx = lerp(1.24, 0.93, k);
      lift = L.egg.h * 0.07 * Math.sin((k * Math.PI) / 2);
    } else if (q < 380) {
      const k = easeInOutSine((q - 210) / 170);
      sy = lerp(1.1, 1, k);
      sx = lerp(0.93, 1, k);
      lift = L.egg.h * 0.07 * (1 - k * k);
    }
    // a wobble before each crack, a small tick on each, a pop when it breaks open
    for (const c of [BEAT.crack2, BEAT.crack3, BEAT.crack4]) {
      if (t >= c - WOBBLE_MS && t < c) {
        const p = (t - c + WOBBLE_MS) / WOBBLE_MS;
        rot = 4.5 * Math.sin(p * Math.PI * 3) * (1 - 0.3 * p);
      }
      const after = t - c;
      if (c !== BEAT.crack4 && after >= 0 && after < 120) {
        const s = lerp(0.95, 1, easeOutQuad(after / 120));
        sx *= s;
        sy *= s;
      }
    }
    const pop = t - BEAT.crack4;
    if (pop >= 0 && pop < 300) {
      const s = pop < 150 ? lerp(0.86, 1.08, easeOutQuad(pop / 150)) : lerp(1.08, 1, easeInOutSine((pop - 150) / 150));
      sx *= s;
      sy *= s;
    }
    Object.assign(egg, { x: L.egg.x, foot: L.egg.foot - lift, rot, sx, sy, carried: false });
    out.shadow = { scale: sx * (1 - lift / (L.egg.h * 0.5)), opacity: 0.5 };

    // dust: three drawn frames, then it thins out
    out.dust = {
      frame: q < 85 ? 1 : q < 170 ? 2 : 3,
      opacity: q < 300 ? 1 : Math.max(0, 1 - (q - 300) / 200),
      scale: 0.85 + 0.45 * Math.min(1, q / 500),
    };
    // the jolt of the landing
    if (q < 220) {
      const amp = L.h * 0.007 * (1 - q / 220);
      out.shake = { x: Math.round(amp * Math.sin(q * 0.09)) || 0, y: Math.round(amp * 0.6 * Math.sin(q * 0.13 + 1.2)) || 0 };
    }
  }

  // sparkles on the last crack: the drawn flip-book, then three twinkles around the egg
  const s = t - BEAT.crack4;
  if (s >= 0) {
    const tw = (d: number) => {
      const p = unit(s, d, d + 380);
      return p > 0 && p < 1 ? Math.sin(p * Math.PI) : 0;
    };
    out.sparkle = {
      frame: s < 80 ? 1 : s < 160 ? 2 : s < 240 ? 3 : 4,
      opacity: s < 240 ? 1 : Math.max(0, 1 - (s - 240) / 420),
      scale: 0.9 + 0.35 * Math.min(1, s / 660),
      twinkles: [tw(60), tw(150), tw(250)],
    };
  }
  return out;
}
