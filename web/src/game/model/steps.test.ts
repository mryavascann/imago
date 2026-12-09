import { describe, expect, it } from "vitest";
import { advance, startAction, visiblePhases } from "../../tx/status";
import { SOCKETS, stepSockets } from "./steps";

describe("transaction steps on the drawn strip", () => {
  it("maps encrypting → sign → sent → confirmed → decrypting onto the five sockets", () => {
    const phases = visiblePhases("encrypting", true);
    let s = startAction("encrypting", 0);
    expect(stepSockets(phases, s).map((x) => x.label)).toEqual(["Encrypt", "Sign", "Sent", "Confirmed", "Decrypt"]);
    expect(stepSockets(phases, s).map((x) => x.state)).toEqual(["active", "todo", "todo", "todo", "todo"]);
    s = advance(s, "sent", {}, 10);
    expect(stepSockets(phases, s).map((x) => x.state)).toEqual(["done", "done", "active", "todo", "todo"]);
    s = advance(s, "done", {}, 20);
    expect(stepSockets(phases, s).every((x) => x.state === "done")).toBe(true);
  });

  it("uses the first sockets for a shorter action and marks a failure", () => {
    const phases = visiblePhases("awaiting-signature", false);
    const s = advance(startAction("awaiting-signature", 0), "failed", { error: "x" }, 5);
    const sockets = stepSockets(phases, s);
    expect(sockets.length).toBeLessThanOrEqual(SOCKETS);
    expect(sockets.map((x) => x.label)).toEqual(["Sign", "Sent", "Confirmed"]);
    expect(sockets[0]!.state).toBe("failed");
    expect(stepSockets(phases, undefined).every((x) => x.state === "todo")).toBe(true);
  });
});
