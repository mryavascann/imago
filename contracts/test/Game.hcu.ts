// Cost of every state-changing ImagoGame function: HCU total and depth (asserted against the measured constants
// below; FHE operations are data-oblivious, so they are exact), gas on the mock chain, production-path gas = mock
// gas minus the gas of the cleartext mirror calls (call trace; Battle.hcu.ts shows this equals the stubbed-mirror
// gas within 0.02M; settlement needs the mock's public decryption, so the mirror cannot be stubbed here), and
// storage slots created in the game contract and in the ACL (prestate diff; the mock's cleartext store is not
// counted: it does not exist in production). Also bytecode sizes of every deployable unit. Free play and first game
// (with a stocked first-game pool, and with an empty one: rivals minted by the contract).
//
// Sepolia total-gas estimate per transaction: execution gas (mock - mirror) + 105,000 x (new game slots + new ACL
// slots). On Sepolia the 2^24 cap binds execution gas only and every new storage slot is charged ~98-111k of state
// gas on top (docs/measurements-sepolia.md); a wallet or a future testnet may cap the TOTAL at 2^24. Target: every
// player-facing transaction <= 12M; asserted: <= 14M. HCU, depth and execution gas: < 75% of their limits.
import assert from "node:assert/strict";
import hre, { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { DAY, deployGame, INVALID, increaseTime, MODE, SEED_KIND, VALID } from "./helpers/game.js";
import { LIMIT_DEPTH, LIMIT_HCU, mirrorGas, newSlots, TX_GAS_CAP } from "./helpers/cost.js";

/** Measured on the mock (HCULimit v0.5.0 prices); a change in FHE work changes these numbers. */
const EXPECTED: Record<string, { hcu: number; depth: number }> = {
  hatchSeed: { hcu: 2_419_172, depth: 457_964 },
  hatch: { hcu: 46_000, depth: 23_000 },
  "battle (first)": { hcu: 10_031_526, depth: 2_470_792 },
  "battle + settle previous": { hcu: 10_031_526, depth: 2_470_792 },
  "battle + evolve + settle previous": { hcu: 10_457_788, depth: 2_698_826 },
  "battle + settle previous evolution": { hcu: 10_195_724, depth: 2_494_792 },
  "settle (6th) + retirement": { hcu: 0, depth: 0 },
  popSeed: { hcu: 0, depth: 0 },
  revealDice: { hcu: 0, depth: 0 },
  "retire (timeout)": { hcu: 0, depth: 0 },
  rematch: { hcu: 0, depth: 0 },
  "hatchSeedKind (stock)": { hcu: 2_419_172, depth: 457_964 },
  "hatch (first game: + 2 tutorial seeds)": { hcu: 320_064, depth: 91_032 },
  "battle vs tutorial seed 1 (first)": { hcu: 13_347_802, depth: 2_820_824 },
  "battle vs tutorial seed 2 + settle previous": { hcu: 13_347_802, depth: 2_820_824 },
  "battle vs stock seed + settle previous": { hcu: 10_031_526, depth: 2_470_792 },
  "battle 6 + end-of-life guesses + settle previous": { hcu: 10_293_590, depth: 2_470_792 },
  "settle (6th, first game): auto-evolution + retirement + 6 rivals + 6 dice": { hcu: 0, depth: 0 },
  "publish (first game: 7 creatures + 6 battles, one request)": { hcu: 0, depth: 0 },
  "[stock empty] battle vs tutorial seed 2 + settle previous + mint next rival": { hcu: 13_347_802, depth: 2_820_824 },
  "[stock empty] battle vs minted rival (drawn now) + mint next rival + settle previous": { hcu: 12_810_954, depth: 2_523_792 },
  "[stock empty] battle 6 vs minted rival + end-of-life guesses + settle previous": { hcu: 13_073_018, depth: 2_523_792 },
  "[stock empty] settle (6th, first game): retirement + 6 rivals + 6 dice": { hcu: 0, depth: 0 },
  "[stock empty] publish (7 creatures + 6 battles, one request)": { hcu: 0, depth: 0 },
};

/** Rows the player (or the page on the player's behalf) sends: the total-gas target applies to these. */
const PLAYER_FACING = (name: string) => !["hatchSeed", "hatchSeedKind (stock)", "popSeed", "revealDice", "retire (timeout)", "rematch"].includes(name);

/** Sepolia state gas per new storage slot used by the estimate (measured 97,920-110,980). */
const SLOT_GAS = 105_000;
const TARGET_TOTAL = 12_000_000;
const HARD_TOTAL = 14_000_000;

type Row = { name: string; hash: string; gasUsed: number };
type Conn = Awaited<ReturnType<typeof connectBattleChain>>;

/**
 * Seeds are sealed with an INVALID setup so that the (valid) challenger wins every battle and the evolution gate
 * opens at battle 3 whatever the random draws.
 */
async function scenario(conn: Conn): Promise<{ rows: Row[]; game: string }> {
  const { ethers } = conn;
  const [alice, bob, carol, seedOwner, stranger] = await ethers.getSigners();
  const g = await deployGame(conn);
  const w = await g.enc(seedOwner, [...INVALID, 0]);
  await g.tx(g.game.connect(seedOwner).hatchSeed(w.handles, w.proof));
  const rows: Row[] = [];
  const run = async (name: string, p: Promise<any>) => {
    const r = await g.tx(p);
    rows.push({ name, hash: r.hash, gasUsed: Number(r.gasUsed) });
    return r;
  };
  const enc = (who: any, v: number[]) => g.enc(who, v);

  let e = await enc(seedOwner, [...INVALID, 1]);
  await run("hatchSeed", g.game.connect(seedOwner).hatchSeed(e.handles, e.proof));
  for (let i = 0; i < 3; i++) await g.hatchSeed(seedOwner, INVALID, i);

  await run("hatch", g.game.connect(alice).hatch(1));
  const A = Number(await g.game.creatureCount());
  const battle = async (name: string | null, evolve = { evolve: false, guessElement: 0, guessAffinity: 0 }) => {
    const prev = await g.pendingSettlement(A);
    e = await enc(alice, [...VALID, 0]);
    const p = g.game.connect(alice).battle(A, e.handles, e.proof, evolve, prev.cleartexts, prev.proof);
    return name ? run(name, p) : g.tx(p);
  };
  await battle("battle (first)");
  await battle("battle + settle previous");
  await battle("battle + evolve + settle previous", { evolve: true, guessElement: 1, guessAffinity: 2 });
  await battle("battle + settle previous evolution");
  await battle(null);
  await battle(null);
  const s6 = await g.settlement(Number(await g.game.battleCount()));
  await run("settle (6th) + retirement", g.game.connect(stranger).settle(Number(await g.game.battleCount()), s6.cleartexts, s6.proof));

  const B = (await g.hatch(bob)).id;
  await g.battle(bob, B, VALID, 0);
  const firstDefender = Number((await g.game.getBattle(1)).defender);
  const valid = (await g.game.getCreatureHandles(firstDefender)).record.valid;
  const pd = await conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [valid] });
  await run("popSeed", g.game.connect(stranger).popSeed(firstDefender, pd.checkSignaturesArgs.abiEncodedCleartexts, pd.checkSignaturesArgs.decryptionProof));
  await run("revealDice", g.game.connect(stranger).revealDice(1));

  const C = (await g.hatch(carol)).id;
  const candidates = (await g.creature(C)).candidates;
  await increaseTime(conn, 7 * DAY);
  await run("retire (timeout)", g.game.connect(stranger).retire(B));
  // rematch is needed only once all three candidates are gone: pop the (invalid) seeds among them
  for (const X of candidates) {
    if (X === 0 || X === B || (await g.creature(X)).status !== 1) continue;
    const vx = (await g.game.getCreatureHandles(X)).record.valid;
    const px = await conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [vx] });
    await g.tx(g.game.connect(stranger).popSeed(X, px.checkSignaturesArgs.abiEncodedCleartexts, px.checkSignaturesArgs.decryptionProof));
  }
  await run("rematch", g.game.connect(carol).rematch(C));
  await firstGame(g, rows, run);
  await firstGameStockEmpty(g, rows, run);
  return { rows, game: g.address };
}

