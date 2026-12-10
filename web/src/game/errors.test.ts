// An id that does not exist is a final answer: the screen offers no "Try again" and no technical detail for it.
import { describe, expect, it } from "vitest";
import { explainError, GameError } from "./errors";

describe("explainError: an unknown id is final", () => {
  it("marks UnknownCreature and UnknownBattle as final", () => {
    expect(explainError(new GameError("UnknownCreature"))).toMatchObject({ message: "There is no creature with this number.", final: true });
    expect(explainError(new GameError("UnknownBattle"))).toMatchObject({ message: "There is no battle with this number.", final: true });
  });
  it("leaves other failures retryable", () => {
    expect(explainError(new GameError("NoRivals")).final).toBeFalsy();
    expect(explainError(new Error("socket hang up")).final).toBeFalsy();
  });
});
