import { describe, expect, it } from "vitest";
import {
  CLIP_TIMEOUT_MS,
  clipButtonAt,
  clipDeadlineMs,
  clipLayout,
  coverPoint,
  coverRect,
  rectEdges,
  rectTransform,
  sameRect,
  entryStep,
  initialEntry,
  introUrl,
  parseIntroManifest,
  pickIntro,
  shouldShowEntry,
  type EntryState,
} from "./entry";

const clip = (over: Record<string, unknown> = {}) => ({
  video: "intro-landscape.mp4",
  poster: "intro-landscape-poster.jpg",
  end: "intro-landscape-end.jpg",
  button: [0.5, 0.82],
  egg: [0.5, 0.6],
  ...over,
});

describe("when the entry screen shows", () => {
  it("on a fresh load of the village only", () => {
    expect(shouldShowEntry({ pathname: "/", search: "", passed: false })).toBe(true);
    for (const pathname of ["/how-to-play", "/card/22", "/watch", "/dev/art", "/nest", "/nowhere"]) expect(shouldShowEntry({ pathname, search: "", passed: false }), pathname).toBe(false);
  });

  it("not again once it was passed in this page session", () => {
    expect(shouldShowEntry({ pathname: "/", search: "", passed: true })).toBe(false);
  });

  it("?nointro skips it (recording scripts), ?intro forces it even after it was passed", () => {
    expect(shouldShowEntry({ pathname: "/", search: "?nointro", passed: false })).toBe(false);
    expect(shouldShowEntry({ pathname: "/", search: "?sounddebug&nointro", passed: false })).toBe(false);
    expect(shouldShowEntry({ pathname: "/", search: "?intro", passed: true })).toBe(true);
    expect(shouldShowEntry({ pathname: "/", search: "?intro=1&x", passed: true })).toBe(true);
    // the village only: a forced intro on another route has nothing to reveal
    expect(shouldShowEntry({ pathname: "/how-to-play", search: "?intro", passed: false })).toBe(false);
    // ?nointro wins over ?intro
    expect(shouldShowEntry({ pathname: "/", search: "?intro&nointro", passed: false })).toBe(false);
    // a name that merely starts the same is not the switch
    expect(shouldShowEntry({ pathname: "/", search: "?introduction", passed: true })).toBe(false);
  });
});

describe("the entry state machine", () => {
  const run = (s: EntryState, ...events: Parameters<typeof entryStep>[1][]) => events.reduce(entryStep, s);

  it("starts playing; with reduced motion it starts ready on the still", () => {
    expect(initialEntry(false)).toEqual({ phase: "playing", still: false });
    expect(initialEntry(true)).toEqual({ phase: "ready", still: true });
  });

  it("in-engine intro: playing -> ready when the intro is done -> leaving on a press -> gone", () => {
    const s = initialEntry(false);
    expect(run(s, { type: "introDone" })).toEqual({ phase: "ready", still: false });
    expect(run(s, { type: "introDone" }, { type: "press" })).toEqual({ phase: "leaving", still: false });
    expect(run(s, { type: "introDone" }, { type: "press" }, { type: "left" })).toEqual({ phase: "gone", still: false });
  });

  it("a press at any time enters at once (a returning player skips the intro); later presses change nothing", () => {
    expect(run(initialEntry(false), { type: "press" }).phase).toBe("leaving");
    expect(run(initialEntry(true), { type: "press" }).phase).toBe("leaving");
    const leaving = run(initialEntry(false), { type: "press" });
    expect(run(leaving, { type: "press" })).toEqual(leaving);
    expect(run(leaving, { type: "introDone" }, { type: "clipEnded" }, { type: "timeout" }, { type: "clipFailed" })).toEqual(leaving);
    const gone = run(leaving, { type: "left" });
    expect(run(gone, { type: "press" }, { type: "left" })).toEqual(gone);
  });

  it("the clip: ended -> ready on its last frame; failed or blocked -> ready on the end still; timeout -> ready, the clip runs on", () => {
    const s = initialEntry(false);
    expect(run(s, { type: "clipEnded" })).toEqual({ phase: "ready", still: false });
    expect(run(s, { type: "clipFailed" })).toEqual({ phase: "ready", still: true });
    expect(run(s, { type: "timeout" })).toEqual({ phase: "ready", still: false });
    // the clip ends after the timeout showed the button: still ready, no still
    expect(run(s, { type: "timeout" }, { type: "clipEnded" })).toEqual({ phase: "ready", still: false });
    // an error after the button came: the end still replaces the broken video
    expect(run(s, { type: "timeout" }, { type: "clipFailed" })).toEqual({ phase: "ready", still: true });
    expect(CLIP_TIMEOUT_MS).toBe(4000);
  });

  it("\"left\" only finishes a leaving screen", () => {
    expect(run(initialEntry(false), { type: "left" })).toEqual(initialEntry(false));
  });
});

