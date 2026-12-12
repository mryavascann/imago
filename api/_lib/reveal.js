// /api/reveal, the logic: the game's `revealDice(battleId)`, sent by the site's gas key instead of a browser-wallet
// player. Anyone may call it; the game allows it only once both creatures of the battle are retired, and only once per
// battle (`DiceAlreadyRevealed`), so a valid request cannot be repeated to spend gas.
import { TEXT, handleRelay, isId, newState, parseObject } from "./relay.js";

export { TEXT, newState };

/** Gas cap of one reveal (estimated on Sepolia: 0.19M). */
export const MAX_GAS = 400_000n;
const MAX_BODY = 256;

const SPEC = {
  name: "reveal",
  maxGas: MAX_GAS,
  parse: (text) => {
    const b = parseObject(text, ["battleId"], MAX_BODY);
    return b && isId(b.battleId) ? b : null;
  },
  item: (r) => `battle ${r.battleId}`,
  call: (r) => ({ fn: "revealDice", args: [r.battleId] }),
  reverts: { DiceAlreadyRevealed: TEXT.alreadyRevealed, NotBothRetired: TEXT.notRetired },
  // the view says whether the dice are open; whether both creatures are retired is the dry run's answer
  check: async (r, deps) => {
    const b = await deps.battle(r.battleId);
    if (!b) return { refuse: TEXT.refused };
    if (b.diceRevealed) return { refuse: TEXT.alreadyRevealed };
    return { units: [`battle ${r.battleId}`] };
  },
};

const shared = newState();
export const handlePost = (text, deps, state = shared, now = Date.now) => handleRelay(SPEC, text, deps, state, now);
