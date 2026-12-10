// GuestGasV2: Sepolia ETH for guest players, topped up when low, with every limit on-chain. One caller
// (`dripper`); a drip only to a LOW address (balance x 4 < amount) and only up to one full drip (sends amount -
// balance); at most 4 drips per address; 300 drips per UTC day; the amount follows the base fee within
// [MIN_DRIP, MAX_DRIP] and nothing is given while one first game would cost more than MAX_DRIP. No way to take ETH
// out other than drips.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { parseEvents, rejectsWith } from "./helpers/game.js";

const { ethers } = await network.connect();
const DAY = 86_400;
const GAMES_GAS = 450_000_000n;
const ONE_GAME_GAS = 150_000_000n;
const MIN_DRIP = ethers.parseEther("0.0003");
const MAX_DRIP = ethers.parseEther("0.005");
const REASON = { ok: 0, gasPrice: 1, dailyCap: 2, balance: 3, used: 4, notLow: 5 } as const;
const MID = 5_000_000n; // amount 0.00225 ETH

const fresh = () => ethers.Wallet.createRandom().address;

/** The next mined block (the next transaction) gets this base fee; eth_call on the local node always sees 0. */
async function baseFee(wei: bigint) {
  await ethers.provider.send("hardhat_setNextBlockBaseFeePerGas", ["0x" + wei.toString(16)]);
}

function expected(fee: bigint) {
  const a = GAMES_GAS * fee;
  return a < MIN_DRIP ? MIN_DRIP : a > MAX_DRIP ? MAX_DRIP : a;
}

async function setBalance(addr: string, wei: bigint) {
  await ethers.provider.send("hardhat_setBalance", [addr, "0x" + wei.toString(16)]);
}

