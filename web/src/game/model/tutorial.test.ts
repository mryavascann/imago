import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  INTRO_FRAMES,
  LESSONS,
  lessonAfter,
  lessonFor,
  lessonRings,
  lessonSheetOpen,
  NATURE_SEEN_AFTER,
  NATURE_STEP,
  NATURE_STEP_SLOW_MS,
  natureStepActions,
  relayerProof,
  setupSheet,
} from "./tutorial";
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

  it("right after the hatch: one short step that asks for one press of “Decrypt my nature”", () => {
    expect(NATURE_STEP.title).toBe("Try to read its nature");
    expect(NATURE_STEP.line).toContain("“Decrypt my nature” once");
    // one or two short sentences, the answer itself left to the relayer's refusal
    expect(NATURE_STEP.line.split(/(?<=\.) /).length).toBeLessThanOrEqual(2);
    expect(NATURE_STEP.line.length).toBeLessThan(110);
    expect(NATURE_STEP.slow).toMatch(/Nest/);
    expect([NATURE_STEP.next, NATURE_STEP.skip]).toEqual(["Next", "Skip"]);
  });

  it("opens the nature step first, then the first lesson; once each, a first game's battle 1 only", () => {
    const base = { lesson: lessonFor(1), careerOver: false, isOwner: true, busy: false, lessonSeen: false, natureSeen: false };
    expect(setupSheet(base)).toBe("nature");
    expect(setupSheet({ ...base, natureSeen: true })).toBe("lesson");
    expect(setupSheet({ ...base, natureSeen: true, lessonSeen: true })).toBeNull();
    // a player who already read the first lesson is not sent back to the step (+1 step, never a repeat)
    expect(setupSheet({ ...base, lessonSeen: true })).toBeNull();
    // later battles: their lesson only
    expect(setupSheet({ ...base, lesson: lessonFor(2) })).toBe("lesson");
    expect(setupSheet({ ...base, lesson: lessonFor(2), natureSeen: true })).toBe("lesson");
    // the same guards as the lesson sheet: not free play, not a visitor, never over a transaction, not after the career
    expect(setupSheet({ ...base, lesson: null })).toBeNull();
    expect(setupSheet({ ...base, isOwner: false })).toBeNull();
    expect(setupSheet({ ...base, busy: true })).toBeNull();
    expect(setupSheet({ ...base, careerOver: true })).toBeNull();
  });

  it("the nature step never blocks the first battle: Skip at once, Next once answered, failed or slow", () => {
    expect(natureStepActions({ asked: false, answer: null, waitedMs: 0 })).toEqual({ next: false, skip: true, slow: false });
    // asked and waiting: still Skip, until the relayer is slow
    expect(natureStepActions({ asked: true, answer: null, waitedMs: NATURE_STEP_SLOW_MS - 1000 })).toEqual({ next: false, skip: true, slow: false });
    expect(natureStepActions({ asked: true, answer: null, waitedMs: NATURE_STEP_SLOW_MS })).toEqual({ next: true, skip: false, slow: true });
    // any answer: the refusal (the expected one), an error, or the impossible decryption
    for (const answer of ["not-entitled", "error", "decrypted"] as const)
      expect(natureStepActions({ asked: true, answer, waitedMs: NATURE_STEP_SLOW_MS * 2 }), answer).toEqual({ next: true, skip: false, slow: false });
    expect(NATURE_STEP_SLOW_MS).toBeGreaterThanOrEqual(10_000);
    expect(NATURE_STEP_SLOW_MS).toBeLessThanOrEqual(20_000);
  });

  it("the step's answer: one short proof line, the relayer's full answer behind a toggle", () => {
    const raw =
      "NotEntitledError [NOT_ENTITLED] Account 0xd475678B3E56e96d7791322e135e1F2cF11CC462 is not entitled to decrypt encrypted value 0x0aeceb66 on contract 0xdF034c5B. Version: @fhevm/sdk@0.14.8";
    expect(relayerProof(raw)).toBe("Relayer answer: NOT_ENTITLED");
    // a refusal classified without the code in its words, or without words at all
    expect(relayerProof("not authorized to decrypt handle")).toBe("Relayer answer: not entitled");
    expect(relayerProof(undefined)).toBe("Relayer answer: not entitled");
    expect([NATURE_STEP.more, NATURE_STEP.less]).toEqual(["Show the relayer's full answer", "Hide the relayer's full answer"]);
  });

  it("after battle 1, lesson 1 does not ask for the press again when the step showed the refusal", () => {
    const one = lessonFor(1)!;
    const seen = lessonAfter(one, true);
    expect(seen.after[0]).toBe(NATURE_SEEN_AFTER);
    expect(NATURE_SEEN_AFTER).toBe("You saw it before this battle: the relayer's refusal is a real permission error.");
    expect(seen.after.join(" ")).not.toMatch(/press/i);
    expect(seen.after.slice(1)).toEqual(one.after.slice(1));
    expect(seen.afterHighlight).toBeUndefined();
    expect({ ...seen, after: one.after, afterHighlight: one.afterHighlight }).toEqual(one);
    // skipped (or failed): the card stays as it was; other lessons never change
    expect(lessonAfter(one, false)).toBe(one);
    for (const l of LESSONS.slice(1)) expect(lessonAfter(l, true)).toBe(l);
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
