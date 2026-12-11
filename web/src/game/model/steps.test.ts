import { describe, expect, it } from "vitest";
import { advance, startAction, visiblePhases } from "../../tx/status";
import { SOCKETS, stepSockets, stripLayout } from "./steps";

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

describe("a shorter steps strip ends on the drawn end socket", () => {
  const WIDTH = 900;
  const CENTRES: [number, number][] = [[50, 50], [243.5, 50], [449.5, 50], [655.5, 50], [849, 50]];

  it("all five sockets: the drawing as it is", () => {
    const l = stripLayout(WIDTH, CENTRES, 5);
    expect(l.total).toBe(900);
    expect(l.pieces).toEqual([{ from: 0, to: 900, at: 0 }]);
    expect(l.xs).toEqual([50, 243.5, 449.5, 655.5, 849]);
  });

  it("three sockets: the first two with half a bar, then the drawing's last socket with its half bar", () => {
    const l = stripLayout(WIDTH, CENTRES, 3);
    // cut in the middle of the bar after socket 2 (346.5) and in the middle of the bar before socket 5 (752.25)
    expect(l.pieces).toEqual([
      { from: 0, to: 346.5, at: 0 },
      { from: 752.25, to: 900, at: 346.5 },
    ]);
    expect(l.total).toBeCloseTo(346.5 + 147.75);
    expect(l.xs).toEqual([50, 243.5, 346.5 + (849 - 752.25)]);
    // the row is symmetric: as much drawing left of the first socket as right of the last (the drawing's own 1 px apart)
    expect(Math.abs(l.xs[0]! - (l.total - l.xs[2]!))).toBeLessThanOrEqual(1);
  });

  it("four and two sockets follow the same rule; one socket is the drawing's first piece only", () => {
    const four = stripLayout(WIDTH, CENTRES, 4);
    expect(four.pieces[0]).toEqual({ from: 0, to: 552.5, at: 0 });
    expect(four.xs[3]).toBeCloseTo(552.5 + 96.75);
    const two = stripLayout(WIDTH, CENTRES, 2);
    expect(two.pieces[0]).toEqual({ from: 0, to: 146.75, at: 0 });
    expect(two.xs).toEqual([50, 146.75 + 96.75]);
    expect(Math.abs(two.xs[0]! - (two.total - two.xs[1]!))).toBeLessThanOrEqual(1);
    const one = stripLayout(WIDTH, CENTRES, 1);
    expect(one.pieces).toHaveLength(1);
    expect(one.xs).toEqual([50]);
  });
});
