import { describe, expect, it } from "vitest";
import { DEFAULT_LEVEL } from "../../sound/levels";
import { introLayout } from "./introMotion";
import {
  CLIP_TIMEOUT_MS,
  clipButtonAt,
  clipDeadlineMs,
  clipLayout,
  clipSoundStart,
  clipVolume,
  coverPoint,
  EGG_HALF,
  engineTitleRect,
  INVITE_CORNER,
  inviteSideBySide,
  NAME_ASPECT,
  NAME_BODY,
  nameReach,
  pressAction,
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
  // the drawn name's width: about 1.5x the round-2 width on landscape (304 px at 1280x720), 1.2-1.3x on portrait (147 px at 375x812)
  const widths: Record<string, [number, number]> = { "1280x720": [450, 480], "1024x768": [470, 510], "375x812": [176, 200], "360x640": [95, 160] };
  for (const [w, h, c, frame] of cases) {
    it(`${w}x${h}: a big drawn name over the clip, the button at its spot, clear of each other, the egg and the disclaimer`, () => {
      // the disclaimer's real height (its lines at this width), as the entry screen lays it out
      const footTop = introLayout(w, h).foot.top;
      const view = { width: w, height: h };
      const L = clipLayout(c, frame, view, { width: Math.min(330, w - 48), height: 58 }, footTop);
      const t = L.title;
      const bTop = L.button.y - 29;
      const bBottom = L.button.y + 29;
      // inside the screen
      expect(t.left).toBeGreaterThanOrEqual(0);
      expect(t.left + t.width).toBeLessThanOrEqual(w);
      expect(t.top).toBeGreaterThanOrEqual(0);
      // apart: the whole drawing (the g's tail too) above the button, the button above the disclaimer
      expect(t.top + t.height).toBeLessThanOrEqual(bTop - 4);
      expect(bBottom).toBeLessThanOrEqual(footTop - 4);
      // the drawing's own proportions, its height set through the font size (.wordmark is 1.3em tall)
      expect(t.width / t.height).toBeCloseTo(NAME_ASPECT, 2);
      expect(L.fontSize * 1.3).toBeCloseTo(t.height, 0);
      const [lo, hi] = widths[`${w}x${h}`]!;
      expect(t.width).toBeGreaterThanOrEqual(lo);
      expect(t.width).toBeLessThanOrEqual(hi);
      // the letters stay above the cracked egg (only the g's tail hangs lower, beside it)
      const pic = coverRect(frame, { left: 0, top: 0, ...view });
      const egg = coverPoint(c.egg, frame, view);
      const eggTop = egg.y - EGG_HALF * pic.height;
      if (egg.x > t.left && egg.x < t.left + t.width && egg.y > t.top) expect(t.top + NAME_BODY * t.height).toBeLessThanOrEqual(eggTop);
      expect(Math.abs(egg.y - L.button.y)).toBeGreaterThan(29);
      // it reaches above its clean zone by at most the allowance (on portrait: the feet of the Notes and the Hall)
      const zoneTop = pic.top + c.title[1] * pic.height;
      expect(t.top).toBeGreaterThanOrEqual(zoneTop - nameReach(frame) * pic.height - 0.5);
    });
  }

  describe("the corner's two links: “Watch a verified career” and the 2-min demo", () => {
    const titleOnClip = (w: number, h: number) => {
      const portrait = h > w;
      const frame = portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
      return clipLayout(portrait ? port : land, frame, { width: w, height: h }, { width: Math.min(330, w - 48), height: 58 }, introLayout(w, h).foot.top).title;
    };
    const titleEngine = (w: number, h: number) => engineTitleRect(w, introLayout(w, h).title);

    it("stand side by side at 1366x768 and 1920x1080 (the clip's name sits far below the corner)", () => {
      for (const [w, h] of [
        [1366, 768],
        [1920, 1080],
      ] as const) {
        expect(inviteSideBySide(w, titleOnClip(w, h)), `${w}x${h}`).toBe(true);
        // the in-engine intro (when the clip is late) at 1920: its name is centred, far from the corner
        if (w === 1920) expect(inviteSideBySide(w, titleEngine(w, h))).toBe(true);
      }
    });

    it("stack on phones: the row is wider than the screen", () => {
      for (const [w, h] of [
        [375, 812],
        [360, 640],
        [414, 896],
      ] as const) {
        expect(inviteSideBySide(w, titleOnClip(w, h)), `${w}x${h}`).toBe(false);
        expect(inviteSideBySide(w, titleEngine(w, h)), `${w}x${h}`).toBe(false);
      }
    });

    it("never cover the name: side by side only where the row clears it, wherever the name stands", () => {
      const c = INVITE_CORNER;
      for (const [w, h] of [
        [1024, 768],
        [1280, 720],
        [1366, 768],
        [1366, 1024],
        [1440, 900],
        [1536, 864],
        [1920, 1080],
        [2560, 1440],
        [768, 1024],
        [375, 812],
      ] as const)
        for (const t of [titleOnClip(w, h), titleEngine(w, h)]) {
          if (!inviteSideBySide(w, t)) continue;
          const rowLeft = w - c.inset - c.rowWidth;
          expect(rowLeft >= t.left + t.width + c.clear || c.inset + c.rowHeight + c.clear <= t.top, `${w}x${h}`).toBe(true);
          expect(rowLeft).toBeGreaterThanOrEqual(c.inset);
        }
    });

    it("the in-engine name's box is the drawn name: 1.3em tall at its own proportions, centred", () => {
      const L = introLayout(1280, 720);
      const t = engineTitleRect(1280, L.title);
      expect(t.height).toBeCloseTo(1.3 * L.title.size, 5);
      expect(t.width / t.height).toBeCloseTo(NAME_ASPECT, 5);
      expect(t.left + t.width / 2).toBeCloseTo(640, 5);
      expect(t.top).toBe(L.title.top);
    });
  });

  it("keeps the button at the clip's spot when nothing is in the way", () => {
    const L = clipLayout(land, { width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 330, height: 58 }, 689.6);
    expect(L.button).toEqual({ x: 640, y: 651.6 });
    // centred over the scene
    expect(L.title.left + L.title.width / 2).toBeCloseTo(640, 0);
  });

  it("on a very short phone the name stays readable and off the button (it may then reach higher over the scene)", () => {
    const L = clipLayout(port, { width: 1080, height: 1920 }, { width: 360, height: 560 }, { width: 312, height: 58 }, 560 - 11.2 - 16);
    expect(L.title.top + L.title.height).toBeLessThanOrEqual(L.button.y - 29 - 4);
    expect(L.title.height).toBeGreaterThanOrEqual(360 * 0.09 - 0.01);
    expect(L.title.top).toBeGreaterThanOrEqual(8);
  });
});

