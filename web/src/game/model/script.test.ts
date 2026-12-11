import { battle, bucketLabel, expectedRange, packOwnChallenger, packOwnDefender, packShared, VALID_SETUPS, type Side } from "@imago/rules";
import { describe, expect, it } from "vitest";
import { buildScript, firstWords, ownerView, signsOf, summarizeSigns, toPrivateView, viewFromEngine, type DecryptedView, type Step } from "./script";

let seed = 12345;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed % n;
};
const side = (): Side => ({ setup: [...VALID_SETUPS[rnd(VALID_SETUPS.length)]!], focus: rnd(4), element: rnd(4), affinity: rnd(4) });
const dice = () => ({ hits: Array.from({ length: 6 }, () => rnd(4)), crits: Array.from({ length: 3 }, () => rnd(16)), coins: [rnd(2), rnd(2)] });

function sample() {
  const input = { challenger: side(), defender: side(), arena: rnd(4), dice: dice() };
  const r = battle(input);
  const pv = r.privateView;
  // the packed cleartexts the contract's view handles decrypt to, built with the rules' pack helpers
  const shared = packShared(pv).toString();
  const asChallenger: DecryptedView = { role: "challenger", shared, own: packOwnChallenger(pv) };
  const asDefender: DecryptedView = { role: "defender", shared, own: packOwnDefender(pv) };
  return { input, r, asChallenger, asDefender };
}

const strikes = (steps: Step[]) => steps.filter((s): s is Extract<Step, { kind: "strike" }> => s.kind === "strike");

