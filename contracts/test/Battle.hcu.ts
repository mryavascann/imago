// Cost of the production-shaped entry points: HCU total, HCU sequential depth and gas.
//
// Two in-process chains run the same scenario:
//  (1) `prague` mock chain: HCU (total + depth) from the executor events, and the mock gas. The cleartext mock
//      executor mirrors every FHE result into a storage database through an extra contract
//      (`CleartextArithmetic`); a call tracer measures that mirror's gas.
//  (2) `osaka` chain (EIP-7825 per-transaction gas cap 16,777,216, as on Sepolia) with the cleartext mirror
//      replaced by an empty contract: the gas of the production executor path, under the real cap.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { getHCU } from "@fhevm/hardhat-plugin-v3";
import { connectBattleChain, deployHarness, encrypt8, NO_EVOLVE } from "./helpers/battle.js";

const LIMIT_HCU = 20_000_000;
const LIMIT_DEPTH = 5_000_000;
const BUDGET_HCU = 15_000_000;
const BUDGET_DEPTH = 4_500_000;
const TX_GAS_CAP = 16_777_216;

const MIRROR_SIGNATURES = [
  "recordCast(bytes32,bytes32,uint8)",
  "recordTrivialEncrypt(bytes32,uint256,uint8)",
  "recordVerifyInput(bytes32,bytes32,bytes,uint8)",
  "recordRand(bytes32,uint8,bytes16)",
  "recordRandBounded(bytes32,uint256,bytes16)",
  "recordBinaryOp(uint8,bytes32,bytes32,bytes32,bytes1,uint8)",
  "recordUnaryOp(uint8,bytes32,bytes32,uint8)",
  "recordTernaryOp(uint8,bytes32,bytes32,bytes32,bytes32)",
  "recordNaryOp(uint8,bytes32,bytes32,bytes32[],uint8)",
];

type Row = { name: string; hash: string; gasUsed: number };
type Conn = Awaited<ReturnType<typeof connectBattleChain>>;

// Worst-case-ish inputs: Speed-attuned 8-0-8-0 (largest speed gap and hits), evolved defender (extra HP and
// hit-bonus terms), challenger evolving inside the battle. FHE operations are data-oblivious, so only the
// public branches (evolved / evolve) change the HCU; fresh creature ids make every storage write cold.
async function scenario(conn: Conn, beforeMeasured?: () => Promise<void>): Promise<Row[]> {
  const { ethers } = conn;
  const [ownerA, ownerB] = await ethers.getSigners();
  const h = await deployHarness(conn);
  if (beforeMeasured) {
    await (await h.harness.connect(ownerA).hatch(99)).wait(); // warm-up tx used to locate the mirror
    await beforeMeasured.call(h);
  }
  const rows: Row[] = [];
  const run = async (name: string, txp: Promise<any>) => {
    const receipt = await (await txp).wait();
    assert.equal(receipt.status, 1, `${name} succeeded`);
    rows.push({ name, hash: receipt.hash, gasUsed: Number(receipt.gasUsed) });
  };
  const enc = (owner: any, values: number[]) => encrypt8(conn, h.address, owner.address, values);

  await run("hatch", h.harness.connect(ownerA).hatch(1));
  await (await h.harness.connect(ownerB).hatch(2)).wait();
  await (await h.harness.connect(ownerA).hatch(3)).wait();
  await (await h.harness.connect(ownerA).hatch(4)).wait();
  await (await h.harness.connect(ownerB).forceEvolution(2, 0, 0)).wait();

  const sB = await enc(ownerB, [8, 0, 8, 0, 2]);
  await run("seal (evolved creature)", h.harness.connect(ownerB).seal(2, sB.handles, sB.proof));
  const s4 = await enc(ownerA, [8, 0, 8, 0, 2]);
  await run("seal", h.harness.connect(ownerA).seal(4, s4.handles, s4.proof));

  const sA = await enc(ownerA, [8, 0, 8, 0, 2]);
  await run("battleOneTx", h.harness.connect(ownerA).battleOneTx(1, 2, sA.handles, sA.proof, 0, NO_EVOLVE));
  const sA3 = await enc(ownerA, [8, 0, 8, 0, 2]);
  await run(
    "battleOneTx + evolve",
    h.harness.connect(ownerA).battleOneTx(3, 2, sA3.handles, sA3.proof, 0, { evolve: true, guessElement: 1, guessAffinity: 2 }),
  );
  await run("battleSealed", h.harness.connect(ownerA).battleSealed(3, 2, 0));
  return rows;
}

