// Faucet: one drip of 50 test tokens per wallet, paid from the faucet's own encrypted balance.
import assert from "node:assert/strict";
import { network } from "hardhat";
import { connectBattleChain } from "./helpers/battle.js";
import { parseEvents, rejectsWith } from "./helpers/game.js";
import { DRIP, TOKEN } from "./helpers/season.js";

const conn = await connectBattleChain(network);
const { ethers } = conn;

describe("Faucet: one drip per wallet", function () {
  this.timeout(300_000);

  async function balance(token: any, account: string): Promise<bigint> {
    const h = await token.confidentialBalanceOf(account);
    if (BigInt(h) === 0n) return 0n;
    return BigInt(await conn.fhevm.cleartextDb.readUint64({ euint64: h }));
  }

  it("each wallet drips 50 tokens once; a second call reverts", async function () {
    const [a, b] = await ethers.getSigners();
    const token = await ethers.deployContract("MockCUSDT");
    const faucet = await ethers.deployContract("Faucet", [await token.getAddress()]);
    const fAddr = await faucet.getAddress();
    await (await token.mint(fAddr, 120n * TOKEN)).wait();
    assert.equal(BigInt(await faucet.DRIP()), DRIP);

    assert.equal(await faucet.claimed(a.address), false);
    const r = await (await faucet.connect(a).drip()).wait();
    assert.equal(parseEvents(faucet, r, "Dripped")[0].args.wallet, a.address);
    assert.equal(await balance(token, a.address), DRIP);
    assert.equal(await faucet.claimed(a.address), true);
    await rejectsWith(faucet.connect(a).drip(), faucet, "AlreadyClaimed");

    await (await faucet.connect(b).drip()).wait();
    assert.equal(await balance(token, b.address), DRIP);
    assert.equal(await balance(token, fAddr), 20n * TOKEN);
    // the holder can decrypt its own balance (the token allowed it)
    const h = await token.confidentialBalanceOf(b.address);
    const latest = await ethers.provider.getBlock("latest");
    const options = { validity: { startTimestamp: Math.min(latest.timestamp, Math.floor(Date.now() / 1000)) - 60, durationDays: 30 } };
    const clear = await conn.fhevm.helpers.decryptUint64({ euint64: h, contractAddress: await token.getAddress(), userAddress: b.address, options });
    assert.equal(BigInt(clear), DRIP);
  });

  it("an empty faucet moves zero (ERC-7984 semantics) and still marks the wallet as claimed", async function () {
    const [, , c] = await ethers.getSigners();
    const token = await ethers.deployContract("MockCUSDT");
    const faucet = await ethers.deployContract("Faucet", [await token.getAddress()]);
    await (await token.mint(await faucet.getAddress(), 10n * TOKEN)).wait();
    await (await faucet.connect(c).drip()).wait();
    assert.equal(await balance(token, c.address), 0n);
    assert.equal(await balance(token, await faucet.getAddress()), 10n * TOKEN);
    assert.equal(await faucet.claimed(c.address), true);
  });
});
