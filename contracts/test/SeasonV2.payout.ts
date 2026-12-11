// SeasonVaultV2 payout rule ("ticket back for the top half, weighted bonus towards the top"): exact integer math
// checked against the reference implementation (payoutEInt, tools/sim/season-economy.mjs) for every N from 0 to 300
// and several pools and prices, with its guarantees: prizes + dust == pool, prizes non-increasing by rank, every
// paid rank at least the price whenever the pool covers k x price. Also the constructor's parameter checks.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { rejectsWith } from "./helpers/game.js";
import { config, deploySeasonV2, DEPLOY_BAND_WEIGHT, DEPLOY_BANDS, E_BANDS, payoutEInt } from "./helpers/season2.js";

const { ethers } = await network.connect();

describe("SeasonVaultV2: payout rule", function () {
  this.timeout(900_000);

  function pools(N: number, price: bigint): bigint[] {
    const k = BigInt(Math.ceil(N / 2));
    const share = (BigInt(N) * price * 85n) / 100n;
    return [0n, 1n, 7n, 1_000n, share, share + 123_456_789n, k * price - 1n, k * price, BigInt(N) * price * 3n + 5n].filter((p) => p >= 0n && p < 2n ** 64n);
  }

  /** Weight of each paid rank (0-based), as the reference assigns it. */
  function weightsOf(N: number, bands: any[]) {
    const k = Math.ceil((N * 5000) / 10000);
    const w: number[] = new Array(k).fill(0);
    let prev = 0;
    for (const b of bands) {
      const lim = b.abs != null ? b.abs : Math.ceil((N * b.bps) / 10000);
      const up = Math.min(k, Math.max(prev, lim));
      for (let i = prev; i < up; i++) w[i] = b.w;
      prev = up;
    }
    return w;
  }

  async function grid(price: bigint, Ns: number[], bandWeight?: number[], bands: any[] = E_BANDS) {
    const [t] = await ethers.getSigners();
    const s = await deploySeasonV2({ ethers, fhevm: null } as any, t.address, { price, bandWeight });
    let checked = 0;
    for (const N of Ns) {
      const k = Math.ceil((N * 5000) / 10000);
      for (const pool of pools(N, price)) {
        const ref = payoutEInt(N, pool, price, bands);
        const got = await s.vault.prizeList(N, pool);
        const prizes = [...got.prizes].map(BigInt);
        assert.equal(prizes.length, k, `k at N=${N}`);
        assert.deepEqual(prizes, ref.prizes.slice(0, k), `prizes = reference at N=${N}, pool=${pool}, price=${price}`);
        assert.equal(BigInt(got.dust), ref.dust, `dust = reference at N=${N}, pool=${pool}`);
        assert.equal(prizes.reduce((a, b) => a + b, 0n) + BigInt(got.dust), pool, "prizes + dust == pool");
        for (let i = 1; i < prizes.length; i++) assert.ok(prizes[i] <= prizes[i - 1], `non-increasing at N=${N} rank ${i + 1}`);
        if (BigInt(k) * price <= pool) for (const p of prizes) assert.ok(p >= price, `every paid rank >= price at N=${N}, pool=${pool}`);
        if (N === 0) assert.equal(BigInt(got.dust), pool, "N = 0: the whole pool rolls over");
        const w = weightsOf(N, bands);
        const floor = BigInt(k) * price <= pool ? price : k > 0 ? pool / BigInt(k) : 0n;
        for (let i = 0; i < k; i++) if (w[i] === 0) assert.equal(prizes[i], floor, `zero-weight rank ${i + 1} gets exactly F at N=${N}`);
        checked++;
      }
    }
    return { s, checked };
  }

  it("equals the reference for every N in 0..300 at price 10 cUSDT, with the guarantees", async function () {
    const Ns = Array.from({ length: 301 }, (_, i) => i);
    const { s, checked } = await grid(10_000_000n, Ns);
    console.log(`      ${checked} (N, pool) cases checked`);
    // prizeAt agrees with the list (and is 0 outside 1..k)
    for (const [N, pool] of [[1, 8_500_000n], [7, 59_500_000n], [200, 1_700_000_000n], [300, 2_550_000_123n]] as [number, bigint][]) {
      const list = [...(await s.vault.prizeList(N, pool)).prizes].map(BigInt);
      for (const r of [1, 2, 3, 4, Math.max(1, list.length), list.length + 1]) {
        assert.equal(BigInt(await s.vault.prizeAt(N, pool, r)), list[r - 1] ?? 0n, `prizeAt(${N}, ${pool}, ${r})`);
      }
      assert.equal(BigInt(await s.vault.prizeAt(N, pool, 0)), 0n);
    }
    // the defaults at N = 200 with 85% of the tickets in the pool: rank 1 gets the most, every paid rank >= price
    const r200 = [...(await s.vault.prizeList(200, 1_700_000_000n)).prizes].map(BigInt);
    console.log(`      N = 200, pool 1,700 cUSDT: rank 1 ${Number(r200[0]) / 1e6}, rank 2 ${Number(r200[1]) / 1e6}, rank 3 ${Number(r200[2]) / 1e6}, rank 100 ${Number(r200[99]) / 1e6} cUSDT`);
  });

  it("deployment weights (last band 0): every N in 1..300 equals the reference; the last band gets exactly F", async function () {
    const Ns = Array.from({ length: 300 }, (_, i) => i + 1);
    const { s, checked } = await grid(10_000_000n, Ns, DEPLOY_BAND_WEIGHT, DEPLOY_BANDS);
    console.log(`      ${checked} (N, pool) cases checked with weights 60, 35, 25 / 12, 7, 4, 2, 0`);
    const r = [...(await s.vault.prizeList(200, 1_700_000_000n)).prizes].map(BigInt);
    assert.equal(r[99], 10_000_000n, "N = 200: rank 100 (last band) gets exactly the ticket price");
    console.log(`      N = 200, pool 1,700 cUSDT: rank 1 ${Number(r[0]) / 1e6}, rank 2 ${Number(r[1]) / 1e6}, rank 3 ${Number(r[2]) / 1e6}, rank 60 ${Number(r[59]) / 1e6}, rank 61 ${Number(r[60]) / 1e6}, rank 100 ${Number(r[99]) / 1e6} cUSDT`);
  });

  it("equals the reference at other prices (1 unit, 3 cUSDT, 1,000 cUSDT)", async function () {
    const Ns = Array.from({ length: 44 }, (_, i) => i * 7).concat([1, 2, 3, 4, 5, 299, 300]);
    for (const price of [1n, 3_000_000n, 1_000_000_000n]) await grid(price, Ns);
  });

  it("the constructor rejects increasing weights, unordered bands and a last band other than paidBps", async function () {
    const [t] = await ethers.getSigners();
    const token = await ethers.deployContract("MockCUSDT");
    const game = await ethers.deployContract("MockGame");
    const args = async (c: any) => [await game.getAddress(), await token.getAddress(), t.address, c];
    const base = config(1_000);
    const factory = await ethers.getContractFactory("SeasonVaultV2");
    const bad = async (c: any) => rejectsWith(factory.deploy(...(await args(c))), factory, "BadParameters");
    await bad({ ...base, podiumWeight: [60, 61, 25] });
    await bad({ ...base, bandWeight: [12, 7, 4, 5, 1] });
    await bad({ ...base, podiumWeight: [60, 35, 10], bandWeight: [12, 7, 4, 2, 1] }); // 10 then 12: increases
    await bad({ ...base, bandBps: [100, 500, 500, 3000, 5000] });
    await bad({ ...base, bandBps: [100, 500, 1000, 3000, 6000] }); // last != paidBps
    await bad({ ...base, paidBps: 0, bandBps: [100, 500, 1000, 3000, 0] });
    await bad({ ...base, price: 0 });
    await bad({ ...base, podiumWeight: [0, 0, 0], bandWeight: [0, 0, 0, 0, 0] }); // rank 1 needs a weight
    await bad({ ...base, bandWeight: [12, 7, 0, 2, 0] }); // back up after zero
    await factory.deploy(...(await args({ ...base, bandWeight: [12, 7, 4, 0, 0] }))); // zeros once reached: fine
    const ok = await factory.deploy(...(await args(base)));
    const b = await ok.bands();
    assert.deepEqual([...b.weights].map(Number), [60, 35, 25, 12, 7, 4, 2, 1]);
    assert.deepEqual([...b.limitsBps].map(Number), [100, 500, 1000, 3000, 5000]);
  });
});
