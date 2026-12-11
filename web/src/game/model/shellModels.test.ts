import { describe, expect, it } from "vitest";
import { armedFor, armedSummary, evolveRequestFor, guessBlocker, type ArmedEvolution } from "./armed";
import { rankHall } from "./hall";
import { placeHref, sceneFor } from "./scene";
import { nestCtaLabel, villageView, type VillageCreature, type VillageState } from "./village";
import type { WatchCareer } from "./watch";
import { NO_EVOLVE } from "../types";

describe("sceneFor: every route resolves to its scene", () => {
  it.each([
    ["/", "village", "bare", null],
    ["/nest", "nest", "bare", "nest"],
    ["/setup/12", "setup", "window", "arena"],
    ["/arena/34", "arena", "bare", "arena"],
    ["/arena/pending", "arena", "bare", "arena"],
    ["/lab", "lab", "window", "lab"],
    ["/lab/12", "lab", "window", "lab"],
    ["/notes", "notes", "window", "notes"],
    ["/hall", "hall", "window", "hall"],
    ["/watch", "hall", "window", "hall"],
    ["/card/7", "card", "window", "nest"],
    ["/card/7/", "card", "window", "nest"],
    ["/how-to-play", "help", "window", null],
    ["/ranked", "ranked", "window", "rankedGate"],
    ["/dev/arena", "dev", "window", null],
    ["/nowhere", "missing", "window", null],
  ])("%s", (path, id, frame, place) => {
    const s = sceneFor(path);
    expect([s.id, s.frame, s.place]).toEqual([id, frame, place]);
  });
  it("titles name the creature of a deep link", () => {
    expect(sceneFor("/card/7").title).toMatch(/#7/);
    expect(sceneFor("/watch").title).toBe("Hall of verified careers");
  });
  it("places lead to their scenes; the locked ranked gate leads nowhere", () => {
    expect(placeHref("arena", 5)).toBe("/setup/5");
    expect(placeHref("arena", null)).toBe("/nest");
    expect(placeHref("lab", 5)).toBe("/lab/5");
    expect(placeHref("rankedGate", 5)).toBeNull();
    // with a season vault configured the gate opens the ranked season screen
    expect(placeHref("rankedGate", 5, true)).toBe("/ranked");
    expect(placeHref("nest", null, true)).toBe("/nest");
  });
});

const armed = (over: Partial<ArmedEvolution> = {}): ArmedEvolution => ({ creatureId: 3, forBattle: 4, guessElement: 3, guessAffinity: 2, when: "now", ...over });

describe("armed evolution", () => {
  it("belongs to one creature and one battle", () => {
    expect(armedFor(armed(), 3, 4)).not.toBeNull();
    expect(armedFor(armed(), 3, 5)).toBeNull();
    expect(armedFor(armed(), 9, 4)).toBeNull();
    expect(armedFor(null, 3, 4)).toBeNull();
  });
  it("rides with the battle only while the gate is open", () => {
    expect(evolveRequestFor(armed(), true, false)).toEqual({ evolve: true, guessElement: 3, guessAffinity: 2 });
    expect(evolveRequestFor(armed(), false, false)).toEqual(NO_EVOLVE);
    expect(evolveRequestFor(null, true, false)).toEqual(NO_EVOLVE);
  });
  it("first game, battle 6: end-of-life guesses ride without evolving; evolving now still works", () => {
    expect(evolveRequestFor(armed({ when: "endOfLife" }), true, true)).toEqual({ evolve: false, guessElement: 3, guessAffinity: 2 });
    expect(evolveRequestFor(armed({ when: "now" }), true, true).evolve).toBe(true);
    expect(guessBlocker(null, true)).toMatch(/Lab/);
    expect(guessBlocker(armed(), true)).toBeNull();
    expect(guessBlocker(null, false)).toBeNull();
  });
  it("summary line names the guesses", () => {
    expect(armedSummary(armed(), true, false)).toBe("Evolution armed: Water / Speed — sealed with this battle");
    expect(armedSummary(null, true, false)).toBe("No evolution in this battle");
    expect(armedSummary(armed({ when: "endOfLife" }), true, true)).toMatch(/^End-of-life guesses: Water \/ Speed/);
  });
});

const creature = (over: Partial<VillageCreature> = {}): VillageCreature => ({
  id: 5,
  firstGame: true,
  nextBattle: 3,
  unread: null,
  careerOver: false,
  fled: false,
  needsRival: false,
  gateOpen: false,
  armed: false,
  newNotes: 0,
  ...over,
});
const village = (over: Partial<VillageState> = {}): VillageState => ({ connected: true, firstGameOpen: false, inFlight: false, current: creature(), newCards: 0, ...over });

describe("village: dots, lab look, primary action", () => {
  it("no creature: the Nest is the call to action", () => {
    const v = villageView(village({ current: null, firstGameOpen: true }));
    expect(v.cta).toEqual({ place: "nest", label: "Start your first game", to: "/nest" });
    expect(v.dots.nest).toBe(true);
    expect(v.lab).toBe("dim");
  });
  it("a creature in play: the next battle in the Arena", () => {
    const v = villageView(village());
    expect(v.cta).toEqual({ place: "arena", label: "Battle 3", to: "/setup/5" });
    expect(v.dots.arena).toBe(false);
  });
  it("an unread battle and a battle on its way light the Arena", () => {
    expect(villageView(village({ current: creature({ unread: { battleId: 40, battleNo: 2 } }) })).cta.to).toBe("/arena/40");
    const flying = villageView(village({ inFlight: true }));
    expect(flying.cta.to).toBe("/arena/pending");
    expect(flying.dots.arena).toBe(true);
  });
  it("the Lab glows when the gate opens and is flagged once armed", () => {
    const open = villageView(village({ current: creature({ gateOpen: true }) }));
    expect([open.lab, open.dots.lab]).toEqual(["glow", true]);
    const set = villageView(village({ current: creature({ gateOpen: true, armed: true }) }));
    expect([set.lab, set.dots.lab]).toEqual(["armed", false]);
  });
  it("career over: finish from the Arena; new notes and cards get dots; ranked never", () => {
    const v = villageView(village({ current: creature({ careerOver: true, newNotes: 1 }), newCards: 1 }));
    expect(v.cta.label).toBe("Finish the first game");
    expect(v.dots).toMatchObject({ arena: true, notes: true, nest: true, rankedGate: false });
  });
});

const career = (id: number, scoreX2: number, block: number, over: Partial<WatchCareer> = {}, mode = 0): WatchCareer =>
  ({
    creature: { id, owner: `0x${id}`, mode, evoClass: "plain", retired: { reason: "finished", scoreX2, txHash: "0x", block } },
    battles: [],
    verified: 6,
    total: 6,
    fullyVerified: true,
    published: true,
    wins: 3,
    ...over,
  }) as unknown as WatchCareer;

describe("Hall of verified careers", () => {
  it("only 6/6 verified careers, best score first, earlier finish wins ties", () => {
    const rows = rankHall([
      career(1, 10, 500),
      career(2, 14, 900),
      career(3, 10, 300),
      career(4, 30, 100, { fullyVerified: false, verified: 5 }),
      career(5, 30, 100, { total: 4, verified: 4 }),
    ]);
    expect(rows.map((r) => [r.rank, r.creatureId])).toEqual([
      [1, 2],
      [2, 3],
      [3, 1],
    ]);
  });
  it("filters by mode and tags every row", () => {
    const all = [career(1, 10, 1, {}, 0), career(2, 12, 2, {}, 1)];
    expect(rankHall(all, "free").map((r) => [r.creatureId, r.mode, r.rank])).toEqual([[2, "free", 1]]);
    expect(rankHall(all, "firstGame").map((r) => r.mode)).toEqual(["firstGame"]);
  });
});

describe("the way to the Nest: one wording for a newcomer and a returning player", () => {
  it("first game still open (or unknown): start it; played already: hatch an egg", () => {
    expect(nestCtaLabel(true)).toBe("Start your first game");
    expect(nestCtaLabel(false)).toBe("Hatch an egg");
    expect(villageView(village({ current: null, firstGameOpen: false })).cta.label).toBe(nestCtaLabel(false));
  });
});
