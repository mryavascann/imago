import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { attunedNote, CLUE_HOW, CLUE_NEXT, clueFor, NO_ATTUNED_LINE, otherClue, outcomeOf } from "./outcome";
import type { Step } from "./script";
import { ANY_SCENARIO, simulate, type End } from "./sim";

const strike = (by: "me" | "rival", compare?: "above" | "inside" | "below"): Step => ({
  kind: "strike",
  round: 1,
  by,
  label: "8–9",
  bucket: 4,
  crit: false,
  surge: false,
  effectiveness: null,
  expected: compare ? { label: "6–9", compare } : null,
});
const first: Step = { kind: "first", who: "me", surge: false };

describe("the other clue under “No 'Attuned!'” (first game only)", () => {
  it("is for the owner's first game only: never free play, ranked play, a defence or a replay", () => {
    expect(clueFor({ firstGame: true, battleNo: 1, role: "challenger" })).toBe("next");
    for (const battleNo of [2, 3, 4, 5, 6]) expect(clueFor({ firstGame: true, battleNo, role: "challenger" })).toBe("now");
    for (const battleNo of [1, 2, 6]) {
      // a career after the first game (free play, a ranked season ticket): no sentence at all
      expect(clueFor({ firstGame: false, battleNo, role: "challenger" })).toBeUndefined();
      expect(clueFor({ firstGame: true, battleNo, role: "defender" })).toBeUndefined();
      expect(clueFor({ firstGame: true, battleNo, role: "spectator" })).toBeUndefined();
    }
  });

  it("a non-first-game battle result does not show the sentence, whatever the battle showed", () => {
    const shown = [first, strike("me", "above"), strike("rival"), strike("me", "inside")];
    const bare = [first, strike("me"), strike("rival")];
    for (const steps of [shown, bare])
      for (const battleNo of [1, 2, 4]) {
        const when = clueFor({ firstGame: false, battleNo, role: "challenger" });
        expect(when ? otherClue(steps, "plain", when) : null).toBeNull();
      }
    // the playback says it only when asked (BattlePlayback's `clue`), and only the Arena asks, through clueFor
    const src = (f: string) => readFileSync(fileURLToPath(new URL(`../../${f}`, import.meta.url)), "utf8");
    expect(src("components/game/arena/BattlePlayback.tsx")).toMatch(/clue \? otherClue\(steps, me\.look, clue\) : null/);
    expect(src("pages/game/Arena.tsx")).toMatch(/clue=\{clueFor\(\{ firstGame: isFirstGame\(c\), battleNo: b\.battleNo, role \}\)\}/);
    for (const f of ["pages/Watch.tsx", "pages/dev/DevArena.tsx"]) expect(src(f), f).not.toMatch(/\bclue=/);
  });

  it("is said only where the 'no Attuned!' line is (never after Attuned!, never for Radiant)", () => {
    const steps = [first, strike("me", "above"), strike("rival")];
    expect(otherClue([first, { kind: "attuned" }, strike("me", "above")], "plain", "now")).toBeNull();
    expect(otherClue(steps, "radiant", "now")).toBeNull();
    expect(otherClue(steps, "plain", "now")).toBe(CLUE_HOW);
    expect(otherClue(steps, "scarred", "now")).toBe(CLUE_HOW);
  });

  it("explains how to read what is shown and adds nothing: the same words whatever the hits did", () => {
    const at = (...c: ("above" | "inside" | "below")[]) => otherClue([first, ...c.flatMap((x) => [strike("me", x), strike("rival")])], "plain", "now");
    for (const hits of [["above", "inside", "above"], ["inside", "below", "inside"], ["above"], ["below"], ["above", "above", "above"]] as const)
      expect(at(...hits)).toBe("The other clue is “expected”: compare each hit you land with it, battle after battle.");
    // engine battles without "Attuned!": the line never depends on the hidden nature or on the hits
    const lines = new Set<string | null>();
    for (let seed = 1; seed < 60; seed++) {
      const b = simulate({ ...ANY_SCENARIO, seed, attuned: "no" });
      if (b) lines.add(otherClue(b.steps, "plain", "now"));
    }
    expect([...lines]).toEqual([CLUE_HOW]);
    for (const l of [CLUE_HOW, CLUE_NEXT]) {
      expect(l).not.toMatch(/\d/);
      expect(l).not.toMatch(/match|affinity|right|wrong|focus|element|arena|above|below/i);
    }
  });

  it("battle 1 (no “expected” on screen yet): it comes next battle; elsewhere without “expected”: nothing", () => {
    const steps = [first, strike("me"), strike("rival"), strike("me")];
    expect(otherClue(steps, "plain", "next")).toBe(CLUE_NEXT);
    expect(CLUE_NEXT).toBe("The other clue comes next battle: each hit you land will show next to “expected”.");
    // a setup sealed in another browser: the hits show no “expected”, so there is nothing to compare on this screen
    expect(otherClue(steps, "plain", "now")).toBeNull();
  });
});

