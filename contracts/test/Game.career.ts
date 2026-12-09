// Career rules on-chain == @imago/rules career state machine (packages/rules/src/career.js).
//
// Scripted free-play careers on the test-only subclass ImagoGameTestable (chosen natures and dice; everything else
// is the production code path). Every battle uses VALID setups: for the pre-selected opponent and arena, the test
// asks the @imago/rules engine for a setup that wins (or loses) with the queued dice, so the scripted result is a
// real battle result. After each settlement the on-chain career equals `applyBattle` from @imago/rules.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { chooseSetup, freshGame as freshGameOn, type Nature, type Seed } from "./helpers/scripted.js";
import { END, EVO, guessesFor, NO_EVOLVE, rejectsWith, STATUS, type GameDriver } from "./helpers/game.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { newCareer, applyBattle, careerCardX2, careerScoreX2, MODES, LIFESPAN } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

type Cls = "radiant" | "plain" | "scarred";
type Step = { won: boolean; evolve?: Cls };
const CLS_CODE: Record<string, number> = { none: EVO.none, radiant: EVO.radiant, plain: EVO.plain, scarred: EVO.scarred };

/**
 * Plays `script` as a free-play career. Settlement is attached to the next battle (as the browser does); the last
 * battle is settled by a stranger. Returns the driver and creature id, with the model after every step.
 */
async function playCareer(g: GameDriver, seeds: Map<number, Seed>, player: any, stranger: any, nature: Nature, script: Step[]) {
  await g.queueNature(player, nature.element, nature.affinity);
  const { id } = await g.hatch(player);
  let model = newCareer("free");
  let cls: string = "none";
  const battles: number[] = [];
  for (const [k, step] of script.entries()) {
    const c = await g.creature(id);
    const opp = seeds.get(c.opponent)!;
    assert.ok(opp, "opponent is one of the seeds");
    const battleCls = step.evolve ?? cls;
    const s = chooseSetup(step.won, { ...nature, evo: battleCls }, opp, c.arena);
    await g.queueDice(player, s.dice);
    const req = step.evolve ? guessesFor(nature.element, nature.affinity, step.evolve) : NO_EVOLVE;
    const { battleId } = await g.battle(player, id, s.setup, s.focus, req);
    battles.push(battleId);
    if (k > 0) {
      // the previous battle was settled inside this transaction
      const on = await g.creature(id);
      assert.equal(on.wins, model.wins, `after battle ${k}: wins`);
      assert.equal(on.hearts, model.hearts, `after battle ${k}: hearts`);
      assert.equal(on.battlesPlayed, k + 1);
    }
    model = applyBattle(model, { won: step.won, evolution: step.evolve });
    if (step.evolve) cls = step.evolve;
  }
  return { id, model, battles };
}

async function assertCareer(g: GameDriver, id: number, model: any, nature: Nature) {
  const on = await g.creature(id);
  assert.equal(on.battlesPlayed, model.battlesPlayed, "battles played");
  assert.equal(on.wins, model.wins, "wins");
  assert.equal(on.hearts, model.hearts, "hearts");
  assert.equal(on.cardX2, careerCardX2(model), "card x2");
  assert.equal(on.scoreX2, careerScoreX2(model), "career score x2");
  const status = model.status === "active" ? STATUS.active : STATUS.retired;
  assert.equal(on.status, status, "status");
  if (model.status === "fled") assert.equal(on.endReason, END.fled);
  if (model.status === "retired") assert.equal(on.endReason, END.finished);
  if (model.evolution) {
    assert.equal(on.evoClass, CLS_CODE[model.evolution.class], "evolution class");
    assert.equal(on.evolvedAt, model.evolution.battle, "evolution battle");
    assert.equal(on.element, nature.element, "true element public after evolution");
    assert.equal(on.form, nature.element * 2 + (on.guessAffinity % 2), "form = true element x guessed path");
  } else {
    assert.equal(on.evolvedAt, 0);
  }
  return on;
}

const freshGame = (lib: string, seedOwner: any) => freshGameOn(conn, lib, seedOwner);

