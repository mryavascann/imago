// GuestGas: Sepolia ETH for a new guest player's first games, with every limit on-chain. One caller (`dripper`),
// one drip per fresh address, an amount that follows the base fee within [MIN_DRIP, MAX_DRIP], a daily cap, and no
// way to take ETH out other than drips.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { parseEvents, rejectsWith } from "./helpers/game.js";

const { ethers } = await network.connect();
const DAY = 86_400;
const GAMES_GAS = 450_000_000n;
const ONE_GAME_GAS = 150_000_000n;
const MIN_DRIP = ethers.parseEther("0.0003");
const MAX_DRIP = ethers.parseEther("0.005");
const REASON = { ok: 0, gasPrice: 1, dailyCap: 2, balance: 3, given: 4, notFresh: 5 } as const;

const fresh = () => ethers.Wallet.createRandom().address;

/** The next mined block (the next transaction) gets this base fee; eth_call on the local node always sees 0. */
async function baseFee(wei: bigint) {
  await ethers.provider.send("hardhat_setNextBlockBaseFeePerGas", ["0x" + wei.toString(16)]);
}

function expected(fee: bigint) {
  const a = GAMES_GAS * fee;
  return a < MIN_DRIP ? MIN_DRIP : a > MAX_DRIP ? MAX_DRIP : a;
}