function selectorsOf(ethers: any): Set<string> {
  return new Set(MIRROR_SIGNATURES.map((s) => ethers.id(s).slice(0, 10)));
}

/** Gas spent inside calls to the cleartext mirror (mock-only overhead), from a call trace. */
async function mirrorGas(ethers: any, hash: string, selectors: Set<string>): Promise<{ gas: number; address?: string }> {
  const trace = await ethers.provider.send("debug_traceTransaction", [hash, { tracer: "callTracer" }]);
  let gas = 0;
  let address: string | undefined;
  const walk = (node: any) => {
    if (node.input && selectors.has(String(node.input).slice(0, 10)) && node.type === "CALL") {
      gas += Number(node.gasUsed);
      address = node.to;
      return;
    }
    for (const c of node.calls ?? []) walk(c);
  };
  walk(trace);
  return { gas, address };
}

type Op = [event: string, type: string, opts?: { scalar?: boolean; n?: number }];
const U8 = "Uint8";
const B = "Bool";
const rep = (k: number, ...ops: Op[]): Op[] => Array.from({ length: k }, () => ops).flat();
const sumN = (n: number): Op => ["FheSum", U8, { n }];
const sc = { scalar: true };

/** Operation list of battleOneTx, step by step, mirroring BattleLib (challenger evolving or not). */
function breakdown(evolve: boolean) {
  const U16 = "Uint16";
  const U64 = "Uint64";
  const steps: { part: string; step: string; list: Op[] }[] = [
    { part: "dice", step: "11 dice: 6 x randEuint8(4), 3 x randEuint8(16), 2 x randEuint8(2)", list: rep(11, ["FheRandBounded", U8]) },
  ];
  if (evolve) {
    steps.push({
      part: "evolve",
      step: "evolution code: element right, affinity right, Radiant, code = element + 4 right + 8 Radiant",
      list: [["FheEq", U8, sc], ["FheEq", U8, sc], ["FheBitAnd", B], ["Cast", B], ["Cast", B], sumN(13)],
    });
  }
  steps.push(
    { part: "prepare", step: "validity (sum, == 16, 5 x lt, and-tree)", list: [sumN(4), ["FheEq", U8, sc], ...rep(5, ["FheLt", U8, sc]), ...rep(5, ["FheBitAnd", B])] },
    {
      part: "prepare",
      step: "attunement bit + boosted stat index + 4 per-stat bonus bits",
      list: [
        ["FheEq", U8],
        ...(evolve ? ([["FheLt", U8, sc], ["FheNot", B], ["FheBitOr", B], ["Cast", B]] as Op[]) : []),
        ["TrivialEncrypt", U8],
        ["FheIfThenElse", U8],
        ...rep(4, ["FheEq", U8, sc], ["Cast", B]),
      ],
    },
    { part: "prepare", step: "effective Power (+7) and Speed", list: [["TrivialEncrypt", U8], sumN(5), sumN(4)] },
    { part: "prepare", step: "armor table T (8 threshold bits, one sum)", list: [sumN(4), ["TrivialEncrypt", U8], ...rep(8, ["FheLt", U8, sc], ["Cast", B]), sumN(13)] },
    {
      part: "prepare",
      step: "HP (diminishing returns, attunement, evolution code)",
      list: evolve
        ? [["FheMin", U8, sc], ["TrivialEncrypt", U8], ["FheGe", U8, sc], ["Cast", B], ["Cast", B], sumN(14)]
        : [["FheMin", U8, sc], ["TrivialEncrypt", U8], sumN(8)],
    },
    { part: "prepare", step: "bar thresholds (hp - hp/2, hp - hp/4)", list: rep(2, ["FheShr", U8, sc], ["FheSub", U8]) },
    {
      part: "fight",
      step: "element relation (one sub) + arena bits + per-hit flat part, both sides (u16 mul)",
      list: [
        ["TrivialEncrypt", U8],
        ["FheSub", U8],
        ["FheBitAnd", U8, sc],
        ...rep(2, ["FheEq", U8, sc]),
        ...rep(2, ["FheNot", B], ["FheEq", U8, sc], ["Cast", U8], ["Cast", U8], ["FheMul", U16], ["FheShr", U16, sc], ["Cast", U16], ["Cast", B], ["Cast", B], sumN(8)),
      ],
    },
    { part: "fight", step: "speed: order, |diff|, surge, +1 bits", list: [["FheGt", U8], ["FheIfThenElse", U8], ["FheIfThenElse", U8], ["FheSub", U8], ["FheGe", U8, sc], ["FheGe", U8, sc]] },
    { part: "fight", step: "first/second striker frame (flat, hp)", list: rep(4, ["FheIfThenElse", U8]) },
    {
      part: "fight",
      step: "6 raw hits (dice to frame, bonuses, crit < diff)",
      list: [
        ["Cast", B],
        ["Cast", B],
        ...[7, 3, 3].flatMap((n): Op[] => [["FheIfThenElse", U8], ["FheIfThenElse", U8], sumN(n), ["FheLt", U8], ["FheShr", U8, sc], ["FheAdd", U8], ["FheIfThenElse", U8], ["FheAdd", U8]]),
      ],
    },
    {
      part: "fight",
      step: "strike chain: faint checks, zeroing, cumulative damage",
      list: [["FheLt", U8], ["FheLt", U8], ["FheIfThenElse", U8], ...rep(2, ["FheBitAnd", B], ["FheIfThenElse", U8], ["FheAdd", U8], ["FheLt", U8], ["FheBitAnd", B], ["FheIfThenElse", U8], ["FheAdd", U8], ["FheLt", U8])],
    },
    {
      part: "fight",
      step: "winner (tie to defender) + validity fold",
      list: [["FheNot", B], ["Cast", B], sumN(3), ["FheAdd", U8], ["FheGt", U8], ["FheBitXor", B], ["FheNot", B], ["FheNot", B], ["FheBitOr", B], ["FheBitAnd", B]],
    },
    {
      part: "fight",
      step: "flags byte (first striker, surge, crits, strike count)",
      list: [["Cast", B], ...rep(2, ["FheBitAnd", B], ["Cast", B]), ["Cast", B], ...rep(5, ["Cast", B]), sumN(5), ["Cast", B], ["TrivialEncrypt", U8], sumN(64)],
    },
    {
      part: "fight",
      step: "shared view handle: 6 hits + flags into one euint64, one >> 1, one mask",
      list: [...rep(7, ["Cast", U8]), ...rep(6, ["FheShl", U64, sc]), ["FheSum", U64, { n: 7 }], ["FheShr", U64, sc], ["FheBitAnd", U64, sc]],
    },
    { part: "fight", step: "own HP bars, both sides (12 lt, 2 packed sums, map back)", list: [...rep(4, ["FheIfThenElse", U8]), ...rep(2, ...rep(3, ["FheLt", U8], ["FheLt", U8], ["Cast", B], ["Cast", B], ["Cast", B]), sumN(63)), ["FheIfThenElse", U8], ["FheIfThenElse", U8]] },
    {
      part: "fight",
      step: "Attuned! + effectiveness; own view handles (challenger euint16, defender euint8)",
      list: [
        ["Cast", B], ["FheBitAnd", U8], ["Cast", B], ["FheBitAnd", U8], ["Cast", B], ["Cast", B], sumN(7),
        ["Cast", U8], ["Cast", U8], ["FheShl", U16, sc], ["FheBitOr", U16], ["FheShl", U8, sc], ["FheBitOr", U8],
      ],
    },
  );
  return steps.map((s) => ({
    part: s.part,
    step: s.step,
    ops: s.list.length,
    hcu: s.list.reduce((x, [ev, t, o]) => x + getHCU(ev, t as any, o), 0),
  }));
}