describe("the clip manifest (assets/intro/intro.json)", () => {
  it("reads both orientations", () => {
    const m = parseIntroManifest({ landscape: clip(), portrait: clip({ video: "intro-portrait.mp4", button: [0.5, 0.9], egg: undefined, poster: undefined }) });
    expect(m).toEqual({
      landscape: { video: "intro-landscape.mp4", poster: "intro-landscape-poster.jpg", end: "intro-landscape-end.jpg", button: [0.5, 0.82], egg: [0.5, 0.6], title: null, size: null, seconds: null },
      portrait: { video: "intro-portrait.mp4", poster: null, end: "intro-landscape-end.jpg", button: [0.5, 0.9], egg: null, title: null, size: null, seconds: null },
    });
  });

  it("drops an entry with a missing or bad field, and the whole manifest when nothing usable is left", () => {
    expect(parseIntroManifest({ landscape: clip({ video: "" }), portrait: clip() })!.landscape).toBeNull();
    expect(parseIntroManifest({ landscape: clip({ end: 3 }) })).toBeNull();
    expect(parseIntroManifest({ landscape: clip({ button: [0.5] }) })).toBeNull();
    expect(parseIntroManifest({ landscape: clip({ button: [0.5, 1.4] }) })).toBeNull();
    expect(parseIntroManifest({ landscape: clip({ button: ["a", 0.2] }) })).toBeNull();
    expect(parseIntroManifest({ landscape: clip({ video: "../.env" }) })).toBeNull();
    expect(parseIntroManifest({ landscape: clip({ video: "https://elsewhere.example/x.mp4" }) })).toBeNull();
    expect(parseIntroManifest({ landscape: clip({ video: "/abs.mp4" }) })).toBeNull();
    // a bad optional field is dropped, the clip stays
    expect(parseIntroManifest({ landscape: clip({ egg: [2, 2], poster: 7 }) })!.landscape).toMatchObject({ egg: null, poster: null });
    for (const raw of [null, undefined, "x", 3, [], {}, { landscape: "x" }, "<!doctype html>"]) expect(parseIntroManifest(raw), JSON.stringify(raw)).toBeNull();
  });

  it("serves the files from the art base", () => {
    expect(introUrl("intro-landscape.mp4")).toBe("/art/intro/intro-landscape.mp4");
  });
});

describe("which intro plays", () => {
  const both = parseIntroManifest({ landscape: clip(), portrait: clip({ video: "intro-portrait.mp4" }) });
  const onlyLandscape = parseIntroManifest({ landscape: clip() });
  const onlyPortrait = parseIntroManifest({ portrait: clip({ video: "intro-portrait.mp4" }) });

  it("the in-engine intro while there is no manifest (missing, HTML from the dev server, malformed)", () => {
    expect(pickIntro(null, false)).toEqual({ kind: "engine" });
    expect(pickIntro(null, true)).toEqual({ kind: "engine" });
    expect(pickIntro(parseIntroManifest("<html>"), false)).toEqual({ kind: "engine" });
  });

  it("the clip of the screen's orientation (portrait phones the portrait one)", () => {
    expect(pickIntro(both, false)).toMatchObject({ kind: "clip", orientation: "landscape", clip: { video: "intro-landscape.mp4" } });
    expect(pickIntro(both, true)).toMatchObject({ kind: "clip", orientation: "portrait", clip: { video: "intro-portrait.mp4" } });
  });

  it("the other orientation's clip (cropped to cover) when only one is delivered", () => {
    expect(pickIntro(onlyLandscape, true)).toMatchObject({ kind: "clip", orientation: "landscape" });
    expect(pickIntro(onlyPortrait, false)).toMatchObject({ kind: "clip", orientation: "portrait" });
  });
});