describe("the clip's own sound", () => {
  it("a press while the clip plays muted only because the browser held the sound turns its sound on and does not enter", () => {
    expect(pressAction("playing", "held")).toBe("unmute");
  });

  it("a press enters when the clip is audible, the sound is off, there is no clip sound, or the clip is over", () => {
    for (const s of ["audible", "off", "none"] as const) expect(pressAction("playing", s), s).toBe("enter");
    // the clip has ended (ready): enters, whatever its sound was
    for (const s of ["held", "audible", "off", "none"] as const) expect(pressAction("ready", s), s).toBe("enter");
    for (const p of ["leaving", "gone"] as const) expect(pressAction(p, "held"), p).toBe("ignore");
  });

  it("how the clip may sound: never with the game's sound off or on the still (reduced motion)", () => {
    expect(clipSoundStart({ soundOn: false, still: false })).toBe("off");
    expect(clipSoundStart({ soundOn: true, still: true })).toBe("none");
    expect(clipSoundStart({ soundOn: false, still: true })).toBe("none");
    expect(clipSoundStart({ soundOn: true, still: false })).toBe("try");
  });

  it("its volume: 0.7 at the default effects level, scaled by the effects slider, within 0..1", () => {
    expect(clipVolume({ effectsLevel: DEFAULT_LEVEL.effects })).toBeCloseTo(0.7);
    expect(clipVolume({ effectsLevel: DEFAULT_LEVEL.effects / 2 })).toBeCloseTo(0.35);
    expect(clipVolume({ effectsLevel: 1 })).toBeCloseTo(1);
    expect(clipVolume({ effectsLevel: 0 })).toBe(0);
    expect(clipVolume({ effectsLevel: Number.NaN })).toBe(0);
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
