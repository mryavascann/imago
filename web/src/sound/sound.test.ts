import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isStartPress, START_PRESS_MS } from "./start";
import { timeline, type Beat } from "../game/model/playback";
import { sceneFor, type SceneId } from "../game/model/scene";
import type { Step } from "../game/model/script";
import { ANY_SCENARIO, simulate } from "../game/model/sim";
import { HEART_DELAY_MS, RIVAL_RATE, soundsForBeat, type BeatMode, type Cue } from "./beats";
import { CLICK_WAIT_MS, ClickGate, clickKind, DOES_NOT_CLAIM, ENTER_SOUND, PAPER_CLOSE, PAPER_OPEN, routeSound, ROUTE_WAIT_MS, type ClickTarget } from "./clicks";
import { DEFAULT_LEVEL, DEFAULT_SETTINGS, effectiveGain, parseSettings, varied } from "./levels";
import { allFiles, EMPTY_MANIFEST, parseManifest, pickFile, resolveEvent, resolveFirst } from "./manifest";
import { musicFor, musicSceneFor, musicTarget, trackFor, MUSIC_EVENTS } from "./scene";
import { EMITTED_EVENTS } from "./events";

const AUDIO = fileURLToPath(new URL("../../../assets/audio/", import.meta.url));
const real = JSON.parse(readFileSync(`${AUDIO}sounds.json`, "utf8")) as unknown;

