// Cost of every state-changing ImagoGame function: HCU total and depth (asserted against the measured constants
// below; FHE operations are data-oblivious, so they are exact), gas on the mock chain, production-path gas = mock
// gas minus the gas of the cleartext mirror calls (call trace; Battle.hcu.ts shows this equals the stubbed-mirror
// gas within 0.02M; settlement needs the mock's public decryption, so the mirror cannot be stubbed here), and
// storage slots created in the game contract and in the ACL (prestate diff; the mock's cleartext store is not
// counted: it does not exist in production). Also bytecode sizes.
import assert from "node:assert/strict";
import hre, { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { DAY, deployGame, INVALID, increaseTime, VALID } from "./helpers/game.js";
import { LIMIT_DEPTH, LIMIT_HCU, mirrorGas, newSlots, TX_GAS_CAP } from "./helpers/cost.js";

/** Measured on the mock (HCULimit v0.5.0 prices); a change in FHE work changes these numbers. */
const EXPECTED: Record<string, { hcu: number; depth: number }> = {
  hatchSeed: { hcu: 2_523_980, depth: 372_964 },
  hatch: { hcu: 601_000, depth: 138_000 },
  "battle (first)": { hcu: 8_520_694, depth: 2_310_860 },
  "battle + settle previous": { hcu: 8_520_694, depth: 2_310_860 },
  "battle + evolve + settle previous": { hcu: 8_630_892, depth: 2_334_860 },
  "battle + settle previous evolution": { hcu: 8_580_890, depth: 2_334_860 },
  "settle (6th) + retirement": { hcu: 0, depth: 0 },
  popSeed: { hcu: 0, depth: 0 },
  revealDice: { hcu: 0, depth: 0 },
  "retire (timeout)": { hcu: 0, depth: 0 },
  rematch: { hcu: 0, depth: 0 },
};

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
  const X = (await g.creature(C)).opponent;
  await increaseTime(conn, 7 * DAY);
  await run("retire (timeout)", g.game.connect(stranger).retire(B));
  if (X !== B) {
    const vx = (await g.game.getCreatureHandles(X)).record.valid;
    const px = await conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [vx] });
    await g.tx(g.game.connect(stranger).popSeed(X, px.checkSignaturesArgs.abiEncodedCleartexts, px.checkSignaturesArgs.decryptionProof));
  }
  await run("rematch", g.game.connect(carol).rematch(C));
  return { rows, game: g.address };
}

const fmt = (x: number) => x.toLocaleString("en-US");
const pct = (x: number, of: number) => ((100 * x) / of).toFixed(1) + "%";

describe("ImagoGame: cost (HCU, depth, gas, new storage slots) and bytecode size", function () {
  this.timeout(1_800_000);

  it("deployed bytecode of ImagoGame and BattleLib is under 24,576 bytes", async function () {
    for (const name of ["ImagoGame", "BattleLib"]) {
      const a = await hre.artifacts.readArtifact(name);
      const size = (a.deployedBytecode.length - 2) / 2;
      console.log(`      ${name.padEnd(10)} ${fmt(size)} bytes (${pct(size, 24_576)} of 24,576)`);
      assert.ok(size < 24_576, `${name} under the contract size limit`);
    }
  });

  it("measures every state-changing function", async function () {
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
    }

    console.log("\n      function                             | HCU total | HCU depth | gas (mock) | gas (mock - mirror) | new slots game / ACL | % 20M HCU | % 5M depth | % 16.78M gas");
    for (const r of results) {
      const flags = [r.hcu / LIMIT_HCU, r.depth / LIMIT_DEPTH, r.prodGas / TX_GAS_CAP].some((x) => x > 0.75) ? "  <-- above 75% of a limit" : "";
      console.log(
        `      ${r.name.padEnd(37)}| ${fmt(r.hcu).padStart(9)} | ${fmt(r.depth).padStart(9)} | ${fmt(r.gasUsed).padStart(10)} | ${fmt(r.prodGas).padStart(19)} | ${`${r.gameSlots} / ${r.aclSlots}`.padStart(20)} | ${pct(r.hcu, LIMIT_HCU).padStart(9)} | ${pct(r.depth, LIMIT_DEPTH).padStart(10)} | ${pct(r.prodGas, TX_GAS_CAP).padStart(12)}${flags}`,
      );
    }

    for (const r of results) {
      assert.ok(r.hcu < LIMIT_HCU, `${r.name}: HCU total under 20M`);
      assert.ok(r.depth < LIMIT_DEPTH, `${r.name}: HCU depth under 5M`);
      assert.ok(r.prodGas < TX_GAS_CAP, `${r.name}: production-path gas under the per-transaction cap`);
      assert.deepEqual({ hcu: r.hcu, depth: r.depth }, EXPECTED[r.name], `${r.name}: measured HCU constants`);
    }
  });
});