describe("GuestGasV2: top-ups for guest players, limits on-chain", function () {
  this.timeout(300_000);
  let dripper: any;
  let funder: any;
  let other: any;

  before(async function () {
    [funder, dripper, other] = await ethers.getSigners();
  });

  async function deployFunded(eth = "1") {
    const g = await ethers.deployContract("GuestGasV2", [dripper.address]);
    if (eth !== "0") await (await funder.sendTransaction({ to: await g.getAddress(), value: ethers.parseEther(eth) })).wait();
    return g;
  }

  async function dripAt(g: any, to: string, fee: bigint, from = dripper) {
    await baseFee(fee);
    // fixed gas limit: the local node runs eth_estimateGas with a zero base fee too (the amount would be MIN_DRIP)
    return g.connect(from).drip(to, { gasLimit: 200_000, maxFeePerGas: fee * 2n + 1_000_000_000n, maxPriorityFeePerGas: 1n });
  }

  async function views(g: any, to: string, fee: bigint) {
    const probe = await ethers.deployContract("GuestGasV2Probe");
    await baseFee(fee);
    const r = await (await probe.probe(await g.getAddress(), to, { maxFeePerGas: fee * 2n + 1_000_000_000n, maxPriorityFeePerGas: 1n })).wait();
    const q = parseEvents(probe, r, "Quote")[0].args;
    const c = parseEvents(probe, r, "Can")[0].args;
    return { amount: BigInt(q.amount), reason: Number(q.reason), ok: c.ok as boolean, canReason: Number(c.reason), send: BigInt(c.send) };
  }

  it("a fresh address gets the full amount at low, middle and high base fees", async function () {
    const g = await deployFunded();
    for (const fee of [100_000n, MID, 20_000_000n]) {
      const to = fresh();
      const r = await (await dripAt(g, to, fee)).wait();
      assert.equal(await ethers.provider.getBalance(to), expected(fee), `amount at base fee ${fee}`);
      const ev = parseEvents(g, r, "Dripped")[0].args;
      assert.deepEqual([ev.to, BigInt(ev.sent), Number(ev.count)], [to, expected(fee), 1]);
      assert.equal(Number(await g.drips(to)), 1);
      console.log(`      base fee ${fee.toLocaleString("en-US")} wei: drip ${ethers.formatEther(expected(fee))} ETH, gas ${Number(r.gasUsed).toLocaleString("en-US")}`);
    }
    assert.deepEqual([expected(100_000n), expected(MID), expected(20_000_000n)], [MIN_DRIP, GAMES_GAS * MID, MAX_DRIP]);
  });

  it("a top-up only when low: exactly a quarter is refused, just below is topped up to the amount", async function () {
    const g = await deployFunded();
    const amount = expected(MID);
    const to = fresh();
    await setBalance(to, amount / 4n); // balance x 4 == amount: not low
    await rejectsWith(dripAt(g, to, MID), g, "NotLow");
    let v = await views(g, to, MID);
    assert.deepEqual([v.ok, v.canReason], [false, REASON.notLow]);
    await setBalance(to, amount / 4n - 1n);
    v = await views(g, to, MID);
    assert.deepEqual([v.ok, v.canReason, v.send], [true, REASON.ok, amount - (amount / 4n - 1n)]);
    const r = await (await dripAt(g, to, MID)).wait();
    assert.equal(BigInt(parseEvents(g, r, "Dripped")[0].args.sent), amount - (amount / 4n - 1n), "sent = amount - balance");
    assert.equal(await ethers.provider.getBalance(to), amount, "ends at one full drip");
    // full now: not low
    await rejectsWith(dripAt(g, to, MID), g, "NotLow");
  });

  it("at most 4 drips per address", async function () {
    const g = await deployFunded();
    const to = fresh();
    for (let i = 1; i <= 4; i++) {
      await setBalance(to, 0n); // spent it all
      const r = await (await dripAt(g, to, MID)).wait();
      if (i === 2) console.log(`      top-up drip (second drip to an address): gas ${Number(r.gasUsed).toLocaleString("en-US")}`);
      assert.equal(Number(await g.drips(to)), i);
    }
    await setBalance(to, 0n);
    await rejectsWith(dripAt(g, to, MID), g, "DripsUsed");
    const v = await views(g, to, MID);
    assert.deepEqual([v.ok, v.canReason], [false, REASON.used]);
    assert.equal(Number(await g.MAX_DRIPS_PER_ADDRESS()), 4);
  });

  it("views: amount and reasons, including the closed case (read inside a transaction)", async function () {
    const g = await deployFunded("0");
    const to = fresh();
    let v = await views(g, to, MID);
    assert.deepEqual([v.amount, v.reason, v.ok, v.canReason, v.send], [GAMES_GAS * MID, REASON.balance, false, REASON.balance, GAMES_GAS * MID]);
    await (await funder.sendTransaction({ to: await g.getAddress(), value: ethers.parseEther("0.1") })).wait();
    v = await views(g, to, 100_000n);
    assert.deepEqual([v.amount, v.reason, v.ok, v.send], [MIN_DRIP, REASON.ok, true, MIN_DRIP]);
    assert.ok(ONE_GAME_GAS * 40_000_000n > MAX_DRIP);
    v = await views(g, to, 40_000_000n); // closed: one first game would cost more than MAX_DRIP
    assert.deepEqual([v.amount, v.reason, v.ok, v.canReason], [MAX_DRIP, REASON.gasPrice, false, REASON.gasPrice]);
    await rejectsWith(dripAt(g, to, 40_000_000n), g, "GasPriceTooHigh");
  });

  it("underfunded compares the contract balance with what would be SENT, not the full amount", async function () {
    const g = await deployFunded("0");
    const amount = expected(MID); // 0.00225
    const to = fresh();
    const bal = amount / 4n - 1n;
    await setBalance(to, bal);
    const send = amount - bal;
    await (await funder.sendTransaction({ to: await g.getAddress(), value: send })).wait(); // exactly enough for the top-up
    const v = await views(g, to, MID);
    assert.equal(v.reason, REASON.balance, "quote: below a full amount");
    assert.deepEqual([v.ok, v.canReason, v.send], [true, REASON.ok, send], "canDrip: enough for this top-up");
    await (await dripAt(g, to, MID)).wait();
    assert.equal(await ethers.provider.getBalance(await g.getAddress()), 0n);
    // a fresh address now: the contract cannot send the full amount
    await rejectsWith(dripAt(g, fresh(), MID), g, "Underfunded");
  });

  it("only the dripper may drip", async function () {
    const g = await deployFunded();
    assert.equal(await g.dripper(), dripper.address);
    await rejectsWith(dripAt(g, fresh(), MID, other), g, "NotDripper");
    await rejectsWith(dripAt(g, fresh(), MID, funder), g, "NotDripper");
  });

  it("the daily cap: 300 drips per UTC day (top-ups count), then refused until the next day", async function () {
    const g = await deployFunded("1");
    const now = Number((await ethers.provider.getBlock("latest")).timestamp);
    const midnight = (Math.floor(now / DAY) + 1) * DAY;
    await ethers.provider.send("evm_setNextBlockTimestamp", [midnight + 1]);
    await ethers.provider.send("evm_mine", []);
    const day = BigInt(midnight / DAY);
    const again = fresh();
    await (await dripAt(g, again, 100_000n)).wait();
    await setBalance(again, 0n);
    await (await dripAt(g, again, 100_000n)).wait(); // a top-up counts
    for (let i = 0; i < 298; i++) await (await dripAt(g, fresh(), 100_000n)).wait();
    assert.equal(BigInt(await g.dripsOn(day)), 300n);
    await rejectsWith(dripAt(g, fresh(), 100_000n), g, "DailyCapReached");
    assert.equal((await views(g, fresh(), 100_000n)).reason, REASON.dailyCap);
    await ethers.provider.send("evm_setNextBlockTimestamp", [midnight + DAY]);
    await ethers.provider.send("evm_mine", []);
    await (await dripAt(g, fresh(), 100_000n)).wait();
    assert.equal(BigInt(await g.dripsOn(day + 1n)), 1n, "a new day, a new count");
  });

  it("a recipient that refuses ETH makes the drip revert with nothing recorded", async function () {
    const g = await deployFunded();
    const refuser = await ethers.deployContract("MockGame"); // no receive, no fallback
    const to = await refuser.getAddress();
    const day = BigInt(Math.floor(Number((await ethers.provider.getBlock("latest")).timestamp) / DAY));
    const before = BigInt(await g.dripsOn(day));
    await rejectsWith(dripAt(g, to, MID), g, "SendFailed");
    assert.equal(Number(await g.drips(to)), 0);
    assert.equal(BigInt(await g.dripsOn(day)), before);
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
    assert.deepEqual(writable, ["drip"]);
    await assert.rejects(other.sendTransaction({ to: addr, data: "0x12345678" }));
    await assert.rejects(other.sendTransaction({ to: addr, data: "0x12345678", value: 1n }));
  });
});
