// What the player already saw stays seen: a first-game lesson dismissed for a creature does not open again when the
// player leaves the Arena setup (for the Lab, the Nest) and comes back.
import { describe, expect, it } from "vitest";
import { battleWatched, forgetLessonSeen, lessonSeen, markBattleWatched, markLessonSeen, seenStore } from "./localState";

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
