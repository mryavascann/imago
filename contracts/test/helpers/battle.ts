// Shared test plumbing for BattleHarness: deployment with the linked library, encrypted inputs, creature
// creation and reading results back (exact values through the mock cleartext DB, view values through the
// owners' user decryption).
import assert from "node:assert/strict";
import type { Dice, EvoClass, Expected, Side } from "./reference.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { unpackShared, unpackOwnChallenger, unpackOwnDefender } from "../../../packages/rules/src/index.js";

type Conn = { ethers: any; fhevm: any; provider?: any };

export const NO_EVOLVE = { evolve: false, guessElement: 0, guessAffinity: 0 };

/**
 * In-process chain for battle tests. The cleartext mock executor mirrors every FHE result into a storage
 * database (an extra contract call + two SSTOREs per operation), which roughly doubles the gas of an
 * FHE-heavy transaction. That pushes the plan A transaction over the EIP-7825 per-transaction gas cap
 * (16,777,216, active from the `osaka` hardfork) IN THE MOCK ONLY, so functional and HCU tests run on a
 * `prague` chain (no per-transaction cap). The production-path gas, without the mirror, is measured
 * separately in Battle.hcu.ts on an `osaka` chain.
 */
export async function connectBattleChain(network: any, hardfork = "prague") {
  return network.connect({ override: { hardfork } });
}

export async function deployHarness(conn: Conn) {
  const lib = await conn.ethers.deployContract("BattleLib");
  const libAddress = await lib.getAddress();
  const harness = await conn.ethers.deployContract("BattleHarness", {
    libraries: { "project/contracts/BattleLib.sol:BattleLib": libAddress },
  });
  return { lib, harness, address: (await harness.getAddress()) as string };
}

export async function encrypt8(conn: Conn, contractAddress: string, userAddress: string, values: number[]) {
  const { encryptedValues, inputProof } = await conn.fhevm.client.encryptValues({
    values: values.map((value) => ({ type: "euint8", value })),
    contractAddress,
    userAddress,
  });
  return { handles: (encryptedValues as unknown[]).map((h) => String(h)), proof: inputProof as string };
}

/** Creates a creature with a chosen nature (test setter) and, if asked, a test-set evolution class. */
export async function makeCreature(
  conn: Conn,
  h: { harness: any; address: string },
  owner: any,
  id: number,
  element: number,
  affinity: number,
  evo: EvoClass,
) {
  const enc = await encrypt8(conn, h.address, owner.address, [element, affinity]);
  await (await h.harness.connect(owner).setNature(id, enc.handles[0], enc.handles[1], enc.proof)).wait();
  if (evo !== "none") {
    const g = guessesFor(element, affinity, evo);
    await (await h.harness.connect(owner).forceEvolution(id, g.guessElement, g.guessAffinity)).wait();
  }
}

/** Public guesses that produce the requested class for a known nature. */
export function guessesFor(element: number, affinity: number, evo: EvoClass) {
  if (evo === "radiant") return { evolve: true, guessElement: element, guessAffinity: affinity };
  if (evo === "plain") return { evolve: true, guessElement: element, guessAffinity: (affinity + 1) % 4 };
  // scarred: wrong element (affinity guess right, to cover "even if affinity right")
  return { evolve: true, guessElement: (element + 2) % 4, guessAffinity: affinity };
}

export async function sealCreature(conn: Conn, h: { harness: any; address: string }, owner: any, id: number, s: Side) {
  const enc = await encrypt8(conn, h.address, owner.address, [...s.setup, s.focus]);
  return (await h.harness.connect(owner).seal(id, enc.handles, enc.proof)).wait();
}

export function diceValues(d: Dice): number[] {
  return [...d.hit, ...d.crit, ...d.coin];
}

export async function battleWithDice(
  conn: Conn,
  h: { harness: any; address: string },
  owner: any,
  cId: number,
  dId: number,
  A: Side,
  dice: Dice,
  arena: number,
  req = NO_EVOLVE,
) {
  const enc = await encrypt8(conn, h.address, owner.address, [...A.setup, A.focus, ...diceValues(dice)]);
  const receipt = await (await h.harness.connect(owner).battleWithDice(cId, dId, enc.handles, enc.proof, arena, req)).wait();
  return { receipt, battleId: Number(await h.harness.battleCount()) - 1 };
}