/**
 * First game on the production contract: stock seeds sealed INVALID so that battles 3-6 are won (no flee, no
 * evolution: battle 6 carries the end-of-life guesses); the settlement of battle 6 is the final transaction.
 */
async function firstGame(g: any, rows: Row[], run: (name: string, p: Promise<any>) => Promise<any>) {
  const [, , , seedOwner, stranger, , , , dave] = await g.conn.ethers.getSigners();
  const e = await g.enc(seedOwner, [...INVALID, 0]);
  await run("hatchSeedKind (stock)", g.game.connect(seedOwner).hatchSeedKind(SEED_KIND.stock, e.handles, e.proof));
  for (let i = 0; i < 3; i++) await g.hatchSeed(seedOwner, INVALID, i, SEED_KIND.stock);
  await run("hatch (first game: + 2 tutorial seeds)", g.game.connect(dave).hatch(MODE.firstGame));
  const D = Number(await g.game.creatureCount()) - 2;
  const names = [
    "battle vs tutorial seed 1 (first)",
    "battle vs tutorial seed 2 + settle previous",
    "battle vs stock seed + settle previous",
    null,
    null,
    "battle 6 + end-of-life guesses + settle previous",
  ];
  await playSix(g, dave, D, names, run);
  const last = Number(await g.game.battleCount());
  const s6 = await g.settlement(last);
  await run("settle (6th, first game): auto-evolution + retirement + 6 rivals + 6 dice", g.game.connect(stranger).settle(last, s6.cleartexts, s6.proof));
  const c = await g.creature(D);
  if (c.evolvedAt !== 7 || c.status !== 2) throw new Error("first-game scenario did not end with the automatic evolution");
  await publishAll(g, D, c.battles, "publish (first game: 7 creatures + 6 battles, one request)", run);
}

