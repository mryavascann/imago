import { readFileSync } from "node:fs";
import { SETUP_BUDGET } from "@imago/rules";
import { describe, expect, it } from "vitest";
import { HOW_FOOT, HOW_STEPS, hasPlayed, howCardShows, playedHere, type HowCardInput } from "./howItWorks";

/** A first visit: no wallet, nothing kept in this browser, the village leads to the Nest. */
const newcomer: HowCardInput = { done: false, playedHere: false, wallet: "none", creatures: null, firstGameOpen: undefined, ctaToNest: true };

describe("How it works: the four steps", () => {
  it("are four, in the order of a career: hidden nature, setup, signs, evolution", () => {
    expect(HOW_STEPS.map((s) => s.key)).toEqual(["hidden", "setup", "signs", "evolve"]);
  });

  it("say what is hidden, what you do, what you read and what you decide", () => {
    const [hidden, setup, signs, evolve] = HOW_STEPS.map((s) => `${s.title} ${s.line}`);
    expect(hidden).toMatch(/element/i);
    expect(hidden).toMatch(/affinity/i);
    expect(hidden).toMatch(/even from you/i);
    expect(setup).toContain(String(SETUP_BUDGET));
    expect(setup).toMatch(/focus/i);
    expect(signs).toMatch(/expected/);
    expect(signs).toContain("“Attuned!”");
    for (const cls of ["Radiant", "Plain", "Scarred"]) expect(evolve).toContain(cls);
    expect(HOW_FOOT).toMatch(/first game teaches/i);
  });

  it("read in under 15 seconds: short titles, one short line each", () => {
    for (const s of HOW_STEPS) {
      expect(s.title.split(" ").length, s.title).toBeLessThanOrEqual(4);
      expect(s.line.split(" ").length, s.line).toBeLessThanOrEqual(16);
    }
    const words = [...HOW_STEPS.flatMap((s) => [s.title, s.line]), HOW_FOOT].join(" ").split(/\s+/).length;
    // about 4 words a second for glanceable text, with the drawings carrying the rest
    expect(words).toBeLessThanOrEqual(70);
  });

  it("never apologise or talk about weaknesses", () => {
    const all = [...HOW_STEPS.flatMap((s) => [s.title, s.line]), HOW_FOOT].join(" ");
    expect(all).not.toMatch(/sorry|unfortunately|limitation|not yet|beta|bug/i);
  });
});

describe("How it works: when the village card shows", () => {
  it("shows to a newcomer: no wallet, nothing played in this browser, never closed", () => {
    expect(howCardShows(newcomer)).toBe(true);
  });

  it("never again once closed (or the full guide opened): the flag kept in this browser", () => {
    expect(howCardShows({ ...newcomer, done: true })).toBe(false);
  });

  it("not for a player this browser has seen play (a lesson, notes, a card, a watched battle)", () => {
    expect(howCardShows({ ...newcomer, playedHere: true })).toBe(false);
  });

  it("not while the village leads elsewhere (a creature in play, a battle on its way)", () => {
    expect(howCardShows({ ...newcomer, ctaToNest: false })).toBe(false);
  });

  it("waits while a remembered wallet reconnects (no flash for a returning player)", () => {
    expect(howCardShows({ ...newcomer, wallet: "reconnecting" })).toBe(false);
  });

  it("a connected wallet: only once its creatures are known to be none and its first game open", () => {
    const connected = { ...newcomer, wallet: "connected" as const };
    expect(howCardShows({ ...connected, creatures: null, firstGameOpen: undefined })).toBe(false);
    expect(howCardShows({ ...connected, creatures: 0, firstGameOpen: undefined })).toBe(false);
    expect(howCardShows({ ...connected, creatures: null, firstGameOpen: true })).toBe(false);
    expect(howCardShows({ ...connected, creatures: 0, firstGameOpen: true })).toBe(true);
    expect(howCardShows({ ...connected, creatures: 2, firstGameOpen: true })).toBe(false);
    expect(howCardShows({ ...connected, creatures: 0, firstGameOpen: false })).toBe(false);
  });
});

describe("How it works: who has played", () => {
  it("a wallet with any creature, or whose first game is used, has played (the card is then put away for good)", () => {
    expect(hasPlayed({ creatures: 1, firstGameOpen: true })).toBe(true);
    expect(hasPlayed({ creatures: 0, firstGameOpen: false })).toBe(true);
    expect(hasPlayed({ creatures: 0, firstGameOpen: true })).toBe(false);
    expect(hasPlayed({ creatures: null, firstGameOpen: undefined })).toBe(false);
  });

  it("this browser's own memory of play: a dismissed lesson, opened notes or card, a watched battle", () => {
    expect(playedHere({ notes: {}, cards: [] })).toBe(false);
    expect(playedHere({ notes: {}, cards: [], lessons: {}, watched: [] })).toBe(false);
    expect(playedHere({ notes: {}, cards: [], lessons: { 12: 1 } })).toBe(true);
    expect(playedHere({ notes: { 12: 2 }, cards: [] })).toBe(true);
    expect(playedHere({ notes: {}, cards: [7] })).toBe(true);
    expect(playedHere({ notes: {}, cards: [], watched: [301] })).toBe(true);
  });
});

describe("How it works: the village card never stands in the way of the start button", () => {
  const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const card = src("components/game/HowItWorks.tsx");
  const css = src("howItWorks.css");
  const shell = src("shell.css");

  it("is not a dialog and has no primary button: the call to action stays the one primary and takes the focus after the entry screen", () => {
    const body = card.slice(card.indexOf("export function HowItWorksCard"));
    expect(body).not.toMatch(/role="dialog"|aria-modal/);
    expect(body).not.toMatch(/className="[^"]*\bprimary\b/);
    expect(body).toMatch(/to="\/how-to-play"/);
  });

  it("is drawn under the call to action (lower z-index than .village-cta)", () => {
    const z = (text: string, selector: string) => Number(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{[^}]*?z-index: (\\d+)`).exec(text)?.[1]);
    expect(z(css, ".village .hiw-card")).toBeLessThan(z(shell, ".village-cta"));
  });

  it("is put away on a phone held sideways, where it could only cover the bottom row", () => {
    expect(css).toMatch(/@container scene \(max-height: 430px\) and \(orientation: landscape\) \{\s*\.village \.hiw-card \{ display: none; \}/);
  });
});