describe("the clip's title zone and frame size", () => {
  it("reads `title` ([left, top, right, bottom]) and `size`, and drops them when broken", () => {
    const m = parseIntroManifest({ landscape: clip({ title: [0.3, 0.43, 0.7, 0.58], size: [1920, 1080] }) })!;
    expect(m.landscape).toMatchObject({ title: [0.3, 0.43, 0.7, 0.58], size: { width: 1920, height: 1080 } });
    for (const title of [[0.7, 0.43, 0.3, 0.58], [0.3, 0.43, 0.7], [0, 0, 1, 1.2], "x"]) expect(parseIntroManifest({ landscape: clip({ title }) })!.landscape!.title, JSON.stringify(title)).toBeNull();
    for (const size of [[0, 1080], [1920], "1920x1080", [-1, 5]]) expect(parseIntroManifest({ landscape: clip({ size }) })!.landscape!.size, JSON.stringify(size)).toBeNull();
  });

  it("waits for a clip that has started playing until it is over, at least CLIP_TIMEOUT_MS", () => {
    expect(clipDeadlineMs(3.83)).toBe(4230);
    expect(clipDeadlineMs(1.5)).toBe(CLIP_TIMEOUT_MS);
    expect(clipDeadlineMs(null)).toBe(CLIP_TIMEOUT_MS);
    expect(clipDeadlineMs(60)).toBe(8000);
  });
});

describe("rectangles for the reveal", () => {
  it("the drawn rect of a frame with object-fit: cover in a box", () => {
    expect(coverRect({ width: 1920, height: 1080 }, { left: 0, top: 0, width: 1280, height: 720 })).toEqual({ left: 0, top: 0, width: 1280, height: 720 });
    const r = coverRect({ width: 1920, height: 1080 }, { left: 0, top: 0, width: 1024, height: 768 });
    expect(r.height).toBeCloseTo(768);
    expect(r.width).toBeCloseTo(1365.333, 2);
    expect(r.left).toBeCloseTo(-170.667, 2);
    expect(r.top).toBeCloseTo(0);
    // a box with an offset: centred in it
    const p = coverRect({ width: 1080, height: 1920 }, { left: 10, top: 64, width: 360, height: 576 });
    expect(p.width).toBeCloseTo(360);
    expect(p.height).toBeCloseTo(640);
    expect(p.top).toBeCloseTo(64 - 32);
    expect(p.left).toBeCloseTo(10);
  });

  it("the transform (origin top left) that moves one rect onto another", () => {
    const from = { left: -170, top: 0, width: 1366, height: 768 };
    const to = { left: 0, top: 64, width: 1024, height: 576 };
    const t = rectTransform(from, to);
    const map = (x: number, y: number) => [x * t.sx + t.x, y * t.sy + t.y];
    expect(map(from.left, from.top)[0]).toBeCloseTo(to.left);
    expect(map(from.left, from.top)[1]).toBeCloseTo(to.top);
    expect(map(from.left + from.width, from.top + from.height)[0]).toBeCloseTo(to.left + to.width);
    expect(map(from.left + from.width, from.top + from.height)[1]).toBeCloseTo(to.top + to.height);
    expect(rectTransform(to, to)).toEqual({ x: 0, y: 0, sx: 1, sy: 1 });
  });

  it("calls two rects the same when no edge is more than a couple of pixels off", () => {
    const a = { left: 0, top: 64, width: 1024, height: 576 };
    expect(sameRect(a, { left: 1, top: 63, width: 1023.5, height: 577 })).toBe(true);
    expect(sameRect(a, { left: 0, top: 70, width: 1024, height: 576 })).toBe(false);
    expect(rectEdges(a, { left: 1, top: 60, width: 1024, height: 580 })).toEqual({ left: 1, top: -4, right: 1, bottom: 0 });
  });
});

