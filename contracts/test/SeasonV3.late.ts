// SeasonVaultV3 late rule: a counted creature whose `lastActive` is at or after the season's end (hatched or fought
// late) adds min(scoreX2, 0), loses its Radiant card for the tie-break (Scarred still counts), does not make the
// ticket played and is not checked for settlement. Playing on after the end can never raise a ticket.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { rejectsWith } from "./helpers/game.js";
import { EVO, setTime, TOKEN } from "./helpers/season.js";
import { deploySeasonV3, type SeasonV3Driver } from "./helpers/season3.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;
const FREE = 1;

describe("SeasonVaultV3: late play never helps", function () {
  this.timeout(600_000);
  let signers: any[];
  let treasury: any;

  before(async function () {
    signers = await ethers.getSigners();
    treasury = signers[19];
  });

  async function setup(n: number) {
    const s = await deploySeasonV3(conn, treasury.address);
    await setTime(conn, s.genesis);
    const ws = signers.slice(0, n);
    for (const w of ws) {
      await s.fund(w, 20n * TOKEN);
      await s.ticket(w);
    }
    return { s, ws, end: s.seasonEnd(0) };
  }

  async function add(s: SeasonV3Driver, owner: any, evo: number, scoreX2: number, lastActive: number, battles = 1, settled = true) {
    await s.tx(s.game.addPlayed(owner.address, FREE, false, evo, scoreX2, battles));
    const id = Number(await s.game.creatureCount());
    if (!settled) await s.tx(s.game.setPlay(id, battles, false));
    await s.tx(s.game.setLastActive(id, lastActive));
    return id;
  }

  it("late positive -> 0, late negative still counts; equality with the end is late; the live standing during the season is unchanged", async function () {
    const { s, ws, end } = await setup(1);
    const [a] = ws;
    const x = await add(s, a, EVO.plain, 12, end - 1); // on time
    const y = await add(s, a, EVO.plain, 30, end); // lastActive == end: late
    const z = await add(s, a, EVO.scarred, -4, end + 100); // late, negative
    let st = await s.standing(0, a.address);
    assert.deepEqual([st.scoreX2, st.counted, st.played, st.scarred], [12 + 0 - 4, [x, y, z], true, 1]);
    // the same creatures with lastActive before the end: nothing is late
    for (const id of [y, z]) await s.tx(s.game.setLastActive(id, end - 10));
    st = await s.standing(0, a.address);
    assert.equal(st.scoreX2, 12 + 30 - 4, "nothing late: every score counts");
  });

  it("late Radiant is out of the tie-break, late Scarred is in it; a creature hatched after the end adds 0 and keeps its place", async function () {
    const { s, ws, end } = await setup(2);
    const [a, b] = ws;
    await add(s, a, EVO.radiant, 10, end - 1);
    await add(s, a, EVO.radiant, 0, end + 5); // late radiant: no card
    await add(s, a, EVO.scarred, 0, end + 5); // late scarred: counts
    let st = await s.standing(0, a.address);
    assert.deepEqual([st.radiant, st.scarred, st.scoreX2], [1, 1, 10]);
    const early = await add(s, b, EVO.plain, 6, end - 1);
    const hatchedLate = await add(s, b, EVO.plain, 40, end + 1, 1); // hatched (and fought) after the end
    const fourth = await add(s, b, EVO.plain, 50, end - 1); // third counted career (careers = 3)
    st = await s.standing(0, b.address);
    assert.deepEqual([st.counted, st.scoreX2], [[early, hatchedLate, fourth], 6 + 0 + 50], "the late one keeps its place, adds 0");
    const fifth = await add(s, b, EVO.plain, 70, end - 1);
    assert.ok(!(await s.standing(0, b.address)).counted.includes(fifth), "no substitution by a later creature");
  });

  it("a ticket whose only fights are late is not played (unranked); a late unsettled battle does not block count, an on-time one does", async function () {
    const { s, ws, end } = await setup(3);
    const [a, b, c] = ws;
    await add(s, a, EVO.plain, 20, end + 50, 2, false); // only late fights, unsettled
    const bOn = await add(s, b, EVO.plain, 8, end - 1, 1, false); // on time, unsettled
    await add(s, c, EVO.plain, 4, end - 1);
    await setTime(conn, end);
    const stA = await s.standing(0, a.address);
    assert.deepEqual([stA.scoreX2, stA.played, stA.unsettled], [0, false, 0]);
    await s.tx(s.vault.count(0, [a.address])); // the late unsettled battle does not block
    await rejectsWith(s.vault.count(0, [b.address]), s.vault, "Unsettled");
    await s.tx(s.game.setPlay(bOn, 1, true));
    await s.countAll(0);
    const ta = await s.vault.ticketOf(0, a.address);
    assert.deepEqual([ta.counted, ta.played], [true, false]);
    await s.tx(s.vault.finalize(0, [b.address, c.address]));
    assert.equal(Number(await s.vault.rankOf(0, a.address)), 0, "late-only ticket: unranked");
    assert.equal(Number(await s.vault.rankOf(0, b.address)), 1);
  });
});
