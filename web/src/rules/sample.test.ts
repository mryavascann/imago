import { describe, expect, it } from "vitest";
import { runSampleBattle } from "./sample";

describe("@imago/rules inside the web package", () => {
  it("runs battle(...) through the same import the browser bundle uses", () => {
    const r = runSampleBattle();
    expect(r.valid).toBe(true);
    expect(["challenger", "defender"]).toContain(r.winner);
    expect(r.relation).toBe("superior"); // Fire vs Grass
    expect(r.hpLeft.challenger).toBeTypeOf("number");
  });
});