describe("ImagoGame: career rules equal @imago/rules (free play)", function () {
  this.timeout(600_000);
  let lib: string;
  let player: any;
  let seedOwner: any;
  let stranger: any;
  const NATURE: Nature = { element: 0, affinity: 1 };

  before(async function () {
    [player, seedOwner, stranger] = await ethers.getSigners();
    lib = await (await ethers.deployContract("BattleLib")).getAddress();
  });

  it("mode table equals MODES (first game, free, ranked)", async function () {
    const { g } = await freshGame(lib, seedOwner);
    for (const [mode, key] of [[0, "firstGame"], [1, "free"], [2, "ranked"]] as const) {
      const [hearts, prot, gateWins, gateAfter, deadline] = (await g.game.modeRules(mode)).map(Number);
      const m = MODES[key];
      assert.deepEqual([hearts, prot, gateWins, gateAfter || null, deadline || null], [m.hearts, m.protectedBattles, m.gateWins, m.gateOpensAfterBattle, m.evolutionDeadline]);
    }
    assert.equal(Number(await g.game.LIFESPAN()), LIFESPAN);
    // M2: the first game is open (Game.first.ts); ranked is not
    await rejectsWith(g.game.connect(player).hatch(2), g.game, "ModeNotOpen");
    await rejectsWith(g.game.connect(player).hatch(3), g.game, "ModeNotOpen");
  });

  it("protected losses, heart loss, Radiant at battle 5 (latest), finish: card 3 + 0.5 x 2", async function () {
    const { g, seeds } = await freshGame(lib, seedOwner);
    const script: Step[] = [{ won: false }, { won: false }, { won: true }, { won: true }, { won: true, evolve: "radiant" }, { won: false }];
    const { id, model, battles } = await playCareer(g, seeds, player, stranger, NATURE, script);
    await g.settle(battles[5], stranger);
    const on = await assertCareer(g, id, model, NATURE);
    assert.equal(on.hearts, 2, "only the battle-6 loss cost a heart");
    assert.equal(on.cardX2, 8);
    assert.equal(on.scoreX2, 14);
    assert.equal(on.inPool, false, "retired creatures leave the pool");
    assert.equal(Number(await g.game.radiantCount()), 1);
  });

  it("Plain at battle 3 (earliest gate); an evolved creature with 0 hearts does not flee", async function () {
    const { g, seeds } = await freshGame(lib, seedOwner);
    const script: Step[] = [{ won: true }, { won: true }, { won: true, evolve: "plain" }, { won: false }, { won: false }, { won: false }];
    const { id, model, battles } = await playCareer(g, seeds, player, stranger, NATURE, script);
    await g.settle(battles[5], stranger);
    const on = await assertCareer(g, id, model, NATURE);
    assert.equal(on.hearts, 0);
    assert.equal(on.endReason, END.finished);
    assert.equal(on.cardX2, 2);
  });

  it("Scarred at battle 4 (affinity guessed right, element wrong): card -5", async function () {
    const { g, seeds } = await freshGame(lib, seedOwner);
    const script: Step[] = [{ won: true }, { won: false }, { won: true }, { won: false, evolve: "scarred" }, { won: true }, { won: false }];
    const { id, model, battles } = await playCareer(g, seeds, player, stranger, NATURE, script);
    await g.settle(battles[5], stranger);
    const on = await assertCareer(g, id, model, NATURE);
    assert.equal(on.cardX2, -10);
    assert.equal(on.scoreX2, 2 * 3 - 10);
  });

  it("flee: unevolved, hearts run out in battle 5; no 6th battle; retired as Fled with card 0", async function () {
    const { g, seeds } = await freshGame(lib, seedOwner);
    const script: Step[] = [{ won: false }, { won: false }, { won: false }, { won: false }, { won: false }];
    const { id, model, battles } = await playCareer(g, seeds, player, stranger, NATURE, script);
    assert.equal(model.status, "fled");
    // the browser would try battle 6 with the settlement of battle 5: the settlement makes it flee -> CareerOver
    const s = await g.settlement(battles[4]);
    const c = await g.creature(id);
    const opp = seeds.get(c.opponent)!;
    const setup = chooseSetup(true, { ...NATURE, evo: "none" }, opp, c.arena);
    await rejectsWith(g.battle(player, id, setup.setup, setup.focus, NO_EVOLVE, s), g.game, "CareerOver");
    await g.settle(battles[4], stranger);
    const on = await assertCareer(g, id, model, NATURE);
    assert.equal(on.endReason, END.fled);
    assert.equal(on.cardX2, 0);
    assert.equal(on.scoreX2, 0);
  });

  it("gate closed with fewer than 2 wins; deadline closes the gate for battle 6; bad guesses revert", async function () {
    const { g, seeds } = await freshGame(lib, seedOwner);
    const { id } = await playCareer(g, seeds, player, stranger, NATURE, [{ won: true }, { won: false }]);
    let c = await g.creature(id);
    let setup = chooseSetup(true, { ...NATURE, evo: "radiant" }, seeds.get(c.opponent)!, c.arena);
    await rejectsWith(g.battle(player, id, setup.setup, setup.focus, guessesFor(NATURE.element, NATURE.affinity, "radiant")), g.game, "GateClosed");

    const late = await freshGame(lib, seedOwner);
    const r = await playCareer(late.g, late.seeds, player, stranger, NATURE, [{ won: true }, { won: true }, { won: true }, { won: true }, { won: true }]);
    c = await late.g.creature(r.id);
    setup = chooseSetup(true, { ...NATURE, evo: "radiant" }, late.seeds.get(c.opponent)!, c.arena);
    await rejectsWith(late.g.battle(player, r.id, setup.setup, setup.focus, guessesFor(NATURE.element, NATURE.affinity, "radiant")), late.g.game, "GateClosed");
    await rejectsWith(late.g.battle(player, r.id, setup.setup, setup.focus, { evolve: true, guessElement: 4, guessAffinity: 0 }), late.g.game, "BadGuess");
    // without evolving, battle 6 is fine and ends the career
    setup = chooseSetup(true, { ...NATURE, evo: "none" }, late.seeds.get(c.opponent)!, c.arena);
    await late.g.queueDice(player, setup.dice);
    const { battleId } = await late.g.battle(player, r.id, setup.setup, setup.focus);
    assert.equal((await late.g.creature(r.id)).opponent, 0, "no next opponent after battle 6");
    await rejectsWith(late.g.battle(player, r.id, setup.setup, setup.focus), late.g.game, "CareerOver");
    await late.g.settle(battleId, stranger);
    const on = await late.g.creature(r.id);
    assert.deepEqual([on.status, on.endReason, on.wins, on.scoreX2], [STATUS.retired, END.finished, 6, 12]);
  });

  it("only the owner battles; seeds never challenge", async function () {
    const { g, seeds } = await freshGame(lib, seedOwner);
    const { id } = await g.hatch(player);
    await rejectsWith(g.battle(stranger, id, [4, 4, 4, 4], 0), g.game, "NotOwner");
    const seedId = [...seeds.keys()][0];
    await rejectsWith(g.battle(seedOwner, seedId, [4, 4, 4, 4], 0), g.game, "SeedsDoNotChallenge");
  });
});
