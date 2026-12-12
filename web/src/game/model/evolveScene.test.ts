import { describe, expect, it } from "vitest";
import type { CreatureRef, Element } from "../../art/manifest";
import { EVOLVE_EFFECT, EVOLVE_MAX_WAIT_MS, EVOLVE_TIMES, EVOLVE_TIMES_REDUCED, isSkipKey, sceneAt, sceneCues, sceneMarks, skipCues, type EvolvedClass } from "./evolveScene";

const CLASSES: EvolvedClass[] = ["radiant", "plain", "scarred"];
const CREATURES: CreatureRef[] = ([0, 1, 2, 3] as Element[]).flatMap((element) => (["attack", "endurance"] as const).map((path) => ({ kind: "creature" as const, element, path })));
const ALL = CLASSES.flatMap((cls) => CREATURES.map((after) => ({ cls, after })));
const T = EVOLVE_TIMES;

describe("the evolution scene", () => {
  it("tells nothing before the flash: every class and creature is the same scene until then, and no sound plays", () => {
    for (const reduced of [false, true]) {
      const flash = (reduced ? EVOLVE_TIMES_REDUCED : EVOLVE_TIMES).flash;
      for (let t = 0; t < flash; t += 10) {
        const first = sceneAt({ ...ALL[0]!, reduced }, t);
        expect(first).toMatchObject({ creature: { kind: "hatchling" }, look: "plain", cls: null, effect: null, stamp: false, over: false });
        for (const x of ALL) expect(sceneAt({ ...x, reduced }, t), `${x.cls} at ${t}`).toEqual(first);
      }
      for (const x of ALL) expect(sceneCues({ ...x, reduced }).filter((c) => c.at < flash)).toEqual([]);
    }
    // the times themselves do not depend on the class
    expect(new Set(CLASSES.map((cls) => JSON.stringify(sceneCues({ cls, reduced: false }).map((c) => c.at)))).size).toBe(1);
  });

  it("goes through its moments in order: dim, ribbons, white, flash, the swap under it, the effect, the stamp, the words", () => {
    const at = [0, T.ribbons, T.white, T.flash, T.swap, T.effect, T.stamp, T.end];
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(at.map((t) => sceneAt({ ...ALL[0]!, reduced: false }, t).moment)).toEqual(["dim", "ribbons", "white", "flash", "swap", "effect", "stamp", "end"]);
    expect(sceneMarks(false)).toEqual(at.slice(1));
    expect(sceneMarks(true)).toEqual([600, 900]);
  });

  it("swaps the drawing only once the flash covers it, then shows the class", () => {
    for (const x of ALL) {
      expect(sceneAt({ ...x, reduced: false }, T.swap - 1).creature).toEqual({ kind: "hatchling" });
      expect(sceneAt({ ...x, reduced: false }, T.swap)).toMatchObject({ creature: x.after, look: x.cls, cls: x.cls, stamp: false });
    }
    expect(T.swap - T.flash).toBeGreaterThanOrEqual(120);
  });

  it("branches by class: a large burst, the same burst smaller and fainter, or cracks", () => {
    const fx = (cls: EvolvedClass) => sceneAt({ cls, after: CREATURES[0]!, reduced: false }, T.effect).effect!;
    expect(fx("radiant").kind).toBe("burst");
    expect(fx("plain").kind).toBe("burst");
    expect(fx("plain").size).toBeLessThan(fx("radiant").size);
    expect(fx("plain").opacity).toBeLessThan(fx("radiant").opacity);
    expect(fx("scarred").kind).toBe("crack");
    // every effect is over before the words come
    for (const e of Object.values(EVOLVE_EFFECT)) expect(T.effect + e.frames * e.frameMs).toBeLessThanOrEqual(T.end);
  });

  it("lets the player go on after at most 4 s, the wait for the drawings included", () => {
    expect(T.end + EVOLVE_MAX_WAIT_MS).toBeLessThanOrEqual(4000);
    expect(T.end).toBeGreaterThanOrEqual(3000);
  });

  it("a skip goes to the end state and plays what has not sounded yet", () => {
    const x = { ...ALL[0]!, reduced: false };
    expect(sceneAt(x, Infinity)).toEqual({ moment: "end", creature: x.after, look: "radiant", cls: "radiant", effect: null, stamp: true, over: true });
    expect(sceneAt(x, Infinity)).toEqual(sceneAt(x, T.end));
    expect(skipCues(x, 500)).toEqual([
      { sound: ["sting-evolve-radiant", "sting-evolve"], delayMs: 0 },
      { sound: ["stamp"], delayMs: 300 },
    ]);
    expect(skipCues(x, T.flash)).toEqual([{ sound: ["stamp"], delayMs: 0 }]);
    expect(skipCues(x, T.stamp)).toEqual([]);
  });

  it("reduced motion: only the swap and the stamp", () => {
    for (const x of ALL) {
      for (let t = 0; t <= 2000; t += 50) expect(sceneAt({ ...x, reduced: true }, t).effect).toBeNull();
      expect(sceneAt({ ...x, reduced: true }, 599).creature).toEqual({ kind: "hatchling" });
      expect(sceneAt({ ...x, reduced: true }, 600)).toMatchObject({ creature: x.after, look: x.cls, stamp: false, over: false });
      expect(sceneAt({ ...x, reduced: true }, 900)).toEqual(sceneAt({ ...x, reduced: false }, Infinity));
    }
  });

  it("any key skips but those that move the focus or scroll, and a held key", () => {
    for (const key of ["Enter", " ", "Escape", "a"]) expect(isSkipKey({ key })).toBe(true);
    for (const key of ["Tab", "Shift", "ArrowDown", "PageDown", "F5"]) expect(isSkipKey({ key })).toBe(false);
    expect(isSkipKey({ key: "Enter", repeat: true })).toBe(false);
    expect(isSkipKey({ key: "r", ctrlKey: true })).toBe(false);
  });
});
