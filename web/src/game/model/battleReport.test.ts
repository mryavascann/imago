import { describe, expect, it } from "vitest";
import { LABEL, NOTES_HINT_TIMES, notesHint, sealedSetupView, SETUP_MISSING } from "./battleReport";

const setup = { stats: [6, 3, 4, 3], focus: 2, evolve: { evolve: false, guessElement: 0, guessAffinity: 0 } };

describe("the two names: this battle, and the career's table", () => {
  it("are one pair, and each says what it is", () => {
    expect(LABEL.report).toBe("Battle report");
    expect(LABEL.notes).toBe("Career notes");
  });
});

describe("sealedSetupView: the setup the player sealed, at the top of the battle report", () => {
  it("shows the four numbers in stat order and the focus", () => {
    expect(sealedSetupView("challenger", setup)).toEqual({
      kind: "setup",
      stats: [
        { stat: 0, name: "Power", value: 6 },
        { stat: 1, name: "Armor", value: 3 },
        { stat: 2, name: "Speed", value: 4 },
        { stat: 3, name: "HP", value: 3 },
      ],
      focus: { stat: 2, name: "Speed" },
    });
  });
  it("says in one line when this browser does not have it (sealed elsewhere, or storage cleared)", () => {
    expect(sealedSetupView("challenger", null)).toEqual({ kind: "missing", text: SETUP_MISSING });
    expect(sealedSetupView("challenger", { ...setup, stats: [1, 2] })).toEqual({ kind: "missing", text: SETUP_MISSING });
    expect(sealedSetupView("challenger", { ...setup, focus: 7 })).toEqual({ kind: "missing", text: SETUP_MISSING });
  });
  it("shows nothing to a defender or a spectator (the setup of the battle was not theirs to seal here)", () => {
    expect(sealedSetupView("defender", setup)).toBeNull();
    expect(sealedSetupView("spectator", setup)).toBeNull();
  });
});

describe("notesHint: the way to the career notes, pointed out after the first two battles only", () => {
  it("shows for the first two battles, then never again", () => {
    let shown: number[] = [];
    const seen: boolean[] = [];
    for (const id of [11, 12, 13, 14]) {
      const h = notesHint(shown, id);
      seen.push(h.show);
      shown = h.shown;
    }
    expect(seen).toEqual([true, true, false, false]);
    expect(shown).toHaveLength(NOTES_HINT_TIMES);
  });
  it("keeps showing for a battle it was already shown for (a reopened panel, a reload)", () => {
    expect(notesHint([11, 12], 12)).toEqual({ show: true, shown: [11, 12] });
    expect(notesHint([11], 11)).toEqual({ show: true, shown: [11] });
  });
});
