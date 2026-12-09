// ACL == the visibility table ("Hangi değer kime, ne zaman açılır", design analysis section 4), at every stage:
// before evolution, after evolution, after the challenger retires, after both sides retire.
// Parties: the challenger's owner (alice), the defender's owner (the seed owner), a stranger. Every probe reads the
// ACL contract (persistent allowance per account, public decryptability); the key rows are also checked with
// real user / public decryption.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { guessesFor, rejectsWith, STATUS, VALID, type GameDriver } from "./helpers/game.js";
import { freshGame, scriptedBattle, type Nature, type Seed } from "./helpers/scripted.js";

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
      derived: [h.nature.beats, ...h.nature.elementIs, ...h.nature.affinityIs] as string[],
      elementIs: [...h.nature.elementIs] as string[],
      evo: h.evo,
      record: h.record,
      seedSetup: [...h.seedSetup] as string[],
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
    for (const [i, h] of n.derived.entries()) await expectAcl(`nature derived bit #${i}`, h, [], false);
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
    for (const h of sn.seedSetup) await expectAcl("seed setup", h, [], false);

    for (const [i, h] of [...b.setup].entries()) await expectAcl(`challenger setup #${i}`, h, [], false);
    for (const [i, h] of [...b.dice].entries()) await expectAcl(`die #${i}`, h, [], false);

    // sealed record: only the validity bit is public (true for honest setups); the attunement bit nobody
    await expectAcl("record validity", n.record.valid, [], true);
    await expectAcl("record attunement", n.record.attuned, [], false);
    for (const k of ["power7", "armorT", "speed", "hp", "dmgHalf", "dmgQuarter"]) await expectAcl(`record ${k}`, n.record[k], [], false);

    await expectAcl("winner", b.winner, [], true);
    assert.equal(typeof (await g.publicDecryptBool(b.winner)), "boolean");

    for (const [i, h] of [...b.shared].entries()) await expectAcl(`shared view #${i}`, h, ["alice", "seedOwner"], false);
    await expectAcl("challenger bars", b.own[0], ["alice"], false);
    await expectAcl("challenger effectiveness / Attuned!", b.own[1], ["alice"], false);
    await expectAcl("defender bars", b.own[2], ["seedOwner"], false);
    await expectAcl("defender Attuned!", b.own[3], ["seedOwner"], false);

    // real user decryption agrees
    assert.equal(await g.userDecrypt8(b.shared[6], alice.address), await g.userDecrypt8(b.shared[6], seedOwner.address));
    await g.userDecrypt8(b.own[0], alice.address);
    await g.userDecrypt8(b.own[2], seedOwner.address);
    await assert.rejects(g.userDecrypt8(b.shared[0], stranger.address), "stranger cannot read the shared view");
    await assert.rejects(g.userDecrypt8(b.own[0], seedOwner.address), "the defender's owner cannot read the challenger's bars");
    await assert.rejects(g.userDecrypt8(b.own[2], alice.address), "the challenger's owner cannot read the defender's bars");
  });

  it("stage 2, after evolution (Plain): element and class bits public; affinity and the rest of the nature still hidden", async function () {
    battles.push((await scriptedBattle(g, seeds, alice, A, { ...NATURE, evo: "none" }, true)).battleId);
    const req = guessesFor(NATURE.element, NATURE.affinity, "plain");
    battles.push((await scriptedBattle(g, seeds, alice, A, { ...NATURE, evo: "plain" }, true, req)).battleId);
    // settle the evolution battle (anyone)
    await g.settle(battles[2], stranger);
    const n = await natureHandles(A);
    await expectAcl("element after evolution", n.element, [], true);
    assert.equal(await g.publicDecrypt8(n.element), NATURE.element);
    await expectAcl("Radiant bit", n.evo.radiant, [], true);
    await expectAcl("element-right bit", n.evo.elementRight, [], true);
    await expectAcl("Plain bit (derivable, not opened)", n.evo.plain, [], false);
    await expectAcl("affinity after Plain", n.affinity, [], false);
    for (const [i, h] of n.elementIs.entries()) {
      if (i === req.guessElement) continue; // = the element-right bit
      await expectAcl(`element one-hot #${i}`, h, [], false);
    }
    for (const bid of battles) {
      const b = await g.game.getBattle(bid);
      for (const h of b.setup) await expectAcl("setup before retirement", h, [], false);
      for (const h of b.dice) await expectAcl("dice before retirement", h, [], false);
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
      for (const h of b.setup) await expectAcl("own setup after retirement", h, [], true);
      for (const h of b.shared) await expectAcl("shared view stays with the owners", h, ["alice", "seedOwner"], false);
      const defender = Number(b.defender);
      if ((await g.creature(defender)).status === STATUS.active) {
        for (const h of (await natureHandles(defender)).seedSetup) await expectAcl("active defender's setup", h, [], false);
        for (const h of b.dice) await expectAcl("dice: defender not retired", h, [], false);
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
      for (const h of b.dice) await expectAcl("die after both retired", h, [], true);
      await rejectsWith(g.game.connect(stranger).revealDice(bid), g.game, "DiceAlreadyRevealed");
      const sn = await natureHandles(Number(b.defender));
      await expectAcl("seed element", sn.element, [], true);
      await expectAcl("seed affinity", sn.affinity, [], true);
      for (const h of sn.seedSetup) await expectAcl("seed setup", h, [], true);
      assert.deepEqual(await Promise.all(sn.seedSetup.slice(0, 4).map((h) => g.publicDecrypt8(h))), VALID);
    }
  });
});