describe("battle script from the decrypted view", () => {
  it("plays exactly the strikes that happened, in strike order, with the engine's ranges and crits", () => {
    for (let k = 0; k < 300; k++) {
      const { r, asChallenger } = sample();
      const steps = buildScript(ownerView(asChallenger));
      const st = strikes(steps);
      expect(st.length).toBe(r.strikeCount);
      st.forEach((s, i) => {
        const pos = i % 2;
        const firstIsChallenger = r.firstStriker === "challenger";
        const byChallenger = (pos === 0) === firstIsChallenger;
        expect(s.by).toBe(byChallenger ? "me" : "rival");
        expect(s.label).toBe(bucketLabel(r.strikeHits[i]! >> 1));
        const exact = (byChallenger ? r.hits.challenger : r.hits.defender)[Math.floor(i / 2)];
        expect(exact).not.toBeNull();
        expect(s.crit).toBe((byChallenger ? r.crits.challenger : r.crits.defender)[Math.floor(i / 2)]);
      });
      expect(steps[0]).toEqual({ kind: "first", who: r.firstStriker === "challenger" ? "me" : "rival", surge: r.surge as boolean });
    }
  });

  it("tells a faint apart from a weak hit and shows the rival's faint at the right strike", () => {
    let rivalFaints = 0;
    let iFaint = 0;
    for (let k = 0; k < 3000; k++) {
      const { r, asChallenger, asDefender } = sample();
      for (const [d, me] of [[asChallenger, "challenger"], [asDefender, "defender"]] as const) {
        const steps = buildScript(ownerView(d));
        const faints = steps.filter((s) => s.kind === "faint");
        const rivalSide = me === "challenger" ? "defender" : "challenger";
        if (r.strikeCount < 6) {
          // somebody fainted at the last strike, and the next one could not strike
          expect(steps.at(-1)?.kind).toBe("noStrike");
          const fainted = r.fainted[me] ? "me" : "rival";
          expect(faints).toEqual([{ kind: "faint", who: fainted }]);
          expect((steps.at(-1) as { by: string }).by).toBe(fainted);
          if (fainted === "rival") rivalFaints++;
          else iFaint++;
          expect(r.fainted[rivalSide]).toBe(fainted === "rival");
        } else {
          expect(steps.some((s) => s.kind === "noStrike")).toBe(false);
          // a faint at the very last strike is only visible for oneself (own bar)
          expect(faints.length).toBe(r.fainted[me] ? 1 : 0);
        }
      }
    }
    expect(rivalFaints).toBeGreaterThan(10);
    expect(iFaint).toBeGreaterThan(10);
  });

  it("shows the element effect only on the challenger's own hits, and hides Attuned! for a Radiant creature", () => {
    for (let k = 0; k < 300; k++) {
      const { r, asChallenger, asDefender } = sample();
      const c = buildScript(ownerView(asChallenger));
      const text = r.relation === "superior" ? "Very effective" : r.relation === "weak" ? "Not very effective" : null;
      for (const s of strikes(c)) expect(s.effectiveness).toBe(s.by === "me" ? text : null);
      for (const s of strikes(buildScript(ownerView(asDefender)))) expect(s.effectiveness).toBeNull();
      const shown = (r.privateView.extraA & 4) !== 0;
      expect(c.some((s) => s.kind === "attuned")).toBe(shown);
      expect(buildScript(ownerView(asChallenger), { suppressAttuned: true }).some((s) => s.kind === "attuned")).toBe(false);
    }
  });

  it("attaches the expected range to own hits and builds the notes row", () => {
    const { input, asChallenger } = sample();
    const expected = expectedRange({ setup: input.challenger.setup });
    const view = ownerView(asChallenger);
    const steps = buildScript(view, { expected });
    for (const s of strikes(steps)) {
      if (s.by === "me") expect(s.expected?.label).toBe(expected.label);
      else expect(s.expected).toBeNull();
    }
    const signs = signsOf({ battleId: 3, battleNo: 1, arena: 2, view, suppressAttuned: false, expected, setup: input.challenger.setup, focus: 1 });
    expect(signs.myHits.length).toBe(strikes(steps).filter((s) => s.by === "me").length);
    expect(signs.expected).toBe(expected.label);
    expect(signs.first).toBe((steps[0] as { who: string }).who);
    expect(firstWords(signs.first)).toBe(signs.first === "me" ? "You struck first" : "The rival struck first");
    expect(signs.taken.length).toBe(strikes(steps).filter((s) => s.by === "rival").length);
  });

  it("names who struck first in plain words, the same one as the playback's first sticker", () => {
    expect(firstWords("me")).toBe("You struck first");
    expect(firstWords("rival")).toBe("The rival struck first");
    for (let k = 0; k < 40; k++) {
      const { asChallenger } = sample();
      const view = ownerView(asChallenger);
      const steps = buildScript(view);
      const signs = signsOf({ battleId: k, battleNo: 1, arena: 0, view, suppressAttuned: false });
      expect(signs.first).toBe((steps[0] as Extract<Step, { kind: "first" }>).who);
      // the strike order is the same in every round: the first striker opens each round
      const opens = steps.filter((s, i) => s.kind === "strike" && steps[i - 1]?.kind === "round") as Extract<Step, { kind: "strike" }>[];
      for (const s of opens) expect(s.by).toBe(signs.first);
    }
  });

  it("summarizes the notes per focus and per arena", () => {
    const row = (battleNo: number, arena: number, focus: number | undefined, attuned: boolean, compares: ("above" | "inside" | "below")[]) => ({
      battleId: battleNo,
      battleNo,
      arena,
      focus,
      attuned,
      effectiveness: null,
      first: "me" as const,
      surge: false,
      crits: 0,
      taken: [],
      myHits: compares.map((compare) => ({ label: "6–7", crit: false, compare })),
    });
    const s = summarizeSigns([row(1, 2, 0, true, ["above", "inside"]), row(2, 2, 0, false, ["above"]), row(3, 1, 3, false, ["below"]), row(4, 1, undefined, false, [])]);
    expect(s.byFocus).toEqual([
      { focus: 0, battles: 2, attuned: 1, above: 2, hits: 3 },
      { focus: 3, battles: 1, attuned: 0, above: 0, hits: 1 },
    ]);
    expect(s.byArena).toEqual([
      { arena: 1, battles: 2, above: 0, hits: 1 },
      { arena: 2, battles: 2, above: 2, hits: 3 },
    ]);
  });

  it("rejects a malformed view", () => {
    expect(() => ownerView({ role: "challenger", shared: "0x12", own: 0 })).toThrow();
    expect(() => ownerView({ role: "challenger", shared: "12", own: -1 })).toThrow();
  });

  it("unpacks the packed view handles back to the engine's private view (each owner its own part)", () => {
    for (let k = 0; k < 200; k++) {
      const { r, asChallenger, asDefender } = sample();
      const pv = r.privateView;
      expect(toPrivateView(asChallenger)).toEqual({ ...pv, barsB: 0, attunedShownB: 0 });
      expect(toPrivateView(asDefender)).toEqual({ ...pv, barsA: 0, extraA: 0 });
      expect(viewFromEngine(pv, "challenger")).toEqual(asChallenger);
      expect(viewFromEngine(pv, "defender")).toEqual(asDefender);
    }
  });
});