describe("GuestGas: gas for new guest players, limits on-chain", function () {
  this.timeout(300_000);
  let dripper: any;
  let funder: any;
  let other: any;

  before(async function () {
    [funder, dripper, other] = await ethers.getSigners();
  });

  async function deployFunded(eth = "1") {
    const g = await ethers.deployContract("GuestGas", [dripper.address]);
    if (eth !== "0") await (await funder.sendTransaction({ to: await g.getAddress(), value: ethers.parseEther(eth) })).wait();
    return g;
  }

  /** Sends a drip at base fee `fee` (the transaction's own block). */
  async function dripAt(g: any, to: string, fee: bigint, from = dripper) {
    await baseFee(fee);
    return g.connect(from).drip(to, { maxFeePerGas: fee * 2n + 1_000_000_000n, maxPriorityFeePerGas: 1n });
  }

  it("the amount follows the base fee: MIN at a low fee, GAMES_GAS x fee in the middle, MAX at a high fee", async function () {
    const g = await deployFunded();
    for (const fee of [100_000n, 5_000_000n, 20_000_000n]) {
      const to = fresh();
      const before = await ethers.provider.getBalance(to);
      const r = await (await dripAt(g, to, fee)).wait();
      const block = await ethers.provider.getBlock(r.blockNumber);
      assert.equal(block.baseFeePerGas, fee, "the drip ran at the chosen base fee");
      const got = (await ethers.provider.getBalance(to)) - before;
      assert.equal(got, expected(fee), `amount at base fee ${fee}`);
      const ev = parseEvents(g, r, "Dripped")[0];
      assert.deepEqual([ev.args.to, BigInt(ev.args.amount)], [to, got]);
      assert.equal(await g.given(to), true);
      console.log(`      base fee ${fee.toLocaleString("en-US")} wei: drip ${ethers.formatEther(got)} ETH, gas ${Number(r.gasUsed).toLocaleString("en-US")}`);
    }
    assert.equal(expected(100_000n), MIN_DRIP);
    assert.equal(expected(5_000_000n), GAMES_GAS * 5_000_000n);
    assert.equal(expected(20_000_000n), MAX_DRIP);
  });

  /** quote() and canDrip(to) read inside a transaction mined at base fee `fee`. */
  async function views(g: any, to: string, fee: bigint) {
    const probe = await ethers.deployContract("GuestGasProbe");
    await baseFee(fee);
    const r = await (await probe.probe(await g.getAddress(), to, { maxFeePerGas: fee * 2n + 1_000_000_000n, maxPriorityFeePerGas: 1n })).wait();
    const q = parseEvents(probe, r, "Quote")[0].args;
    const c = parseEvents(probe, r, "Can")[0].args;
    return { amount: BigInt(q.amount), reason: Number(q.reason), ok: c.ok as boolean, canReason: Number(c.reason), canAmount: BigInt(c.amount) };
  }

  it("quote and canDrip report the amount and the first reason (read at the block's real base fee)", async function () {
    const g = await deployFunded("0");
    const to = fresh();
    let v = await views(g, to, 5_000_000n);
    assert.deepEqual([v.amount, v.reason, v.ok, v.canReason], [GAMES_GAS * 5_000_000n, REASON.balance, false, REASON.balance], "empty contract");
    await (await funder.sendTransaction({ to: await g.getAddress(), value: ethers.parseEther("0.1") })).wait();
    v = await views(g, to, 5_000_000n);
    assert.deepEqual([v.reason, v.ok, v.canReason, v.canAmount], [REASON.ok, true, REASON.ok, GAMES_GAS * 5_000_000n]);
    v = await views(g, to, 100_000n);
    assert.equal(v.amount, MIN_DRIP);
    assert.ok(ONE_GAME_GAS * 40_000_000n > MAX_DRIP);
    v = await views(g, to, 40_000_000n); // ONE_GAME_GAS x fee = 0.006 ETH > MAX_DRIP
    assert.deepEqual([v.amount, v.reason, v.ok, v.canReason], [MAX_DRIP, REASON.gasPrice, false, REASON.gasPrice]);
    v = await views(g, other.address, 5_000_000n);
    assert.deepEqual([v.ok, v.canReason], [false, REASON.notFresh]);
    await (await dripAt(g, to, 5_000_000n)).wait();
    v = await views(g, to, 5_000_000n);
    assert.deepEqual([v.ok, v.canReason], [false, REASON.given]);
  });

  it("each reason makes drip revert with its error, in order", async function () {
    const g = await deployFunded("0");
    const to = fresh();
    // 3: balance below the amount (checked before the address)
    await rejectsWith(dripAt(g, to, 5_000_000n), g, "Underfunded");
    await (await funder.sendTransaction({ to: await g.getAddress(), value: ethers.parseEther("0.05") })).wait();
    // 1: gas price too high (first of all)
    await rejectsWith(dripAt(g, to, 40_000_000n), g, "GasPriceTooHigh");
    // 5: not fresh (an address that already holds ETH)
    await rejectsWith(dripAt(g, other.address, 5_000_000n), g, "NotFresh");
    // 4: already given (checked before freshness: the address now holds ETH too)
    await (await dripAt(g, to, 5_000_000n)).wait();
    await rejectsWith(dripAt(g, to, 5_000_000n), g, "AlreadyGiven");
    // a given address that spent everything is still refused
    assert.equal(await g.given(to), true);
  });

  it("only the dripper may drip", async function () {
    const g = await deployFunded();
    assert.equal(await g.dripper(), dripper.address);
    await rejectsWith(dripAt(g, fresh(), 5_000_000n, other), g, "NotDripper");
    await rejectsWith(dripAt(g, fresh(), 5_000_000n, funder), g, "NotDripper");
  });

  it("the daily cap: 150 drips per UTC day, then refused until the next day", async function () {
    const g = await deployFunded("1");
    // start right after a UTC midnight so that all drips fall on one day
    const now = Number((await ethers.provider.getBlock("latest")).timestamp);
    const midnight = (Math.floor(now / DAY) + 1) * DAY;
    await ethers.provider.send("evm_setNextBlockTimestamp", [midnight + 1]);
    await ethers.provider.send("evm_mine", []);
    const day = BigInt(midnight / DAY);
    for (let i = 0; i < 150; i++) await (await dripAt(g, fresh(), 100_000n)).wait();
    assert.equal(BigInt(await g.dripsOn(day)), 150n);
    await rejectsWith(dripAt(g, fresh(), 100_000n), g, "DailyCapReached");
    assert.equal((await views(g, fresh(), 100_000n)).reason, REASON.dailyCap);
    await ethers.provider.send("evm_setNextBlockTimestamp", [midnight + DAY]);
    await ethers.provider.send("evm_mine", []);
    await (await dripAt(g, fresh(), 100_000n)).wait();
    assert.equal(BigInt(await g.dripsOn(day + 1n)), 1n, "a new day, a new count");
  });

  it("anyone can fund it; no function takes ETH out other than drip", async function () {
    const g = await deployFunded("0");
    const addr = await g.getAddress();
    await (await other.sendTransaction({ to: addr, value: ethers.parseEther("0.2") })).wait();
    await (await funder.sendTransaction({ to: addr, value: ethers.parseEther("0.3") })).wait();
    assert.equal(await ethers.provider.getBalance(addr), ethers.parseEther("0.5"));
    const writable = g.interface.fragments
      .filter((f: any) => f.type === "function" && !["view", "pure"].includes(f.stateMutability))
      .map((f: any) => f.name);
    assert.deepEqual(writable, ["drip"], "the only state-changing function is drip");
    // unknown calldata (no fallback) is refused
    await assert.rejects(other.sendTransaction({ to: addr, data: "0x12345678" }));
    await assert.rejects(other.sendTransaction({ to: addr, data: "0x12345678", value: 1n }));
  });

  it("a recipient that refuses ETH makes the drip revert (nothing marked given)", async function () {
    const g = await deployFunded();
    // any contract without a payable receive or fallback refuses plain ETH: MockGame has neither
    const refuser = await ethers.deployContract("MockGame");
    const to = await refuser.getAddress();
    assert.equal(await ethers.provider.getBalance(to), 0n);
    await rejectsWith(dripAt(g, to, 5_000_000n), g, "SendFailed");
    assert.equal(await g.given(to), false);
  });
});
