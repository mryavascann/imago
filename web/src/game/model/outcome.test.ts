import { describe, expect, it } from "vitest";
import { outcomeOf } from "./outcome";
import { ANY_SCENARIO, simulate, type End } from "./sim";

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

  it("speaks to the defender too", () => {
    const b = run("winPoints");
    expect(outcomeOf({ steps: b.steps, won: true, role: "defender" }).headline).toBe("Your creature defended and won.");
  });
});
