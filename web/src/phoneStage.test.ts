// The battle stage on a phone held upright (shell.css, warmup.css): the stage's height comes from CSS alone
// (clamp of the room the words under it need), so this reads the rules themselves and plays them out on the screens
// that matter, Android Chrome with its bars (about 360 x 605 of page) included. The real pages were measured in a
// browser at the same sizes; this keeps the numbers from drifting apart again.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
const shell = css("shell.css");
const warmup = css("warmup.css");

/** The header's height on a phone (shell.css: max-width 480px). */
const HEADER = Number(/@media \(max-width: 480px\) \{\s*:root \{ --header-h: (\d+)px; \}/.exec(shell)?.[1]);

function stageRule(done: boolean): { top: number; under: number; min: number; max: number } {
  const base = /\.scene-mode\.stage-card \{ --top: (\d+)px; --under: (\d+)px; --sh: clamp\(([\d.]+)cqw, 100cqh - var\(--top\) - var\(--under\), ([\d.]+)cqw\); \}/.exec(shell);
  if (!base) throw new Error("the stage's height rule is missing from shell.css");
  const end = /\.scene-mode\.stage-card\.is-done \{ --top: (\d+)px; --under: (\d+)px; \}/.exec(shell);
  if (!end) throw new Error("the finished battle's rule is missing from shell.css");
  const [top, under] = done ? [Number(end[1]), Number(end[2])] : [Number(base[1]), Number(base[2])];
  return { top, under, min: Number(base[3]) / 100, max: Number(base[4]) / 100 };
}

/** Plays the clamp out: the stage's height and the room left under it, for a page of w x h CSS px. */
function layout(w: number, h: number, done = false) {
  const r = stageRule(done);
  const scene = h - HEADER;
  const stage = Math.min(Math.max(r.min * w, scene - r.top - r.under), r.max * w);
  return { stage, room: scene - r.top - stage, scene };
}

// Android Chrome with and without its bars, the phones the game was checked on, and the narrowest
const PHONES: [number, number][] = [
  [360, 560],
  [360, 605],
  [360, 661],
  [375, 667],
  [393, 720],
  [412, 780],
  [412, 915],
  [320, 568],
];

describe("the battle stage on a phone held upright", () => {
  it("reads the header's phone height", () => {
    expect(HEADER).toBe(56);
  });

  it("the warm-up keeps a room under the stage for the steps, their labels and times, and the waiting line", () => {
    // measured: the panel with five sockets, labels, seconds and a two-line waiting line is 131-143 px with its frame
    for (const [w, h] of PHONES) {
      const { stage, room } = layout(w, h);
      expect(room, `${w}x${h}`).toBeGreaterThanOrEqual(150);
      // never lower than the 16:9 action itself (both creatures and their plates)
      expect(stage, `${w}x${h}`).toBeGreaterThanOrEqual(w * 0.5625);
    }
  });

  it("at 360 x 605 (the owner's phone) the stage keeps most of a square, the room under it its 176 px", () => {
    const { stage, room } = layout(360, 605);
    expect(stage).toBeGreaterThan(300);
    expect(room).toBe(176);
  });

  it("a finished battle lowers the stage so the result, Continue, the report and Replay fit under it", () => {
    for (const [w, h] of PHONES.filter(([, h]) => h >= 600)) {
      const { room } = layout(w, h, true);
      // measured: the result panel at 360 x 605 is 303 px with its margins
      expect(room, `${w}x${h}`).toBeGreaterThanOrEqual(305);
    }
  });

  it("the waiting panel lives in that room: centred in it, never taller, its strip at most 44 px tall", () => {
    expect(warmup).toMatch(/\.warm-panel \{ --room: calc\(100cqh - var\(--top\) - var\(--sh\)\);[^}]*max-height: calc\(var\(--room\) - 0\.6rem\);/);
    expect(warmup).toMatch(/\.warm-panel \.steps-strip \{ width: min\(calc\(100% - 2 \* var\(--side\)\), calc\(44px \* var\(--ratio, 6\)\)\);/);
  });

  it("the stage card draws no frame of its own on a phone (it showed as an empty cream panel over the stage)", () => {
    expect(shell).toMatch(/\.scene-mode\.stage-card, \.skin \.stage-card\.scene-mode \{[^}]*background: none;/);
  });
});