describe("sound manifest", () => {
  it("reads the real sounds.json: three music loops with scenes, five jingles, the effects", () => {
    const notes: string[] = [];
    const m = parseManifest(real, notes);
    expect(notes).toEqual([]);
    expect(Object.keys(m.music).sort()).toEqual([...MUSIC_EVENTS].sort());
    for (const e of Object.values(m.music)) {
      expect(e.loop).toBe(true);
      expect(e.scenes.length).toBeGreaterThan(0);
      expect(e.volume).toBeGreaterThan(0);
    }
    expect(Object.keys(m.sting).length).toBeGreaterThanOrEqual(5);
    for (const e of Object.values(m.sting)) expect(e.duck).toBe(true);
    expect(m.sfx["ui-click"]!.files).toEqual(["sfx/ui-click.mp3"]);
  });

  it("every file the manifest plays is in assets/audio, nothing else is (the alternatives are left out)", () => {
    const m = parseManifest(real);
    const files = allFiles(m);
    expect(files.filter((f) => !existsSync(AUDIO + f))).toEqual([]);
    const walk = (d: string, pre = ""): string[] =>
      readdirSync(d).flatMap((f) => (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`, `${pre}${f}/`) : [`${pre}${f}`]));
    expect(walk(AUDIO.replace(/[\\/]$/, "")).filter((f) => f !== "sounds.json").sort()).toEqual(files);
    expect(JSON.stringify(real)).not.toContain('"alt"');
  });

  it("stays within the audio budget (all of assets/audio under 3 MB)", () => {
    const walk = (d: string): number => readdirSync(d).reduce((t, f) => t + (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : statSync(`${d}/${f}`).size), 0);
    expect(walk(AUDIO.replace(/[\\/]$/, ""))).toBeLessThan(3_000_000);
  });

  it("tolerates unknown fields, a `files` list, broken entries and missing events", () => {
    const notes: string[] = [];
    const m = parseManifest(
      {
        note: "x",
        extra: { a: 1 },
        music: { "music-x": { file: "music/x.mp3", alt: "music/y.mp3", volume: 0.5, loop: true, scenes: ["lab", 3], mood: "calm" } },
        sting: { "sting-a": { files: ["sting/a1.mp3", "sting/a2.mp3"], volume: 2, duck_music: false }, "sting-b": "nope" },
        sfx: { "ui-click": { file: "sfx/c.mp3" }, "no-file": { volume: 0.4 }, "bad-vol": { file: "sfx/v.mp3", volume: "loud" } },
      },
      notes,
    );
    expect(m.music["music-x"]).toEqual({ files: ["music/x.mp3"], volume: 0.5, loop: true, scenes: ["lab"] });
    expect(m.sting["sting-a"]).toEqual({ files: ["sting/a1.mp3", "sting/a2.mp3"], volume: 1, duck: false });
    expect(m.sting["sting-b"]).toBeUndefined();
    expect(m.sfx["no-file"]).toBeUndefined();
    expect(m.sfx["bad-vol"]!.volume).toBe(0.65);
    expect(m.sfx["ui-click"]!.volume).toBe(0.65);
    expect(notes).toEqual(["sting.sting-b is not an object", "sfx.no-file has no file"]);
    expect(resolveEvent(m, "swing")).toBeNull();
    expect(resolveEvent(EMPTY_MANIFEST, "ui-click")).toBeNull();
    expect(parseManifest(null).sfx).toEqual({});
    expect(parseManifest({ sfx: [1, 2] }).sfx).toEqual({});
    expect(pickFile(["a", "b"], 0)).toBe("a");
    expect(pickFile(["a", "b"], 0.99)).toBe("b");
  });

  it("finds an event's group and bus, and falls back through candidates (evolution class, then the plain jingle)", () => {
    const m = parseManifest(real);
    expect(resolveEvent(m, "music-lab")).toMatchObject({ group: "music", bus: "music" });
    expect(resolveEvent(m, "sting-hatch")).toMatchObject({ group: "sting", bus: "effects", duck: true });
    expect(resolveEvent(m, "hit-heavy")).toMatchObject({ group: "sfx", bus: "effects" });
    expect(resolveFirst(m, ["sting-evolve-radiant", "sting-evolve"])!.name).toBe("sting-evolve-radiant");
    expect(resolveFirst(m, ["sting-evolve-unknown", "sting-evolve"])!.name).toBe("sting-evolve");
    expect(resolveFirst(m, ["nope-1", "nope-2"])).toBeNull();
  });
});

describe("music per scene", () => {
  const m = parseManifest(real);
  const track = (path: string) => musicFor(m, sceneFor(path).id);

  it("maps every scene of the app", () => {
    const expected: Record<SceneId, string> = {
      village: "village", nest: "nest", hall: "hall", notes: "notes", lab: "lab", setup: "battle", arena: "battle", card: "village", help: "village", ranked: "hall", dev: "keep", missing: "keep",
    };
    for (const [id, s] of Object.entries(expected)) expect(musicSceneFor(id as SceneId), id).toBe(s);
  });

  it("picks the track from the manifest's scenes: one track for the village's places, the battle for setup and arena", () => {
    expect(track("/")).toBe("music-village");
    expect(track("/nest")).toBe("music-village");
    expect(track("/hall")).toBe("music-village");
    expect(track("/watch")).toBe("music-village");
    expect(track("/notes")).toBe("music-village");
    expect(track("/card/22")).toBe("music-village");
    expect(track("/how-to-play")).toBe("music-village");
    expect(track("/lab/3")).toBe("music-lab");
    expect(track("/setup/3")).toBe("music-battle");
    expect(track("/arena/9")).toBe("music-battle");
    expect(track("/dev/arena")).toBe("keep");
    expect(track("/nowhere")).toBe("keep");
  });

  it("holds the music while the entry screen is up (the clip has its own sound); then the scene's track", () => {
    const s = { on: true, music: true };
    expect(musicTarget({ ...s, held: true, wanted: "music-village" })).toBeNull();
    expect(musicTarget({ ...s, held: false, wanted: "music-village" })).toBe("music-village");
    expect(musicTarget({ on: false, music: true, held: false, wanted: "music-village" })).toBeNull();
    expect(musicTarget({ on: true, music: false, held: false, wanted: "music-village" })).toBeNull();
    expect(musicTarget({ ...s, held: false, wanted: null })).toBeNull();
  });

  it("a scene no entry lists is silent", () => {
    expect(trackFor(parseManifest({ music: { "music-village": { file: "a.mp3", scenes: ["village"] } } }), "lab")).toBeNull();
  });
});

describe("levels", () => {
  it("the manifest volume is the level at the default slider; the slider scales it, never above 1", () => {
    const d = DEFAULT_SETTINGS;
    expect(d).toEqual({ on: true, music: true, musicLevel: 0.35, effectsLevel: 0.7 });
    expect(effectiveGain(0.4, "music", d)).toBeCloseTo(0.4);
    expect(effectiveGain(0.65, "effects", d)).toBeCloseTo(0.65);
    expect(effectiveGain(0.4, "music", { ...d, musicLevel: 0.175 })).toBeCloseTo(0.2);
    expect(effectiveGain(0.65, "effects", { ...d, effectsLevel: 0.35 })).toBeCloseTo(0.325);
    expect(effectiveGain(0.9, "effects", { ...d, effectsLevel: 1 })).toBe(1);
    expect(effectiveGain(0.4, "music", { ...d, musicLevel: 1 })).toBe(1);
    expect(effectiveGain(0.4, "music", { ...d, musicLevel: 0 })).toBe(0);
    expect(DEFAULT_LEVEL).toEqual({ music: 0.35, effects: 0.7 });
  });

  it("reads stored settings, falling back to the defaults for anything broken", () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("{oops")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings(JSON.stringify({ on: false, musicLevel: 0.5, effectsLevel: "x", music: 1 }))).toEqual({ on: false, music: true, musicLevel: 0.5, effectsLevel: 0.7 });
    expect(parseSettings(JSON.stringify({ musicLevel: 3 })).musicLevel).toBe(1);
  });

  it("varies a repeated effect by about ±4 %", () => {
    expect(varied(1, 0)).toBeCloseTo(0.96);
    expect(varied(1, 0.5)).toBeCloseTo(1);
    expect(varied(1, 0.9999)).toBeCloseTo(1.04, 3);
    expect(varied(0.92, 0.5)).toBeCloseTo(0.92);
  });
});

/** Plays a timeline the way BattlePlayback does: beat by beat, with an optional skip at beat `skipAt`. */
function play(beats: Beat[], opts: { won?: boolean | null; heartsLost?: number; skipAt?: number; hold?: number } = {}) {
  const seen = new Set<number>();
  const out: { i: number; ms: number; cue: Cue }[] = [];
  let at = 0;
  let prev: Beat | null = null;
  const visit = (i: number, mode: BeatMode) => {
    const beat = beats[i]!;
    const r = soundsForBeat(prev, beat, { mode, seen, won: opts.won ?? null, heartsLost: opts.heartsLost ?? 0 });
    r.seen.forEach((id) => seen.add(id));
    for (const cue of r.cues) out.push({ i, ms: at, cue });
    prev = beat;
  };
  if (opts.hold !== undefined) {
    visit(opts.hold, "hold");
    return out;
  }
  for (let i = 0; i < beats.length; i++) {
    if (opts.skipAt !== undefined && i === opts.skipAt) {
      at += beats[i - 1]?.ms ?? 0;
      visit(beats.length - 1, "skip");
      return out;
    }
    if (i > 0) at += beats[i - 1]!.ms;
    visit(i, "play");
  }
  return out;
}

describe("battle sounds (soundsForBeat)", () => {
  const battle = simulate({ ...ANY_SCENARIO, seed: 3, crit: "yes", attuned: "yes", surge: "yes", end: "koRival3" })!;
  const beats = timeline(battle.steps);
  const strikes = battle.steps.filter((s): s is Extract<Step, { kind: "strike" }> => s.kind === "strike");

  it("plays the battle's moments in order: first strike, attuned, rounds, surge, swing then the hit one windup later, ko, the result", () => {
    const out = play(beats, { won: true, heartsLost: 0 });
    const names = out.map((o) => o.cue.event);
    expect(names[0]).toBe("strike-first");
    expect(names).toContain("attuned");
    expect(names.filter((n) => n === "round-start")).toHaveLength(3);
    expect(names).toContain("surge");
    expect(names).toContain("ko");
    expect(names.at(-1)).toBe("sting-victory");
    expect(names).not.toContain("heart-lose");
    // one swing and one hit per strike, the hit 500 ms (the windup) after its swing
    const swings = out.filter((o) => o.cue.event === "swing");
    const hits = out.filter((o) => o.cue.event.startsWith("hit-"));
    expect(swings).toHaveLength(strikes.length);
    expect(hits).toHaveLength(strikes.length);
    hits.forEach((h, k) => expect(h.ms - swings[k]!.ms).toBe(500));
    // crits are heavy, the rest light; the rival's swings and hits are lower
    strikes.forEach((s, k) => {
      expect(hits[k]!.cue.event).toBe(s.crit ? "hit-heavy" : "hit-light");
      expect(hits[k]!.cue.rate ?? 1).toBe(s.by === "rival" ? RIVAL_RATE : 1);
      expect(swings[k]!.cue.rate ?? 1).toBe(s.by === "rival" ? RIVAL_RATE : 1);
    });
    expect(strikes.some((s) => s.crit)).toBe(true);
    // the crit sticker is not a sound of its own
    expect(names).not.toContain("crit");
  });

  it("sounds every pop once although it sits on two beats", () => {
    const popBeats = beats.filter((b) => b.pop);
    expect(popBeats.length).toBe(strikes.length * 2);
    const hits = play(beats, { won: true }).filter((o) => o.cue.event.startsWith("hit-"));
    expect(new Set(hits.map((h) => h.i)).size).toBe(hits.length);
    expect(hits).toHaveLength(strikes.length);
  });

  it("a defeat with a lost heart: the jingle, then the heart a moment later", () => {
    const loss = simulate({ ...ANY_SCENARIO, seed: 4, end: "koMe2" })!;
    const out = play(timeline(loss.steps), { won: false, heartsLost: 1 });
    expect(out.slice(-2).map((o) => o.cue)).toEqual([{ event: "sting-defeat" }, { event: "heart-lose", delayMs: HEART_DELAY_MS }]);
  });

  it("Skip plays nothing for the skipped beats, only the result", () => {
    const out = play(beats, { won: true, heartsLost: 1, skipAt: 4 });
    const after = out.filter((o) => o.i === beats.length - 1);
    expect(after.map((o) => o.cue.event)).toEqual(["sting-victory", "heart-lose"]);
    expect(out.filter((o) => o.i !== beats.length - 1).length).toBeLessThanOrEqual(4);
  });

  it("holding a beat (Watch scrubbing) plays nothing, the last one included", () => {
    for (let k = 0; k < beats.length; k++) expect(play(beats, { won: true, hold: k })).toEqual([]);
  });

  it("an unknown result plays no jingle at the end", () => {
    expect(play(beats, { won: null }).map((o) => o.cue.event)).not.toContain("sting-victory");
  });
});

describe("clicks", () => {
  const t = (p: Partial<ClickTarget>): ClickTarget => ({ tag: "button", classes: [], role: null, type: null, disabled: false, href: null, target: null, ...p });

  it("gives buttons, button-links, switches and boxes the click; in-app links wait for the page change", () => {
    expect(clickKind(t({}))).toBe("click");
    expect(clickKind(t({ disabled: true }))).toBeNull();
    expect(clickKind(t({ tag: "a", href: "/nest", classes: ["button"] }))).toBe("route");
    expect(clickKind(t({ tag: "a", href: "/", classes: ["icon-btn", "scene-back"] }))).toBe("route");
    expect(clickKind(t({ tag: "a", href: "https://x.com/play_imago", target: "_blank" }))).toBeNull();
    expect(clickKind(t({ tag: "a", href: "https://sepolia.etherscan.io/tx/1", target: "_blank", classes: ["button"] }))).toBe("click");
    expect(clickKind(t({ tag: "a", href: "//evil.example/x" }))).toBeNull();
    expect(clickKind(t({ tag: "div", role: "switch" }))).toBe("click");
    expect(clickKind(t({ tag: "input", type: "checkbox" }))).toBe("click");
    expect(clickKind(t({ tag: "input", type: "range" }))).toBeNull();
  });

  it("a specific sound of the same interaction replaces the click; without one the click plays once", () => {
    const played: string[] = [];
    const queue: (() => void)[] = [];
    const gate = new ClickGate(
      () => played.push("ui-click"),
      (fn) => queue.push(fn),
    );
    gate.click(CLICK_WAIT_MS);
    expect(gate.claim()).toBe(true); // e.g. token-place from the same click
    queue.splice(0).forEach((f) => f());
    expect(played).toEqual([]);
    gate.click(CLICK_WAIT_MS);
    queue.splice(0).forEach((f) => f());
    expect(played).toEqual(["ui-click"]);
    expect(gate.claim()).toBe(false); // nothing waiting: a later specific sound does not undo a played click
    gate.click(ROUTE_WAIT_MS);
    gate.click(ROUTE_WAIT_MS); // a double click is one sound
    queue.splice(0).forEach((f) => f());
    expect(played).toEqual(["ui-click", "ui-click"]);
  });

  it("the parchment sheet: paper-open / paper-close when the sound author adds them, ui-open / ui-back until then", () => {
    expect(PAPER_OPEN).toEqual(["paper-open", "ui-open"]);
    expect(PAPER_CLOSE).toEqual(["paper-close", "ui-back"]);
    const m = parseManifest(real);
    // today's sounds.json has no paper sounds: the existing panel sounds play
    expect(resolveFirst(m, [...PAPER_OPEN])!.name).toBe(m.sfx["paper-open"] ? "paper-open" : "ui-open");
    expect(resolveFirst(m, [...PAPER_CLOSE])!.name).toBe(m.sfx["paper-close"] ? "paper-close" : "ui-back");
    const withPaper = parseManifest({ sfx: { "paper-open": { file: "sfx/p-o.mp3" }, "paper-close": { file: "sfx/p-c.mp3" }, "ui-open": { file: "a.mp3" }, "ui-back": { file: "b.mp3" } } });
    expect(resolveFirst(withPaper, [...PAPER_OPEN])!.name).toBe("paper-open");
    expect(resolveFirst(withPaper, [...PAPER_CLOSE])!.name).toBe("paper-close");
    // both are events the game emits, and they are "the" sound of their click (they replace it)
    for (const e of [...PAPER_OPEN, ...PAPER_CLOSE]) expect(EMITTED_EVENTS).toContain(e);
    expect(DOES_NOT_CLAIM.has(PAPER_OPEN[0])).toBe(false);
    expect(DOES_NOT_CLAIM.has(PAPER_CLOSE[0])).toBe(false);
  });

  it("entering the village (the entry screen): sting-enter when the sound author adds it, ui-open until then", () => {
    expect(ENTER_SOUND).toEqual(["sting-enter", "ui-open"]);
    const m = parseManifest(real);
    expect(resolveFirst(m, [...ENTER_SOUND])!.name).toBe(m.sting["sting-enter"] ? "sting-enter" : "ui-open");
    const withSting = parseManifest({ sting: { "sting-enter": { file: "sting/enter.mp3" } }, sfx: { "ui-open": { file: "a.mp3" } } });
    expect(resolveFirst(withSting, [...ENTER_SOUND])).toMatchObject({ name: "sting-enter", group: "sting", duck: true });
    for (const e of ENTER_SOUND) expect(EMITTED_EVENTS).toContain(e);
    // it is "the" sound of the press that enters (the generic click does not play over it)
    expect(DOES_NOT_CLAIM.has(ENTER_SOUND[0])).toBe(false);
  });

  it("page changes: back to the village, into a place, a step inside one", () => {
    expect(routeSound("lab", "village")).toBe("ui-back");
    expect(routeSound("village", "nest")).toBe("ui-open");
    expect(routeSound("nest", "card")).toBe("ui-open");
    expect(routeSound("setup", "setup")).toBe("ui-click");
  });
});

describe("events", () => {
  it("every event the manifest has is one the game emits (nothing in the file is unreachable)", () => {
    const m = parseManifest(real);
    const known = new Set<string>(EMITTED_EVENTS);
    const unreachable = [...Object.keys(m.music), ...Object.keys(m.sting), ...Object.keys(m.sfx)].filter((e) => !known.has(e));
    expect(unreachable).toEqual([]);
  });
});

describe("the first press", () => {
  it("a press on the sound button before the sound has started (or the very press that starts it) starts it instead of turning it off", () => {
    // the sound is on but the browser holds it until the first press: that press must not switch it off
    expect(isStartPress(true, null)).toBe(true);
    // pointerdown started it a moment ago, the click of the same press follows
    expect(isStartPress(true, 120)).toBe(true);
    expect(isStartPress(true, START_PRESS_MS - 1)).toBe(true);
    // later presses are the switch again
    expect(isStartPress(true, START_PRESS_MS)).toBe(false);
    expect(isStartPress(true, 60_000)).toBe(false);
    // the sound is off: the press turns it on the usual way
    expect(isStartPress(false, null)).toBe(false);
    expect(isStartPress(false, 50)).toBe(false);
  });
});
