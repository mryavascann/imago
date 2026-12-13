// What the player already saw stays seen: a first-game lesson dismissed for a creature does not open again when the
// player leaves the Arena setup (for the Lab, the Nest) and comes back.
import { describe, expect, it } from "vitest";
import { battleWatched, forgetLessonSeen, lessonSeen, markBattleWatched, markLessonSeen, markNatureRefusalSeen, markNatureStepSeen, natureRefusalSeen, natureStepSeen, seenStore } from "./localState";

describe("the nature step's seen-state", () => {
  it("remembers per creature that the step after the hatch was closed, and the dev reset forgets it", () => {
    expect(natureStepSeen(seenStore.get(), 71)).toBe(false);
    markNatureStepSeen(71);
    markNatureStepSeen(71);
    expect(natureStepSeen(seenStore.get(), 71)).toBe(true);
    expect(seenStore.get().natureSteps?.filter((id) => id === 71)).toHaveLength(1);
    expect(natureStepSeen(seenStore.get(), 72)).toBe(false);
    forgetLessonSeen(71);
    expect(natureStepSeen(seenStore.get(), 71)).toBe(false);
    // an older stored shape without the field
    expect(natureStepSeen({ notes: {}, cards: [] }, 71)).toBe(false);
  });

  it("remembers per creature that the step got the relayer's real refusal (lesson 1 then does not ask again)", () => {
    expect(natureRefusalSeen(seenStore.get(), 74)).toBe(false);
    markNatureRefusalSeen(74);
    markNatureRefusalSeen(74);
    expect(natureRefusalSeen(seenStore.get(), 74)).toBe(true);
    expect(seenStore.get().natureRefused?.filter((id) => id === 74)).toHaveLength(1);
    // closing the step is not seeing the refusal (Skip, or a failed attempt)
    markNatureStepSeen(75);
    expect(natureRefusalSeen(seenStore.get(), 75)).toBe(false);
    forgetLessonSeen(74);
    expect(natureRefusalSeen(seenStore.get(), 74)).toBe(false);
    expect(natureRefusalSeen({ notes: {}, cards: [] }, 74)).toBe(false);
  });
});

describe("lesson seen-state", () => {
  it("remembers a dismissed lesson per creature and battle", () => {
    expect(lessonSeen(seenStore.get(), 59, 6)).toBe(false);
    markLessonSeen(59, 6);
    expect(lessonSeen(seenStore.get(), 59, 6)).toBe(true);
    // the next battle's lesson and another creature's lesson still open
    expect(lessonSeen(seenStore.get(), 59, 7)).toBe(false);
    expect(lessonSeen(seenStore.get(), 60, 6)).toBe(false);
    // an earlier battle of the same creature counts as seen once a later one was dismissed
    expect(lessonSeen(seenStore.get(), 59, 5)).toBe(true);
  });

  it("forgets one creature's dismissed lessons (dev pages), leaving the others", () => {
    markLessonSeen(61, 2);
    markLessonSeen(62, 3);
    forgetLessonSeen(61);
    expect(lessonSeen(seenStore.get(), 61, 1)).toBe(false);
    expect(lessonSeen(seenStore.get(), 62, 3)).toBe(true);
    forgetLessonSeen(99); // nothing stored: no change
    expect(lessonSeen(seenStore.get(), 62, 3)).toBe(true);
  });

  it("reads an older stored shape without lessons", () => {
    expect(lessonSeen({ notes: {}, cards: [] }, 1, 1)).toBe(false);
  });
});

describe("watched battles", () => {
  it("remembers a battle played to its end, per battle id", () => {
    expect(battleWatched(seenStore.get(), 77)).toBe(false);
    markBattleWatched(77);
    expect(battleWatched(seenStore.get(), 77)).toBe(true);
    expect(battleWatched(seenStore.get(), 78)).toBe(false);
    expect(battleWatched(seenStore.get(), 0)).toBe(false);
    expect(battleWatched({ notes: {}, cards: [] }, 77)).toBe(false);
  });
});