/**
 * First game with an empty stock: battles 3-6 are against rivals minted by the contract (random nature, focus and
 * table setup, so results are random; a first game cannot flee before battle 6). Worst-case battle: it fights a
 * minted rival (drawn and prepared in that transaction) and mints the next one.
 */
async function firstGameStockEmpty(g: any, rows: Row[], run: (name: string, p: Promise<any>) => Promise<any>) {
  const [, , , , stranger, , , , , erin] = await g.conn.ethers.getSigners();
  assert.equal(Number(await g.game.stockCount()), 0, "stock empty");
  await g.hatch(erin, MODE.firstGame);
  const E = Number(await g.game.creatureCount()) - 2;
  const names = [
    null,
    "[stock empty] battle vs tutorial seed 2 + settle previous + mint next rival",
    "[stock empty] battle vs minted rival (drawn now) + mint next rival + settle previous",
    null,
    null,
    "[stock empty] battle 6 vs minted rival + end-of-life guesses + settle previous",
  ];
  await playSix(g, erin, E, names, run);
  const last = Number(await g.game.battleCount());
  const s6 = await g.settlement(last);
  await run("[stock empty] settle (6th, first game): retirement + 6 rivals + 6 dice", g.game.connect(stranger).settle(last, s6.cleartexts, s6.proof));
  const c = await g.creature(E);
  assert.equal(c.status, 2);
  await publishAll(g, E, c.battles, "[stock empty] publish (7 creatures + 6 battles, one request)", run);
}

async function playSix(g: any, player: any, id: number, names: (string | null)[], run: (name: string, p: Promise<any>) => Promise<any>) {
  for (const [k, name] of names.entries()) {
    const prev = await g.pendingSettlement(id);
    const x = await g.enc(player, [...VALID, k % 4]);
    const req = { evolve: false, guessElement: 1, guessAffinity: 2 };
    const p = g.game.connect(player).battle(id, x.handles, x.proof, req, prev.cleartexts, prev.proof);
    if (name) await run(name, p);
    else await g.tx(p);
  }
}

async function publishAll(g: any, id: number, battles: number[], name: string, run: (name: string, p: Promise<any>) => Promise<any>) {
  const [, , , , stranger] = await g.conn.ethers.getSigners();
  const creatures = [id, ...(await Promise.all(battles.map(async (b: number) => Number((await g.game.getBattle(b)).defender))))];
  const pc = await g.publication(creatures, battles);
  assert.equal(pc.handles.length, 32, "one first game = 32 handles (<= 50: one relayer request)");
  await run(name, g.game.connect(stranger).publish(creatures, battles, pc.cleartexts, pc.proof));
}

