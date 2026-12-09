// The defender-side own view of a contract-owned rival (the two training rivals and the rivals the contract mints
// when the stock is empty) is granted to nobody: not the player, not a stranger, not the public, not even kept by the
// contract. Checked on the ACL and with real user / public decryption, during the career and after it ends (retired,
// dice revealed, career published).
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { deployGame, MODE, SEED_KIND, STATUS, type GameDriver } from "./helpers/game.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { VALID_SETUPS } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

describe("ImagoGame: a contract-owned rival's own view is never granted", function () {
  this.timeout(1_800_000);
  let g: GameDriver;
  let player: any;
  let stranger: any;
  let A: number;
  const views: { battleId: number; rival: number; kind: number; ownDefender: string }[] = [];

  /** Nobody holds the handle (player, stranger, the contract itself), it is not public, and every decryption is refused. */
  async function expectSealedForAll(label: string, handle: string) {
    assert.notEqual(handle, ethers.ZeroHash, `${label}: a real handle`);
    for (const [name, addr] of [["player", player.address], ["stranger", stranger.address], ["the contract", g.address]] as const)
      assert.equal(await g.allowed(handle, addr), false, `${label}: ${name} holds no permission`);
    assert.equal(await g.isPublic(handle), false, `${label}: not publicly decryptable`);
    await assert.rejects(g.userDecrypt8(handle, player.address), `${label}: the player's user decryption is refused`);
    await assert.rejects(g.userDecrypt8(handle, stranger.address), `${label}: a stranger's user decryption is refused`);
    await assert.rejects(g.publicDecrypt8(handle), `${label}: public decryption is refused`);
  }

  before(async function () {
    [player, , stranger] = await ethers.getSigners();
    const lib = await (await ethers.deployContract("BattleLib")).getAddress();
    g = await deployGame(conn, { lib }); // production contract, empty stock: battles 3-6 fight contract-minted rivals
    A = (await g.hatch(player, MODE.firstGame)).id;
  });

  it("during the career: training rivals (battles 1-2) and minted rivals (battles 3-6)", async function () {
    const pick = (i: number) => VALID_SETUPS[(i * 131 + 7) % VALID_SETUPS.length] as number[];
    for (let k = 0; k < 6; k++) {
      const req = k === 5 ? { evolve: false, guessElement: 0, guessAffinity: 0 } : undefined;
      const { battleId } = await g.battle(player, A, pick(50 + k), k % 4, req);
      const b = await g.game.getBattle(battleId);
      const rival = Number(b.defender);
      const r = await g.creature(rival);
      assert.equal(r.owner, g.address, `battle ${k + 1}: the rival is contract-owned`);
      const h = await g.battleHandles(battleId);
      views.push({ battleId, rival, kind: Number(r.seedKind), ownDefender: h.ownDefender });
      await expectSealedForAll(`battle ${k + 1} (rival #${rival}) own view`, h.ownDefender);
      // the challenger's side of the same battle is the player's, as in every battle
      assert.equal(await g.allowed(h.ownChallenger, player.address), true, `battle ${k + 1}: the player reads its own view`);
      // every earlier rival view is still sealed while the career goes on
      for (const v of views.slice(0, -1)) await expectSealedForAll(`battle ${k + 1}, earlier rival #${v.rival}`, v.ownDefender);
    }
    assert.deepEqual(
      views.map((v) => v.kind),
      [SEED_KIND.tutorial1, SEED_KIND.tutorial2, SEED_KIND.minted, SEED_KIND.minted, SEED_KIND.minted, SEED_KIND.minted],
      "two training rivals, then four minted rivals",
    );
  });

  it("after the career: retired, dice revealed and published, the rivals' own views stay sealed", async function () {
    await g.settle((await g.creature(A)).lastBattle, stranger);
    assert.equal((await g.creature(A)).status, STATUS.retired);
    for (const v of views) assert.equal((await g.creature(v.rival)).status, STATUS.retired, `rival #${v.rival} retired with the player`);
    const battleIds = views.map((v) => v.battleId);
    const rivalIds = views.map((v) => v.rival);
    const pc = await g.publication([A, ...rivalIds], battleIds);
    await g.tx(g.game.connect(stranger).publish([A, ...rivalIds], battleIds, pc.cleartexts, pc.proof));
    for (const v of views) {
      const b = await g.game.getBattle(v.battleId);
      assert.equal(await g.isPublic(b.dice), true, `battle ${v.battleId}: the dice are public now`);
      await expectSealedForAll(`after the career, rival #${v.rival} own view`, v.ownDefender);
    }
  });
});
