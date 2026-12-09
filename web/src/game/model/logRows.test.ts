import { describe, expect, it } from "vitest";
import { logRow } from "./logRows";
import { ANY_SCENARIO, simulate } from "./sim";

describe("battle log rows", () => {
  it("are short rows with an icon, never sentences", () => {
    for (let seed = 1; seed < 30; seed++) {
      const b = simulate({ ...ANY_SCENARIO, seed });
      if (!b) continue;
      for (const s of b.steps) {
        const r = logRow(s, "Hunchling #7");
        expect(r.text.length, r.text).toBeLessThanOrEqual(26);
        expect(r.text, r.text).not.toMatch(/[.:;]\s*$|\. /);
        for (const c of r.chips) expect(c.text.length, c.text).toBeLessThanOrEqual(20);
        if (!r.heading && s.kind !== "faint" && s.kind !== "noStrike") expect(r.icon, s.kind).not.toBeNull();
      }
    }
  });

  it("keeps the signs as chips with their hints", () => {
    const strike = { kind: "strike", by: "me", label: "12–13", crit: true, surge: true, effectiveness: "Very effective", expected: { label: "6–11", compare: "above" } } as const;
    const r = logRow(strike as never, "x");
    expect(r.text).toBe("You hit 12–13");
    expect(r.chips.map((c) => c.term)).toEqual(["surge", "crit", "effectiveness", "expected"]);
    expect(r.chips[3]).toMatchObject({ text: "↑ exp. 6–11", tone: "above" });
    expect(logRow({ kind: "attuned" } as never, "x").text).toBe("Attuned!");
  });
});
