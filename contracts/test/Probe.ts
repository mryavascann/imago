import assert from "node:assert/strict";
import { network } from "hardhat";

const { ethers, fhevm } = await network.connect();

describe("Probe (local mock)", function () {
  it("plays with four inputs under one proof, settles once with a KMS proof, and enforces the ACL", async function () {
    const [player] = await ethers.getSigners();
    const probe = await ethers.deployContract("Probe");
    const probeAddress = await probe.getAddress();

    const { encryptedValues, inputProof } = await fhevm.client.encryptValues({
      values: [
        { type: "euint8", value: 2 },
        { type: "euint8", value: 1 },
        { type: "euint8", value: 3 },
        { type: "euint8", value: 0 },
      ],
      contractAddress: probeAddress,
      userAddress: player.address,
    });
    const h = encryptedValues.map((v) => String(v));

    const receipt = await (await probe.connect(player).play(h[0], h[1], h[2], h[3], inputProof)).wait();
    const played = receipt!.logs
      .map((log) => {
        try {
          return probe.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .find((e) => e?.name === "Played");
    assert.ok(played, "Played event");
    console.log(`      inputAllowedToContract = ${played.args.inputAllowedToContract}`);

    const round = await probe.getRound(0);
    const { clearValue: hitClear, checkSignaturesArgs } = await fhevm.helpers.decryptPublicBoolWithSignatures({
      ebool: round.hit,
    });
    const sealedClear = await fhevm.cleartextDb.readUint8({ euint8: round.sealed_ });
    assert.equal(hitClear, sealedClear === 2);

    await (await probe.settle(0, hitClear, checkSignaturesArgs.decryptionProof)).wait();
    const settled = await probe.getRound(0);
    assert.equal(settled.settled, true);
    assert.equal(settled.hitClear, hitClear);

    // A second settle must revert with AlreadySettled(0).
    const selector = probe.interface.getError("AlreadySettled")!.selector;
    await assert.rejects(probe.settle(0, hitClear, checkSignaturesArgs.decryptionProof), (err: unknown) => {
      const data = JSON.stringify(err, Object.getOwnPropertyNames(err as object));
      return data.includes("AlreadySettled") || data.includes(selector.slice(2));
    });

    // Permit start: earlier of the chain clock (checked on-chain) and the wall clock (checked by the SDK).
    const latest = await ethers.provider.getBlock("latest");
    const options = { validity: { startTimestamp: Math.min(latest!.timestamp, Math.floor(Date.now() / 1000)) - 60, durationDays: 1 } };

    // `mine` = hit ? (2+1+3+0) : 1, decryptable by the player.
    const mine = await fhevm.helpers.decryptUint8({
      euint8: round.mine,
      contractAddress: probeAddress,
      userAddress: player.address,
      options,
    });
    assert.equal(mine, hitClear ? 6 : 1);

    // `sealed_` is only allowed to the contract itself: the player's decryption must fail.
    await assert.rejects(
      fhevm.helpers.decryptUint8({ euint8: round.sealed_, contractAddress: probeAddress, userAddress: player.address, options }),
    );
  });
});