const fmtM = (x: number) => x.toLocaleString("en-US");
const pct = (x: number, of: number) => ((100 * x) / of).toFixed(1) + "%";

describe("Battle: cost (HCU, depth, gas)", function () {
  this.timeout(1_800_000);

  it("measures hatch, seal, battleOneTx (with and without evolve) and battleSealed", async function () {
    // (1) prague mock chain: HCU + mock gas + mirror gas
    const mock = await connectBattleChain(network, "prague");
    const rows = await scenario(mock);
    const sel = selectorsOf(mock.ethers);
    const results: any[] = [];
    for (const r of rows) {
      const hcu = await mock.fhevm.computeTransactionHCU(r.hash);
      const mirror = await mirrorGas(mock.ethers, r.hash, sel);
      results.push({ ...r, globalHCU: hcu.globalHCU, maxHCUDepth: hcu.maxHCUDepth, mirrorGas: mirror.gas });
    }

    // (2) osaka chain with the cleartext mirror stubbed out: production-path gas under the per-tx cap
    const real = await connectBattleChain(network, "osaka");
    const realSel = selectorsOf(real.ethers);
    const stubRows = await scenario(real, async function (this: any) {
      const hash = (await real.ethers.provider.send("eth_getBlockByNumber", ["latest", false])).transactions[0];
      const { address } = await mirrorGas(real.ethers, hash, realSel);
      assert.ok(address, "cleartext mirror located");
      await real.ethers.provider.send("hardhat_setCode", [address, "0x00"]); // STOP: accepts every call
    });
    for (const [i, r] of stubRows.entries()) results[i].prodGas = r.gasUsed;

    console.log("\n      function                | HCU total | HCU depth | gas (mock) | gas (mirror stubbed, osaka) | % of 20M HCU | % of 5M depth | % of 16.78M gas");
    console.log("      ------------------------|-----------|-----------|------------|-----------------------------|--------------|---------------|----------------");
    for (const r of results) {
      console.log(
        `      ${r.name.padEnd(24)}| ${fmtM(r.globalHCU).padStart(9)} | ${fmtM(r.maxHCUDepth).padStart(9)} | ${String(r.gasUsed).padStart(10)} | ${String(r.prodGas).padStart(27)} | ${pct(r.globalHCU, LIMIT_HCU).padStart(12)} | ${pct(r.maxHCUDepth, LIMIT_DEPTH).padStart(13)} | ${pct(r.prodGas, TX_GAS_CAP).padStart(14)}`,
      );
    }
    console.log("\n      mock gas minus traced mirror gas (cross-check of the stubbed column):");
    for (const r of results) console.log(`      ${r.name.padEnd(24)} ${r.gasUsed - r.mirrorGas}`);

    // Per-step breakdown of battleOneTx by counting the operations of each step (priced with the plugin's
    // own HCULimit v0.5.0 table) and checking the counts against the measured totals.
    const byName = Object.fromEntries(results.map((r) => [r.name, r]));
    const steps = breakdown(false);
    const prepareHCU = steps.filter((s) => s.part === "prepare").reduce((x, s) => x + s.hcu, 0);
    const diceHCU = steps.filter((s) => s.part === "dice").reduce((x, s) => x + s.hcu, 0);
    const fightHCU = steps.filter((s) => s.part === "fight").reduce((x, s) => x + s.hcu, 0);
    assert.equal(prepareHCU, byName["seal"].globalHCU, "op count of prepare matches seal");
    assert.equal(diceHCU + fightHCU, byName["battleSealed"].globalHCU, "op count of dice + fight matches battleSealed");
    assert.equal(prepareHCU + diceHCU + fightHCU, byName["battleOneTx"].globalHCU, "op count matches battleOneTx");
    const evoSteps = breakdown(true);
    const evoTotal = evoSteps.reduce((x, s) => x + s.hcu, 0);
    assert.equal(evoTotal, byName["battleOneTx + evolve"].globalHCU, "op count matches battleOneTx + evolve");
    console.log("\n      battleOneTx per-step HCU (op counts x HCULimit v0.5.0 prices; sums equal the measured totals):");
    for (const s of steps) console.log(`      ${s.part.padEnd(8)} ${s.step.padEnd(58)} ${String(s.ops).padStart(3)} ops ${fmtM(s.hcu).padStart(8)}`);
    console.log(`      evolution adds ${fmtM(evoTotal - byName["battleOneTx"].globalHCU)} (evolve + Radiant/Plain/Scarred terms in prepare)`);

    for (const r of results) {
      assert.ok(r.globalHCU < LIMIT_HCU, `${r.name}: HCU total under the protocol limit`);
      assert.ok(r.maxHCUDepth < LIMIT_DEPTH, `${r.name}: HCU depth under the protocol limit`);
      assert.ok(r.globalHCU < BUDGET_HCU, `${r.name}: HCU total under our 15M budget`);
      assert.ok(r.maxHCUDepth < BUDGET_DEPTH, `${r.name}: HCU depth under our 4.5M budget`);
      assert.ok(r.prodGas < TX_GAS_CAP, `${r.name}: production-path gas under the EIP-7825 cap`);
    }
  });
});
