// Tutorial seeds on-chain == @imago/rules engine with `seedWeakening` (both levels: -7 / -26 and -5 / -18), across
// a spread of challenger setups including the worst ones (8-0-0-8, 8-0-7-1), heavy-armor challengers whose
// tutorial opponent hits a negative per-round base (clamped at 0 like the reference `roundBases`), and slow
// challengers against which the seed strikes first (surge/quick added before the clamp). Every view byte (shared
// and both own views, read from the mock's cleartext store since the seed side belongs to the contract) and the
// public winner bit must equal the engine; the seed's HP (weakened at mint) must equal the engine's and not wrap.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { MODE } from "./helpers/game.js";
import { firstGameWorld, hatchFirst } from "./helpers/first.js";
import type { Seed } from "./helpers/scripted.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { battle as engineBattle, tutorialSeedSide } from "../../packages/rules/src/index.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

const SETUPS = [
  [8, 0, 0, 8], [8, 0, 7, 1], [0, 8, 0, 8], [8, 8, 0, 0], [0, 0, 8, 8], [2, 6, 0, 8],
  [4, 4, 4, 4], [0, 4, 8, 4], [6, 2, 8, 0], [1, 7, 0, 8], [0, 8, 8, 0], [3, 5, 0, 8],
];

const diceFor = (i: number) => ({
  hit: [i % 4, (i + 1) % 4, (i + 2) % 4, (i + 3) % 4, (i * 3) % 4, (i + 2) % 4],
  crit: [(i * 5) % 16, (i * 7 + 3) % 16, (i * 3 + 1) % 16],
  coin: [i % 2, (i + 1) % 2],
});

describe("ImagoGame: tutorial seeds equal the engine with seedWeakening", function () {
  this.timeout(1_800_000);

  it("battles 1 and 2 of many first games: winner, every view byte and the seed HP", async function () {
    const signers = await ethers.getSigners();
    const seedOwner = signers[0];
    const lib = await (await ethers.deployContract("BattleLib")).getAddress();
    const { g, known } = await firstGameWorld(conn, lib, seedOwner, { stock: 0, pool: 1 });
    const read8 = async (h: string) => Number(await conn.fhevm.cleartextDb.readUint8({ euint8: h }));
    const seen = { clamped: 0, seedFirst: 0, seedFirstClamped: 0, challengerWins: 0, seedWins: 0, cases: 0 };

    for (const [i, setup] of SETUPS.entries()) {
      const player = signers[1 + i];
      const nature = { element: i % 4, affinity: (i * 3 + 1) % 4 };
      const tutorials: [Seed, Seed] = [
        { element: (i + 1) % 4, affinity: (i + 2) % 4, setup: [4, 4, 4, 4], focus: i % 4, seedWeakening: { hit: -7, hp: -26 } },
        { element: (i + 3) % 4, affinity: (i * 5) % 4, setup: [4, 4, 4, 4], focus: (i + 2) % 4, seedWeakening: { hit: -5, hp: -18 } },
      ];
      const { id } = await hatchFirst(g, player, nature, known, tutorials);
      for (const level of [1, 2] as const) {
        const c = await g.creature(id);
        assert.equal(c.opponent, id + level, `battle ${level} against tutorial seed ${level}`);
        const t = tutorials[level - 1];
        const mySetup = level === 1 ? setup : SETUPS[(i + 5) % SETUPS.length];
        const focus = (i + level) % 4;
        const dice = diceFor(i * 2 + level);
        await g.queueDice(player, dice);
        const { battleId } = await g.battle(player, id, mySetup, focus);
        const b = await g.game.getBattle(battleId);
        assert.equal(Number(b.weakHit), level === 1 ? 7 : 5, "public weakening recorded on the battle");
        const e = engineBattle({
          challenger: { setup: mySetup, focus, ...nature, evolution: "none" },
          defender: tutorialSeedSide(level, { element: t.element, affinity: t.affinity, focus: t.focus }),
          arena: Number(b.arena),
          dice: { hits: dice.hit, crits: dice.crit, coins: dice.coin },
        });
        const label = `case ${i} (${mySetup.join("-")}) battle ${level}`;
        assert.equal(await g.publicDecryptBool(b.winner), e.challengerWins, `${label}: winner`);
        const view = {
          hitView: await Promise.all([...b.shared].slice(0, 6).map(read8)),
          flags: await read8(b.shared[6]),
          barsA: await read8(b.own[0]),
          extraA: await read8(b.own[1]),
          barsB: await read8(b.own[2]),
          attunedShownB: await read8(b.own[3]),
        };
        assert.deepEqual(view, e.privateView, `${label}: private views`);
        const hp = await read8((await g.game.getCreatureHandles(id + level)).record.hp);
        assert.equal(hp, e.sides.defender.hp, `${label}: weakened seed HP`);
        assert.ok(hp >= 24 && hp <= 40, `${label}: HP ${hp} did not wrap`);
        const clamped = e.bases.defender.some((x: number) => x === 0);
        seen.cases++;
        if (clamped) seen.clamped++;
        if (e.firstStriker === "defender") seen.seedFirst++;
        if (e.firstStriker === "defender" && clamped) seen.seedFirstClamped++;
        if (e.challengerWins) seen.challengerWins++;
        else seen.seedWins++;
      }
    }
    console.log(`      ${JSON.stringify(seen)}`);
    assert.ok(seen.clamped > 0, "the clamp at 0 was hit");
    assert.ok(seen.seedFirst > 0, "the seed struck first (weakened first-striker path)");
    assert.equal(seen.cases, 2 * SETUPS.length);
    void MODE;
  });
});
