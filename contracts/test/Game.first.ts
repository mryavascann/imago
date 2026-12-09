// First game (MODE_FIRST_GAME) on-chain == @imago/rules (career.js, MODES.firstGame): 3 + 1 hearts, battles 1-2
// protected, gate = 2 wins OR from battle 4 on, no evolution deadline, automatic end-of-life evolution with the
// battle-6 guesses ("remaining" 0) unless the creature fled, one first game per wallet. Scripted with
// ImagoGameTestable: tutorial seeds (battles 1, 2) and stock seeds (battles 3-6) of known natures and setups.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { AUTO_EVOLVED_AT, END, EVO, guessesFor, MODE, NO_EVOLVE, parseEvents, rejectsWith, SEED_KIND, STATUS, type GameDriver } from "./helpers/game.js";
import { chooseSetup, type Nature } from "./helpers/scripted.js";
import { firstGameWorld, hatchFirst, playFirst, TUTORIAL_NATURES, type Step } from "./helpers/first.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { careerCardX2, careerScoreX2, MODES, unpackSetup } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const NATURE: Nature = { element: 2, affinity: 1 };
const CLS: Record<string, number> = { radiant: EVO.radiant, plain: EVO.plain, scarred: EVO.scarred };

async function assertCareer(g: GameDriver, id: number, model: any) {
  const on = await g.creature(id);
  assert.equal(on.battlesPlayed, model.battlesPlayed, "battles played");
  assert.equal(on.wins, model.wins, "wins");
  assert.equal(on.hearts, model.hearts, "hearts");
  assert.equal(on.cardX2, careerCardX2(model), "card x2");
  assert.equal(on.scoreX2, careerScoreX2(model), "career score x2");
  const status = model.status === "active" || model.status === "awaitingAutoEvolution" ? STATUS.active : STATUS.retired;
  assert.equal(on.status, status, "status");
  if (model.status === "fled") assert.equal(on.endReason, END.fled);
  if (model.status === "retired") assert.equal(on.endReason, END.finished);
  if (model.evolution) assert.equal(on.evoClass, CLS[model.evolution.class], "evolution class");
  return on;
}