const fmt = (x: number) => x.toLocaleString("en-US");
const pct = (x: number, of: number) => ((100 * x) / of).toFixed(1) + "%";

describe("ImagoGame: cost (HCU, depth, gas, new storage slots, Sepolia total estimate) and bytecode size", function () {
  this.timeout(1_800_000);

  it("every deployable unit is under 24,576 bytes with a 10% margin", async function () {
    for (const name of ["ImagoGame", "CareerLib", "ExitLib", "BattleLib"]) {
      const a = await hre.artifacts.readArtifact(name);
      const size = (a.deployedBytecode.length - 2) / 2;
      console.log(`      ${name.padEnd(10)} ${fmt(size)} bytes (${pct(size, 24_576)} of 24,576)`);
      assert.ok(size < 0.9 * 24_576, `${name} under 90% of the contract size limit`);
    }
  });

  it("measures every state-changing function; player transactions fit the Sepolia total-gas target", async function () {
    const mock = await connectBattleChain(network, "prague");
    const { rows, game } = await scenario(mock);
    const cfg = await mock.fhevm.getCoprocessorConfig(game);
    const results: any[] = [];
    for (const r of rows) {
      const hcu = await mock.fhevm.computeTransactionHCU(r.hash);
      const mirror = await mirrorGas(mock.ethers, r.hash);
      results.push({ ...r, hcu: hcu.globalHCU, depth: hcu.maxHCUDepth, prodGas: r.gasUsed - mirror.gas });
    }
    for (const r of results) {
      const slots = await newSlots(mock.ethers, r.hash);
      r.gameSlots = slots[game.toLowerCase()] ?? 0;
      r.aclSlots = slots[cfg.ACLAddress.toLowerCase()] ?? 0;
      r.total = r.prodGas + SLOT_GAS * (r.gameSlots + r.aclSlots);
    }

    console.log(
      "\n      " +
        "function".padEnd(84) +
        "| HCU total | HCU depth | gas (mock) | exec gas (mock - mirror) | new slots game / ACL | Sepolia total est. | % 20M HCU | % 5M depth | % 2^24 exec",
    );
    for (const r of results) {
      const over75 = [r.hcu / LIMIT_HCU, r.depth / LIMIT_DEPTH, r.prodGas / TX_GAS_CAP].some((x) => x > 0.75) ? "  <-- above 75% of a limit" : "";
      const overTarget = PLAYER_FACING(r.name) && r.total > TARGET_TOTAL ? "  <-- above the 12M target" : "";
      console.log(
        `      ${r.name.padEnd(84)}| ${fmt(r.hcu).padStart(9)} | ${fmt(r.depth).padStart(9)} | ${fmt(r.gasUsed).padStart(10)} | ${fmt(r.prodGas).padStart(24)} | ${`${r.gameSlots} / ${r.aclSlots}`.padStart(20)} | ${fmt(r.total).padStart(18)} | ${pct(r.hcu, LIMIT_HCU).padStart(9)} | ${pct(r.depth, LIMIT_DEPTH).padStart(10)} | ${pct(r.prodGas, TX_GAS_CAP).padStart(11)}${over75}${overTarget}`,
      );
    }

    for (const r of results) {
      assert.ok(r.hcu < 0.75 * LIMIT_HCU, `${r.name}: HCU total under 75% of 20M`);
      assert.ok(r.depth < 0.75 * LIMIT_DEPTH, `${r.name}: HCU depth under 75% of 5M`);
      assert.ok(r.prodGas < 0.75 * TX_GAS_CAP, `${r.name}: execution gas under 75% of the per-transaction cap`);
      if (PLAYER_FACING(r.name)) assert.ok(r.total <= HARD_TOTAL, `${r.name}: Sepolia total estimate ${fmt(r.total)} <= 14M`);
      assert.deepEqual({ hcu: r.hcu, depth: r.depth }, EXPECTED[r.name], `${r.name}: measured HCU constants`);
    }
  });
});