const read8 = (conn: Conn, handle: string) => conn.fhevm.cleartextDb.readUint8({ euint8: handle }) as Promise<number>;
const read16 = (conn: Conn, handle: string) => conn.fhevm.cleartextDb.readUint16({ euint16: handle }) as Promise<number>;
const read64 = (conn: Conn, handle: string) => conn.fhevm.cleartextDb.readUint64({ euint64: handle }) as Promise<bigint>;
const readB = (conn: Conn, handle: string) => conn.fhevm.cleartextDb.readBool({ ebool: handle }) as Promise<boolean>;

export type OnChain = {
  challengerWins: boolean;
  hits: number[];
  aFirst: boolean;
  dmgToFirst: number;
  dmgToSecond: number;
  hitView: number[];
  flags: number;
  barsA: number;
  barsB: number;
  extraA: number;
  attunedShownB: number;
  packed: { shared: bigint; ownChallenger: number; ownDefender: number };
};

/** Reads every result value straight from the mock cleartext DB (bypasses the ACL; tests only). */
export async function readBattle(conn: Conn, harness: any, battleId: number): Promise<OnChain> {
  const v = await harness.getBattle(battleId);
  const dbg = await harness.getDebug(battleId);
  const packed = {
    shared: BigInt(await read64(conn, v.shared)),
    ownChallenger: Number(await read16(conn, v.ownA)),
    ownDefender: Number(await read8(conn, v.ownB)),
  };
  return {
    challengerWins: await readB(conn, v.challengerWins),
    hits: await Promise.all([...dbg.hits].map((x: string) => read8(conn, x))),
    aFirst: await readB(conn, dbg.aFirst),
    dmgToFirst: await read8(conn, dbg.dmgToFirst),
    dmgToSecond: await read8(conn, dbg.dmgToSecond),
    ...unpackShared(packed.shared),
    ...unpackOwnChallenger(packed.ownChallenger),
    ...unpackOwnDefender(packed.ownDefender),
    packed,
  };
}

export async function readSealed(conn: Conn, harness: any, id: number) {
  const s = await harness.getSealed(id);
  return {
    valid: await readB(conn, s.valid),
    attuned: await readB(conn, s.attuned),
    power: (await read8(conn, s.power7)) - 7,
    armorT: await read8(conn, s.armorT),
    speed: await read8(conn, s.speed),
    hp: await read8(conn, s.hp),
  };
}

export function armorT(z: number): number {
  return Math.round(64 / (4 + z));
}

/** Expected packed shared flags for a reference result. */
export function expectedFlags(e: Expected): number {
  return (
    (e.aFirst ? 1 : 0) |
    (e.surge ? 2 : 0) |
    (e.crits[0] ? 4 : 0) |
    (e.crits[1] ? 8 : 0) |
    (e.crits[2] ? 16 : 0) |
    (e.strikes << 5)
  );
}

/** Asserts on-chain == reference for everything that is defined for valid inputs. */
export function assertMatches(on: OnChain, e: Expected, dice: Dice, label: string) {
  assert.equal(on.challengerWins, e.challengerWins, `${label}: winner`);
  if (!(e.validA && e.validB)) return; // invalid input: only the winner is specified
  assert.deepEqual(on.hits, e.strikeHits, `${label}: hits (strike order)`);
  assert.equal(on.aFirst, e.aFirst, `${label}: first striker`);
  const dmgToFirst = e.aFirst ? e.dmgToA : e.dmgToB;
  const dmgToSecond = e.aFirst ? e.dmgToB : e.dmgToA;
  assert.equal(on.dmgToFirst, dmgToFirst, `${label}: damage to first striker`);
  assert.equal(on.dmgToSecond, dmgToSecond, `${label}: damage to second striker`);
  assert.deepEqual(on.hitView, e.strikeHits.map((x) => x >> 1), `${label}: hit view`);
  assert.equal(on.flags, expectedFlags(e), `${label}: shared flags`);
  assert.equal(on.barsA, e.barsA, `${label}: challenger bars`);
  assert.equal(on.barsB, e.barsB, `${label}: defender bars`);
  const shownA = e.attunedA && dice.coin[0] === 1 ? 1 : 0;
  const shownB = e.attunedB && dice.coin[1] === 1 ? 1 : 0;
  assert.equal(on.extraA, e.effectiveness | (shownA << 2), `${label}: challenger extra`);
  assert.equal(on.attunedShownB, shownB, `${label}: defender attuned shown`);
}