describe("ImagoGame: first game (rules equal @imago/rules)", function () {
  this.timeout(900_000);
  let lib: string;
  let player: any, seedOwner: any, stranger: any, other: any;

  before(async function () {
    [player, seedOwner, stranger, other] = await ethers.getSigners();
    lib = await (await ethers.deployContract("BattleLib")).getAddress();
  });

  it("hatch: 4 hearts, tutorial seeds minted and reserved (never in the pool), battle 1 against tutorial seed 1", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner);
    const poolBefore = await g.pools();
    const { id } = await hatchFirst(g, player, NATURE, known);
    const c = await g.creature(id);
    assert.deepEqual([c.mode, c.hearts, c.opponent, c.candidates], [MODE.firstGame, MODES.firstGame.hearts, id + 1, [id + 1, 0, 0]]);
    for (const [t, kind] of [[id + 1, SEED_KIND.tutorial1], [id + 2, SEED_KIND.tutorial2]]) {
      const s = await g.creature(t);
      assert.deepEqual([s.seed, s.seedKind, s.reservedFor, s.inPool, s.status], [true, kind, id, false, STATUS.active]);
      assert.equal(s.owner, g.address, "minted by the contract");
    }
    assert.deepEqual(await g.pools(), poolBefore, "tutorial seeds never enter the pool");
    assert.deepEqual((await g.game.creaturesOf(player.address)).map(Number), [id]);
    assert.equal(await g.game.firstGameOpen(player.address), false);
    // a tutorial seed stores its nature and its packed setup (4-4-4-4 + focus), no sealed record (prepared in battle)
    for (const [t, n] of [[id + 1, TUTORIAL_NATURES[0]], [id + 2, TUTORIAL_NATURES[1]]] as const) {
      const h = await g.game.getCreatureHandles(t);
      assert.equal(h.record.valid, ethers.ZeroHash, "no stored record");
      assert.deepEqual(unpackSetup(await conn.fhevm.cleartextDb.readUint64({ euint64: h.seedSetup })), [4, 4, 4, 4, n.focus]);
      assert.deepEqual(await g.natureOf(t), { element: n.element, affinity: n.affinity });
    }
  });

  it("one first game per wallet: not twice, not after a free hatch; seeds do not count", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner, { pool: 1 });
    await hatchFirst(g, player, NATURE, known);
    await rejectsWith(g.game.connect(player).hatch(MODE.firstGame), g.game, "FirstGameUsed");
    await g.hatch(other); // free play first
    assert.equal(await g.game.firstGameOpen(other.address), false);
    await rejectsWith(g.game.connect(other).hatch(MODE.firstGame), g.game, "FirstGameUsed");
    assert.equal(await g.game.firstGameOpen(seedOwner.address), true, "creating seeds keeps the first game open");
    await g.tx(g.game.connect(seedOwner).hatch(MODE.firstGame));
  });

  it("protected battles 1-2, heart loss from 3, gate by 2 wins, Radiant at battle 3: card 3 + 0.5 x 4", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner);
    const { id } = await hatchFirst(g, player, NATURE, known);
    const script: Step[] = [{ won: true }, { won: true }, { won: false, evolve: "radiant" }, { won: false }, { won: true }, { won: false }];
    const { model, battles } = await playFirst(g, known, player, id, NATURE, script);
    await g.settle(battles[5], stranger);
    const on = await assertCareer(g, id, model);
    assert.deepEqual([on.evolvedAt, on.cardX2, on.hearts], [3, 10, 1], "Radiant at 3: remaining 4 -> 3 + 2; losses at 3, 4, 6");
  });

  it("gate by battle number: 1 win after 3 battles -> closed at battle 3, open at battle 4; a battle-2 loss is free", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner);
    const { id } = await hatchFirst(g, player, NATURE, known);
    const r = await playFirst(g, known, player, id, NATURE, [{ won: true }, { won: false }]);
    assert.equal((await g.creature(id)).battlesPlayed, 2);
    const c = await g.creature(id);
    const s = chooseSetup(true, { ...NATURE, evo: "plain" }, known.get(c.opponent)!, c.arena);
    await rejectsWith(g.battle(player, id, s.setup, s.focus, guessesFor(NATURE.element, NATURE.affinity, "plain")), g.game, "GateClosed");
    // continue the same career: battle 3 lost (heart), battle 4 evolves with 1 win (gate open after battle 3)
    const rest = await playFirst(g, known, player, id, NATURE, [{ won: false }, { won: true, evolve: "plain" }, { won: false }, { won: true }], r);
    await g.settle(rest.battles[3], stranger);
    const on = await g.creature(id);
    assert.deepEqual([on.wins, on.hearts, on.evolvedAt, on.evoClass, on.cardX2, on.status, on.endReason], [3, 2, 4, EVO.plain, 2, STATUS.retired, END.finished]);
  });

  for (const cls of ["radiant", "plain", "scarred"] as const) {
    it(`automatic end-of-life evolution with the battle-6 guesses (${cls}): remaining 0, career retired`, async function () {
      const { g, known } = await firstGameWorld(conn, lib, seedOwner);
      const { id } = await hatchFirst(g, player, NATURE, known);
      const script: Step[] = [{ won: true }, { won: true }, { won: false }, { won: true }, { won: false }, { won: true, auto: cls }];
      const { model, battles } = await playFirst(g, known, player, id, NATURE, script);
      const fought = await g.game.getBattle(battles[5]);
      assert.deepEqual([fought.autoEvolve, fought.evolved], [true, false]);
      assert.equal(Number((await g.game.settlementHandles(battles[5])).length), 3, "battle 6 settles with the evolution code");
      assert.equal((await g.creature(id)).evolvedAt, 0, "not evolved before battle 6 settles");
      const receipt = await g.settle(battles[5], stranger);
      const on = await assertCareer(g, id, model);
      assert.deepEqual([on.evolvedAt, on.evoClass, on.element], [AUTO_EVOLVED_AT, CLS[cls], NATURE.element]);
      assert.equal(on.cardX2, { radiant: 6, plain: 2, scarred: -10 }[cls]);
      assert.equal(Number(parseEvents(g.game, receipt, "Retired").find((e: any) => Number(e.args.id) === id).args.scoreX2), careerScoreX2(model));
    });
  }

  it("battle 6 must carry valid end-of-life guesses when unevolved; an evolved creature needs none", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner);
    const { id } = await hatchFirst(g, player, NATURE, known);
    const five = await playFirst(g, known, player, id, NATURE, [{ won: true }, { won: true }, { won: true }, { won: true }, { won: true }]);
    const c = await g.creature(id);
    const s = chooseSetup(true, { ...NATURE, evo: "none" }, known.get(c.opponent)!, c.arena);
    await rejectsWith(g.battle(player, id, s.setup, s.focus, { evolve: false, guessElement: 4, guessAffinity: 0 }), g.game, "BadGuess");
    // evolving AT battle 6 is allowed in the first game (no deadline): remaining 1 -> Radiant 3 + 0.5
    const r = await playFirst(g, known, player, id, NATURE, [{ won: true, evolve: "radiant" }], five);
    assert.equal((await g.game.getBattle(r.battles[0])).autoEvolve, false);
    await g.settle(r.battles[0], stranger);
    const on = await g.creature(id);
    assert.deepEqual([on.evolvedAt, on.cardX2, on.scoreX2], [6, 7, 12 + 7]);
  });

  it("flee: impossible before battle 6 (4 hearts, battles 1-2 protected); losing 3-6 unevolved flees, no auto-evolution", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner);
    const { id } = await hatchFirst(g, player, NATURE, known);
    const script: Step[] = [{ won: true }, { won: true }, { won: false }, { won: false }, { won: false }, { won: false, auto: "radiant" }];
    const { model, battles } = await playFirst(g, known, player, id, NATURE, script);
    assert.equal((await g.creature(id)).status, STATUS.active, "after 5 battles (3 lost): 1 heart left, still active");
    assert.equal(model.status, "fled");
    await g.settle(battles[5], stranger);
    const on = await assertCareer(g, id, model);
    assert.deepEqual([on.endReason, on.evolvedAt, on.evoClass, on.cardX2, on.hearts], [END.fled, 0, EVO.none, 0, 0]);
  });

  it("an evolved first-game creature with 0 hearts does not flee", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner);
    const { id } = await hatchFirst(g, player, NATURE, known);
    const script: Step[] = [{ won: true }, { won: true }, { won: false, evolve: "scarred" }, { won: false }, { won: false }, { won: false }];
    const { model, battles } = await playFirst(g, known, player, id, NATURE, script);
    await g.settle(battles[5], stranger);
    const on = await assertCareer(g, id, model);
    assert.deepEqual([on.hearts, on.endReason, on.cardX2], [0, END.finished, -10]);
  });

  it("battle 6 not settled and the owner idle: timeout retirement, no automatic evolution", async function () {
    const { g, known } = await firstGameWorld(conn, lib, seedOwner);
    const { id } = await hatchFirst(g, player, NATURE, known);
    const { battles } = await playFirst(g, known, player, id, NATURE, [{ won: true }, { won: true }, { won: true }, { won: true }, { won: true }, { won: true, auto: "radiant" }]);
    await conn.ethers.provider.send("evm_increaseTime", [7 * 24 * 3600]);
    await conn.ethers.provider.send("evm_mine", []);
    // the 6th battle is unsettled: the career is not over by rule, so only the timeout path retires it
    await g.tx(g.game.connect(stranger).retire(id));
    await g.settle(battles[5], stranger);
    const on = await g.creature(id);
    assert.deepEqual([on.endReason, on.evolvedAt, on.cardX2, on.wins], [END.timeout, 0, 0, 6]);
    void NO_EVOLVE;
  });
});
