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

describe("explainError: a node's own refusal is said plainly", () => {
  it("does not show the provider library's wording for an RPC error it could not classify", () => {
    const pruned = Object.assign(new Error("could not coalesce error (error={ \"code\": 4444, \"message\": \"pruned history unavailable\" }, code=UNKNOWN_ERROR)"), { code: "UNKNOWN_ERROR" });
    const ex = explainError(pruned);
    expect(ex.message).toBe("A Sepolia node could not answer this request. Try again in a moment.");
    expect(ex.actions).toEqual(["retry"]);
    expect(ex.message).not.toMatch(/coalesce|UNKNOWN_ERROR/);
  });
});
