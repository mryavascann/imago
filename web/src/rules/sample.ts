// A fixed sample battle through @imago/rules (plain ESM JS that imports JSON with import attributes).
// Used by the diagnostics page and by a unit test to prove the rules engine runs inside the web bundle.
import { battle, isValidSetup } from "@imago/rules";

export const SAMPLE_INPUT = {
  challenger: { setup: [6, 2, 4, 4], focus: 0, element: 0, affinity: 0 },
  defender: { setup: [3, 5, 2, 6], focus: 1, element: 1, affinity: 1 },
  arena: 0,
  dice: { hits: [3, 1, 2, 0, 1, 2], crits: [4, 15, 9], coins: [1, 0] },
};

export function runSampleBattle() {
  const r = battle(SAMPLE_INPUT);
  return {
    valid: isValidSetup(SAMPLE_INPUT.challenger.setup, SAMPLE_INPUT.challenger.focus),
    winner: r.winner,
    relation: r.relation,
    hpLeft: r.hpLeft,
    koRound: r.koRound,
    privateView: r.privateView,
  };
}
