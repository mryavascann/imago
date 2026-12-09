// A first game never flees (the hunchling evolves at the end of its life whatever its hearts): no text a first-game
// player is shown may threaten it. Free play still flees, and says so.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { careerFromChain, gateFor, heartsView, lastHeartWarning, LAST_HEART_TEXT, type HeartsView } from "./career";
import { FIRST_GAME_HEARTS_LINE, FREE_PLAY_HEARTS_LINE, heartsTerm, TERMS } from "./terms";
import { INTRO_FRAMES, LESSONS } from "./tutorial";
import type { Creature } from "../types";

const FLEE = /\bfle(e|es|eing|d)\b/i;

const creature = (over: Partial<Creature>): Creature =>
  ({
    id: 1,
    owner: "0x0000000000000000000000000000000000000001",
    mode: 0,
    seed: false,
    status: "active",
    battlesPlayed: 0,
    wins: 0,
    hearts: 4,
    evolvedAt: 0,
    evoClass: "none",
    element: 0,
    guessElement: 0,
    guessAffinity: 0,
    lastBattleSettled: true,
    opponent: 2,
    ...over,
  }) as unknown as Creature;

describe("first-game copy never says the hunchling flees", () => {
  it("the hearts hint, the hearts line and the last-heart warning", () => {
    for (const hearts of [4, 3, 2, 1, 0]) {
      const view: HeartsView = heartsView(creature({ mode: 0, hearts, battlesPlayed: 5 }), null);
      expect(view.mode).toBe("firstGame");
      const t = TERMS[heartsTerm(view.mode)];
      expect(`${t.title} ${t.text}`).not.toMatch(FLEE);
      // a first game gets no last-heart warning at all, whatever the gate
      expect(lastHeartWarning(view.mode, true)).toBeNull();
      expect(lastHeartWarning(view.mode, false)).toBeNull();
    }
    expect(FIRST_GAME_HEARTS_LINE).not.toMatch(FLEE);
    expect(FIRST_GAME_HEARTS_LINE).toMatch(/always evolves by the end/);
  });

  it("the tutorial lessons, the intro and the evolution gate lines", () => {
    for (const l of LESSONS) for (const line of [l.title, ...l.before, ...l.after]) expect(line, `lesson ${l.battle}`).not.toMatch(FLEE);
    for (const f of INTRO_FRAMES) expect(`${f.title} ${f.text}`).not.toMatch(FLEE);
    for (let played = 0; played <= 6; played++)
      for (const wins of [0, Math.min(played, 2)]) {
        const g = gateFor(careerFromChain(creature({ mode: 0, battlesPlayed: played, wins, hearts: 1 })));
        expect(`${g.headline} ${g.detail} ${g.text}`, `battle ${played}`).not.toMatch(FLEE);
      }
  });

  it("How to play: the first-game section never says flee; free play does", () => {
    const src = readFileSync(fileURLToPath(new URL("../../pages/HowToPlay.tsx", import.meta.url)), "utf8");
    const first = src.slice(src.indexOf("<h2>Your first game</h2>"), src.indexOf("<h2>Three ways to evolve</h2>"));
    expect(first.length).toBeGreaterThan(500);
    expect(first).not.toMatch(FLEE);
    const free = src.slice(src.indexOf("<h2>After your first game</h2>"), src.indexOf("<h2>What is hidden from whom</h2>"));
    expect(free).toMatch(/flees/);
  });

  it("free play still warns and explains fleeing", () => {
    const view = heartsView(creature({ mode: 1, hearts: 1, battlesPlayed: 3 }), null);
    expect(TERMS[heartsTerm(view.mode)].text).toMatch(/flees/);
    expect(FREE_PLAY_HEARTS_LINE).toMatch(/flees/);
    expect(lastHeartWarning("free", false)).toBe(LAST_HEART_TEXT);
    expect(lastHeartWarning("free", true)).toMatch(/Evolving in this battle would save it/);
  });
});
