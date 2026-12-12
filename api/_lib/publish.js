// /api/publish, the logic: the game's `publish(creatureIds, battleIds, cleartexts, proof)`, sent by the site's gas key
// instead of a browser-wallet player. Anyone may call it, and the game checks the KMS proof of values it has already
// made public. But the game re-emits the same events on every call, so the function has its own rule:
//
//   The gas key pays for an id only while the chain does not show it published. EVERY id of the request must be new:
//   a creature without a `CreaturePublished` event; a battle without a `BattlePublished` event, or one published
//   without its dice whose dice are open now. One published id refuses the whole request ("already published").
//
// So a creature is paid for once and a battle at most twice, whatever is sent. The web app asks for exactly what is
// missing (game/verifyFlow.ts), so a later publish (a rival retired since, dice opened since) passes the same rule.
//
// The ids must belong to one career: `career` is a retired creature (not a seed); the creatures are itself and the
// rivals of its battles, the battles are its own and those whose setup a rival defended with.
import { TEXT, handleRelay, hexBytes, isId, newState, parseObject } from "./relay.js";

export { TEXT, newState };

/** Gas cap of one publish (measured on Sepolia: 0.64M for a first game, 7 creatures and 6 battles). */
export const MAX_GAS = 1_500_000n;
/** A career and its six rivals; its six battles and the six a player rival may have defended with. */
const MAX_CREATURES = 7;
const MAX_BATTLES = 12;
const MAX_PROOF = 3072;
/** 44 words and a proof in hex, plus the ids. */
const MAX_BODY = 12_000;
const RETIRED = 2;

const ids = (v, max) => Array.isArray(v) && v.length <= max && v.every(isId) && new Set(v).size === v.length;

/** Parses `{ career, creatureIds, battleIds, cleartexts, proof }` and nothing else. */
export function parseBody(text) {
  const b = parseObject(text, ["career", "creatureIds", "battleIds", "cleartexts", "proof"], MAX_BODY);
  if (!b || !isId(b.career) || !ids(b.creatureIds, MAX_CREATURES) || !ids(b.battleIds, MAX_BATTLES)) return null;
  const [c, n] = [b.creatureIds.length, b.battleIds.length];
  // per creature 2 words (a seed: 3), per battle 1 (its dice open: 2)
  const words = hexBytes(b.cleartexts) / 32;
  if (c + n === 0 || !Number.isInteger(words) || words < 2 * c + n || words > 3 * c + 2 * n) return null;
  const proof = hexBytes(b.proof);
  if (proof < 1 || proof > MAX_PROOF) return null;
  return b;
}

/**
 * What the chain shows published of these ids, from the first log node that can prove its answer: values are published
 * only after their creature retired, so a node that shows the `Retired` event of every creature in `retirements` has
 * every later event too. A node that fails, or whose history starts later (public nodes prune), is passed over; when
 * none is left the question is unanswered and this throws.
 */
export async function readPublished(nodes, wanted, retirements) {
  const asked = [...new Set([...wanted, ...retirements])];
  for (const node of nodes) {
    let events;
    try {
      events = await node(asked);
    } catch {
      continue;
    }
    const has = (name, id) => events.some((e) => e.name === name && e.id === id);
    if (!retirements.every((id) => has("Retired", id))) continue;
    return {
      creature: (id) => has("CreaturePublished", id),
      battle: (id, withDice) => events.some((e) => e.name === "BattlePublished" && e.id === id && (e.withDice || !withDice)),
    };
  }
  throw new Error("no full history");
}

async function check(r, deps) {
  const c = await deps.creature(r.career);
  if (!c || c.seed) return { refuse: TEXT.refused };
  if (c.status !== RETIRED) return { refuse: TEXT.notRetired };
  const own = c.battles.filter((id) => id !== 0);
  const battles = new Map(await Promise.all(own.map(async (id) => [id, await deps.battle(id)])));
  const creatures = new Set([r.career]);
  /** battle -> the creature that fought it as the challenger (its setup is that creature's) */
  const fighter = new Map(own.map((id) => [id, r.career]));
  for (const b of battles.values()) {
    creatures.add(b.defender);
    if (b.defenderSetup !== 0 && !fighter.has(b.defenderSetup)) fighter.set(b.defenderSetup, b.defender);
  }
  if (!r.creatureIds.every((id) => creatures.has(id)) || !r.battleIds.every((id) => fighter.has(id))) return { refuse: TEXT.refused };
  const dice = new Map(await Promise.all(r.battleIds.map(async (id) => [id, (battles.get(id) ?? (await deps.battle(id))).diceRevealed])));
  const retirements = [...new Set([...r.creatureIds, ...r.battleIds.map((id) => fighter.get(id))])];
  const done = await readPublished(deps.logNodes, [...r.creatureIds, ...r.battleIds], retirements);
  if (r.creatureIds.some(done.creature) || r.battleIds.some((id) => done.battle(id, dice.get(id)))) return { refuse: TEXT.alreadyPublished };
  return { units: [...r.creatureIds.map((id) => `creature ${id}`), ...r.battleIds.map((id) => `battle ${id}${dice.get(id) ? " with dice" : ""}`)] };
}

const SPEC = {
  name: "publish",
  maxGas: MAX_GAS,
  parse: parseBody,
  item: (r) => `career ${r.career}`,
  call: (r) => ({ fn: "publish", args: [r.creatureIds, r.battleIds, r.cleartexts, r.proof] }),
  reverts: { NotRetired: TEXT.notRetired },
  check,
};

const shared = newState();
export const handlePost = (text, deps, state = shared, now = Date.now) => handleRelay(SPEC, text, deps, state, now);
