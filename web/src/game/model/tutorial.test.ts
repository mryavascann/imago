import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { INTRO_FRAMES, LESSONS, lessonFor, lessonRings, lessonSheetOpen } from "./tutorial";
import { simulate, ANY_SCENARIO } from "./sim";

describe("first-game tutorial content", () => {
  it("has one lesson per battle, 1–2 sentences before and after, and one highlighted control", () => {
    expect(LESSONS.map((l) => l.battle)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const l of LESSONS) {
      expect(l.title.length).toBeGreaterThan(0);
      expect(l.before.length).toBeGreaterThanOrEqual(1);
      expect(l.before.length).toBeLessThanOrEqual(2);
      expect(l.after.length).toBeGreaterThanOrEqual(1);
      expect(l.after.length).toBeLessThanOrEqual(2);
      expect(l.highlight).toBeTruthy();
    }
    expect(lessonFor(1)?.focusHidden).toBe(true);
    expect(lessonFor(1)?.afterHighlight).toBe("nature");
    expect(lessonFor(2)?.highlight).toBe("focus");
    expect(INTRO_FRAMES).toHaveLength(3);
  });

  it("opens the lesson sheet once, for the owner, and never over a transaction in progress", () => {
    const base = { lesson: lessonFor(1), careerOver: false, isOwner: true, seen: false, busy: false };
    expect(lessonSheetOpen(base)).toBe(true);
    expect(lessonSheetOpen({ ...base, seen: true })).toBe(false); // dismissed: it does not come back
    expect(lessonSheetOpen({ ...base, busy: true })).toBe(false); // a battle or permit is being signed or sent
    expect(lessonSheetOpen({ ...base, isOwner: false })).toBe(false);
    expect(lessonSheetOpen({ ...base, careerOver: true })).toBe(false);
    expect(lessonSheetOpen({ ...base, lesson: null })).toBe(false);
  });

  it("rings the lesson's control (and the one the previous lesson pointed at) also after the sheet is closed", () => {
    const at = (no: number, k: Parameters<typeof lessonRings>[2]) => lessonRings(lessonFor(no), lessonFor(no - 1), k);
    expect(at(1, "stats")).toBe(true);
    expect(at(1, "focus")).toBe(false);
    expect(at(2, "focus")).toBe(true);
    expect(at(4, "arena")).toBe(true);
    expect(at(4, "signs")).toBe(true); // lesson 3 pointed at the notes after its battle
    expect(at(5, "gate")).toBe(true); // lesson 4 pointed at the gate after its battle
    expect(lessonRings(null, null, "stats")).toBe(false);
  });

  it("every lesson's dev battle exists, and the first one is won", () => {
    for (const l of LESSONS) {
      const b = simulate({ ...ANY_SCENARIO, seed: l.battle, ...l.devScenario });
      expect(b, `lesson ${l.battle}`).not.toBeNull();
      if (l.battle === 1) expect(b!.result.challengerWins).toBe(true);
    }
  });
});

// Copy rules for every player-facing text in the app.
const SRC = fileURLToPath(new URL("../../", import.meta.url));
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(tsx?|css)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}

describe("copy rules", () => {
  const all = files(SRC).map((f) => ({ f, text: readFileSync(f, "utf8") }));
  it("never promises one signature per battle and never says 'no server'", () => {
    for (const { f, text } of all) {
      expect(text, f).not.toMatch(/one signature per battle/i);
      expect(text.replace(/no game server/gi, ""), f).not.toMatch(/\bno server\b/i);
    }
  });
  it("uses the names exactly", () => {
    for (const { f, text } of all) {
      // "Attuned!" always carries its exclamation mark on screen
      if (f.endsWith(".tsx")) expect(text, f).not.toMatch(/\bAttuned(?!!)/);
      expect(text, f).not.toMatch(/\b(Shiny|Ordinary|Wounded)\b/);
    }
  });
});