describe("the name and the button on the clip", () => {
  const land = { title: [0.3, 0.43, 0.7, 0.58] as [number, number, number, number], button: [0.5, 0.905] as [number, number], egg: [0.511, 0.662] as [number, number] };
  const port = { title: [0.12, 0.8, 0.88, 0.87] as [number, number, number, number], button: [0.5, 0.905] as [number, number], egg: [0.276, 0.43] as [number, number] };
  const cases = [
    [1280, 720, land, { width: 1920, height: 1080 }],
    [1024, 768, land, { width: 1920, height: 1080 }],
    [375, 812, port, { width: 1080, height: 1920 }],
    [360, 640, port, { width: 1080, height: 1920 }],
  ] as const;
  for (const [w, h, c, frame] of cases) {
    it(`${w}x${h}: name in the title zone, button at its spot, both clear of each other, the egg and the disclaimer`, () => {
      const footTop = h - Math.max(10, h * 0.02) - 16;
      const L = clipLayout(c, frame, { width: w, height: h }, { width: Math.min(330, w - 48), height: 58 }, footTop);
      const t = L.title;
      const bTop = L.button.y - 29;
      const bBottom = L.button.y + 29;
      // inside the screen
      expect(t.left).toBeGreaterThanOrEqual(0);
      expect(t.left + t.width).toBeLessThanOrEqual(w);
      expect(t.top).toBeGreaterThanOrEqual(0);
      // apart: name above the button, button above the disclaimer
      expect(t.top + t.height).toBeLessThanOrEqual(bTop);
      expect(bBottom).toBeLessThanOrEqual(footTop - 4);
      // the name fits its box and is a real title
      expect(L.fontSize * 2.75).toBeLessThanOrEqual(t.width + 0.5);
      expect(L.fontSize).toBeLessThanOrEqual(t.height);
      expect(L.fontSize).toBeGreaterThanOrEqual(30);
      // the egg is not under the name or the button
      const egg = coverPoint(c.egg, frame, { width: w, height: h });
      const inside = (x: number, y: number, r: { left: number; top: number; width: number; height: number }) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
      expect(inside(egg.x, egg.y, t)).toBe(false);
      expect(Math.abs(egg.y - L.button.y)).toBeGreaterThan(29);
    });
  }

  it("keeps the clip's own spots when nothing is in the way", () => {
    const L = clipLayout(land, { width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 330, height: 58 }, 689.6);
    expect(L.button).toEqual({ x: 640, y: 651.6 });
    expect(L.title).toEqual({ left: 384, top: 309.6, width: 512, height: 108 });
  });
});

describe("the button on the clip", () => {
  it("maps a point of the frame through object-fit: cover", () => {
    // same aspect: plain scaling
    expect(coverPoint([0.5, 0.82], { width: 1920, height: 1080 }, { width: 1280, height: 720 })).toEqual({ x: 640, y: 590.4 });
    // 16:9 frame on a 4:3 screen: the sides are cropped, the height fills
    const p = coverPoint([0.25, 0.5], { width: 1920, height: 1080 }, { width: 1024, height: 768 });
    expect(p.y).toBeCloseTo(384);
    expect(p.x).toBeCloseTo(512 - 0.25 * 1365.333, 2);
    // 9:16 frame on a 360x640 phone: exact fit
    expect(coverPoint([0.5, 0.9], { width: 1080, height: 1920 }, { width: 360, height: 640 })).toEqual({ x: 180, y: 576 });
  });

  it("keeps the whole button inside the screen", () => {
    const view = { width: 1024, height: 768 };
    const button = { width: 300, height: 60 };
    // the frame's left edge is cropped away on 4:3: the button is pulled back in
    const at = clipButtonAt([0.02, 0.98], { width: 1920, height: 1080 }, view, button, 12);
    expect(at.x).toBe(12 + 150);
    expect(at.y).toBe(768 - 12 - 30);
    // a point well inside stays where the clip put it
    expect(clipButtonAt([0.5, 0.8], { width: 1920, height: 1080 }, { width: 1280, height: 720 }, button, 12)).toEqual({ x: 640, y: 576 });
    // a screen narrower than the button: centred
    expect(clipButtonAt([0.1, 0.5], { width: 1080, height: 1920 }, { width: 200, height: 640 }, button, 12).x).toBe(100);
  });
});
