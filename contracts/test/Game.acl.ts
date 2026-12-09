// ACL == the visibility table in docs/confidentiality.md (who can see which value, and when), at every stage:
// before evolution, after evolution, after the challenger retires, after both sides retire. Packed handles: one
// shared view handle (both owners), one own view handle per side (that owner), one setup handle and one dice handle
// per battle, one evolution code (public from the evolution battle); the nature is element + affinity only.
// Parties: the challenger's owner (alice), the defender's owner (the seed owner), a stranger. Every probe reads the
// ACL contract (persistent allowance per account, public decryptability); the key rows are also checked with
// real user / public decryption.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { guessesFor, rejectsWith, STATUS, VALID, type GameDriver } from "./helpers/game.js";
import { freshGame, scriptedBattle, type Nature, type Seed } from "./helpers/scripted.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { decodeEvolutionCode } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

const NATURE: Nature = { element: 2, affinity: 3 };

describe("ImagoGame: who can decrypt what (ACL), stage by stage", function () {
  this.timeout(900_000);
  let g: GameDriver;
  let seeds: Map<number, Seed>;
  let alice: any;
  let seedOwner: any;
  let stranger: any;
  let bob: any;
  let A: number;
  const battles: number[] = [];

  const who = () => ({ alice: alice.address, seedOwner: seedOwner.address, stranger: stranger.address });

  /** Asserts the persistent ACL of a handle: exactly `readers` among the three parties, contract always, public flag. */
  async function expectAcl(label: string, handle: string, readers: string[], isPublic: boolean) {
    const parties = who();
    for (const [name, addr] of Object.entries(parties)) {
      assert.equal(await g.allowed(handle, addr), readers.includes(name), `${label}: ${name} ${readers.includes(name) ? "may" : "may not"} decrypt`);
    }
    assert.equal(await g.allowed(handle, g.address), true, `${label}: the contract keeps access`);
    assert.equal(await g.isPublic(handle), isPublic, `${label}: ${isPublic ? "public" : "not public"}`);
  }

  const natureHandles = async (id: number) => {
    const h = await g.game.getCreatureHandles(id);
    return {
      element: h.nature.element as string,
      affinity: h.nature.affinity as string,
      evo: h.evo,
      record: h.record,
      seedSetup: h.seedSetup as string,
    };
  };

  before(async function () {
    [alice, seedOwner, stranger, bob] = await ethers.getSigners();
    const lib = await (await ethers.deployContract("BattleLib")).getAddress();
    ({ g, seeds } = await freshGame(conn, lib, seedOwner));
    await g.queueNature(alice, NATURE.element, NATURE.affinity);
    A = (await g.hatch(alice)).id;
    battles.push((await scriptedBattle(g, seeds, alice, A, { ...NATURE, evo: "none" }, true)).battleId);
  });

  it("stage 1, after a battle: nature nobody; setup and dice nobody; winner public; shared view both owners; own view its owner", async function () {
    const n = await natureHandles(A);
    await expectAcl("nature element", n.element, [], false);
    await expectAcl("nature affinity", n.affinity, [], false);
    const opts = await g.decryptOptions();
    await assert.rejects(
      conn.fhevm.helpers.decryptUint8({ euint8: n.element, contractAddress: g.address, userAddress: alice.address, options: opts }),
      'the owner\'s "Decrypt my nature" is refused',
    );
    await assert.rejects(g.publicDecrypt8(n.element), "the nature is not public");

    const b = await g.game.getBattle(battles[0]);
    const seed = Number(b.defender);
    const sn = await natureHandles(seed);
    await expectAcl("defender (seed) element", sn.element, [], false);
    await expectAcl("defender (seed) affinity", sn.affinity, [], false);
    await expectAcl("seed setup (packed)", sn.seedSetup, [], false);

    await expectAcl("challenger setup (packed)", b.setup, [], false);
    await expectAcl("dice (packed)", b.dice, [], false);

    // sealed record: only the validity bit is public (true for honest setups); the attunement bit nobody
    await expectAcl("record validity", n.record.valid, [], true);
    await expectAcl("record attunement", n.record.attuned, [], false);
    for (const k of ["power7", "armorT", "speed", "hp", "dmgHalf", "dmgQuarter"]) await expectAcl(`record ${k}`, n.record[k], [], false);

    await expectAcl("winner", b.winner, [], true);
    assert.equal(typeof (await g.publicDecryptBool(b.winner)), "boolean");

    const v = await g.battleHandles(battles[0]);
    assert.equal(v.winner, b.winner);
    assert.deepEqual([v.setup, v.dice], [b.setup, b.dice], "event handles = stored handles");
    await expectAcl("shared view (hit buckets + flags)", v.shared, ["alice", "seedOwner"], false);
    await expectAcl("challenger own view (bars, effectiveness, Attuned!)", v.ownChallenger, ["alice"], false);
    await expectAcl("defender own view (bars, Attuned!)", v.ownDefender, ["seedOwner"], false);

    // real user decryption agrees
    assert.equal(await g.userDecrypt64(v.shared, alice.address), await g.userDecrypt64(v.shared, seedOwner.address));
    await g.userDecrypt16(v.ownChallenger, alice.address);
    await g.userDecrypt8(v.ownDefender, seedOwner.address);
    await assert.rejects(g.userDecrypt64(v.shared, stranger.address), "stranger cannot read the shared view");
    await assert.rejects(g.userDecrypt16(v.ownChallenger, seedOwner.address), "the defender's owner cannot read the challenger's own view");
    await assert.rejects(g.userDecrypt8(v.ownDefender, alice.address), "the challenger's owner cannot read the defender's own view");
  });

  it("stage 2, after evolution (Plain): evolution code (element + class bits) public; affinity still hidden", async function () {
    battles.push((await scriptedBattle(g, seeds, alice, A, { ...NATURE, evo: "none" }, true)).battleId);
    const req = guessesFor(NATURE.element, NATURE.affinity, "plain");
    battles.push((await scriptedBattle(g, seeds, alice, A, { ...NATURE, evo: "plain" }, true, req)).battleId);
    // settle the evolution battle (anyone)
    await g.settle(battles[2], stranger);
    const n = await natureHandles(A);
    // the true element and the class bits are public through one handle: the evolution code
    await expectAcl("evolution code after evolution", n.evo.code, [], true);
    assert.deepEqual(decodeEvolutionCode(await g.publicDecrypt8(n.evo.code)), { element: NATURE.element, elementRight: true, radiant: false, class: "plain" });
    await expectAcl("element handle (its value is public through the code)", n.element, [], false);
    await expectAcl("affinity after Plain", n.affinity, [], false);
    for (const bid of battles) {
      const b = await g.game.getBattle(bid);
      await expectAcl("setup before retirement", b.setup, [], false);
      await expectAcl("dice before retirement", b.dice, [], false);
    }
    const c = await g.creature(A);
    assert.deepEqual([c.element, c.form], [NATURE.element, NATURE.element * 2 + (req.guessAffinity % 2)]);
  });

  it("stage 3, challenger retired: its nature and every setup public; opponents' setups and the dice still hidden", async function () {
    for (let k = 0; k < 3; k++) battles.push((await scriptedBattle(g, seeds, alice, A, { ...NATURE, evo: "plain" }, k % 2 === 0)).battleId);
    await g.settle(battles[5], stranger);
    assert.equal((await g.creature(A)).status, STATUS.retired);
    const n = await natureHandles(A);
    await expectAcl("element after retirement", n.element, [], true);
    await expectAcl("affinity after retirement", n.affinity, [], true);
    assert.equal(await g.publicDecrypt8(n.affinity), NATURE.affinity);
    await expectAcl("attunement bit after retirement", n.record.attuned, [], false);
    for (const bid of battles) {
      const b = await g.game.getBattle(bid);
      await expectAcl("own setup after retirement", b.setup, [], true);
      await expectAcl("shared view stays with the owners", (await g.battleHandles(bid)).shared, ["alice", "seedOwner"], false);
      const defender = Number(b.defender);
      if ((await g.creature(defender)).status === STATUS.active) {
        await expectAcl("active defender's setup", (await natureHandles(defender)).seedSetup, [], false);
        await expectAcl("dice: defender not retired", b.dice, [], false);
        await rejectsWith(g.game.connect(stranger).revealDice(bid), g.game, "NotBothRetired");
      }
    }
  });

  it("stage 4, both retired: anyone opens the dice; the seed's nature and setup are public", async function () {
    // other players fight the seeds until each has made its SEED_DEFENSES defences and retired
    for (let i = 0; i < 12; i++) {
      const active = [...seeds.keys()];
      const statuses = await Promise.all(active.map(async (id) => (await g.creature(id)).status));
      if (statuses.every((s) => s === STATUS.retired)) break;
      const { id } = await g.hatch(bob);
      await g.battle(bob, id, VALID, 0);
    }
    for (const id of seeds.keys()) assert.equal((await g.creature(id)).status, STATUS.retired, `seed ${id} retired`);
    for (const bid of battles) {
      const b = await g.game.getBattle(bid);
      await g.tx(g.game.connect(stranger).revealDice(bid));
      await expectAcl("dice after both retired", b.dice, [], true);
      await rejectsWith(g.game.connect(stranger).revealDice(bid), g.game, "DiceAlreadyRevealed");
      const sn = await natureHandles(Number(b.defender));
      await expectAcl("seed element", sn.element, [], true);
      await expectAcl("seed affinity", sn.affinity, [], true);
      await expectAcl("seed setup", sn.seedSetup, [], true);
      assert.deepEqual((await g.publicSetup(sn.seedSetup)).slice(0, 4), VALID);
    }
  });
});