const run = (end: End, seed = 4) => simulate({ ...ANY_SCENARIO, end, seed })!;

describe("why did I win or lose", () => {
  it("names the knockout", () => {
    const ko = run("koRival2");
    expect(outcomeOf({ steps: ko.steps, won: ko.result.challengerWins, role: "challenger" })).toMatchObject({ won: true, kind: "koByMe", reason: "You knocked the rival out." });
    const me = run("koMe3");
    expect(outcomeOf({ steps: me.steps, won: me.result.challengerWins, role: "challenger" })).toMatchObject({ won: false, kind: "koOnMe" });
  });

  it("explains a loss on points without showing the rival's HP", () => {
    for (let seed = 1; seed < 20; seed++) {
      const b = run("lossPoints", seed);
      const o = outcomeOf({ steps: b.steps, won: false, role: "challenger" });
      expect(o.kind).toBe("points");
      expect(o.reason).toMatch(/^Nobody fainted: the creature with more HP left wins — the rival had more/);
      expect(o.reason).not.toMatch(/\d/);
    }
  });

  it("calls a tie a tie when the exact HP is known, and the defender wins it", () => {
    const b = run("tie");
    expect(b.result.challengerWins).toBe(false);
    const o = outcomeOf({ steps: b.steps, won: false, role: "challenger", hpLeft: b.hpLeft });
    expect(o.kind).toBe("tie");
    expect(o.reason).toMatch(/tie goes to the defender/);
  });

  it("keeps its own lines for invalid setups", () => {
    const b = run("any");
    expect(outcomeOf({ steps: b.steps, won: false, role: "challenger", valid: { me: false, rival: true } }).kind).toBe("invalidMe");
    expect(outcomeOf({ steps: b.steps, won: true, role: "challenger", valid: { me: true, rival: false } }).kind).toBe("invalidRival");
  });

  it("says the same 'no Attuned!' line whether or not the focus matched, and never for Radiant", () => {
    const shown = simulate({ ...ANY_SCENARIO, seed: 3, attuned: "yes" })!;
    expect(attunedNote(shown.steps, "plain")).toBeNull();
    let matched: string | null | undefined;
    let missed: string | null | undefined;
    for (let seed = 1; seed < 200 && (matched === undefined || missed === undefined); seed++) {
      const b = simulate({ ...ANY_SCENARIO, seed, attuned: "no" });
      if (!b) continue;
      const c = b.input.challenger as { focus: number; affinity?: number };
      if (c.affinity === undefined) continue;
      if (c.focus === c.affinity) matched ??= attunedNote(b.steps, "plain");
      else missed ??= attunedNote(b.steps, "scarred");
    }
    expect(matched).toBe(NO_ATTUNED_LINE);
    expect(missed).toBe(NO_ATTUNED_LINE);
    expect(NO_ATTUNED_LINE).toBe("No 'Attuned!' this time. It shows only half the time even when your focus is right.");
    const radiant = simulate({ ...ANY_SCENARIO, seed: 5, evolution: "radiant" })!;
    expect(attunedNote(radiant.steps, "radiant")).toBeNull();
  });

  it("speaks to the defender too", () => {
    const b = run("winPoints");
    expect(outcomeOf({ steps: b.steps, won: true, role: "defender" }).headline).toBe("Your creature defended and won.");
  });
});
