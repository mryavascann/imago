// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8, externalEuint8 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Probe
/// @notice Smallest end-to-end check of the confidential pipeline the game relies on:
///         four encrypted inputs under one proof, an encrypted random draw, `eq` + `select`,
///         a publicly decryptable result settled on-chain with a KMS proof, a value only the
///         caller can decrypt, and a value nobody can decrypt.
/// @dev    Not part of the game. Used to measure the Sepolia round trip before the game is built.
contract Probe is ZamaEthereumConfig {
    struct Round {
        address player;
        ebool hit; // publicly decryptable: did the first input equal the hidden die?
        euint8 mine; // only the player may decrypt
        euint8 sealed_; // nobody may decrypt (only this contract holds it)
        bool settled;
        bool hitClear;
    }

    uint256 public roundCount;
    mapping(uint256 => Round) private _rounds;

    event Played(uint256 indexed id, address indexed player, bool inputAllowedToContract);
    event Settled(uint256 indexed id, bool hit);

    error AlreadySettled(uint256 id);
    error UnknownRound(uint256 id);

    /// @notice Submit four encrypted numbers (0..3 each is the intended range) under a single input proof.
    function play(
        externalEuint8 in0,
        externalEuint8 in1,
        externalEuint8 in2,
        externalEuint8 in3,
        bytes calldata inputProof
    ) external returns (uint256 id) {
        euint8 a = FHE.fromExternal(in0, inputProof);
        euint8 b = FHE.fromExternal(in1, inputProof);
        euint8 c = FHE.fromExternal(in2, inputProof);
        euint8 d = FHE.fromExternal(in3, inputProof);

        // Recorded so the v0.14 "fromExternal no longer grants transient access" behaviour is observable on-chain.
        bool allowedBefore = FHE.isAllowed(a, address(this));
        FHE.allowTransient(a, address(this));
        FHE.allowTransient(b, address(this));
        FHE.allowTransient(c, address(this));
        FHE.allowTransient(d, address(this));

        euint8[] memory terms = new euint8[](4);
        terms[0] = a;
        terms[1] = b;
        terms[2] = c;
        terms[3] = d;
        euint8 total = FHE.sum(terms);

        euint8 die = FHE.randEuint8(4);
        ebool hit = FHE.eq(a, die);
        euint8 mine = FHE.select(hit, total, b);

        id = roundCount++;
        Round storage r = _rounds[id];
        r.player = msg.sender;
        r.hit = hit;
        r.mine = mine;
        r.sealed_ = die;

        FHE.allowThis(hit);
        FHE.makePubliclyDecryptable(hit);
        FHE.allowThis(mine);
        FHE.allow(mine, msg.sender);
        FHE.allowThis(die);

        emit Played(id, msg.sender, allowedBefore);
    }

    /// @notice Anyone may settle a round by presenting the KMS public-decryption proof for its `hit` bit.
    /// @dev    The proof is bound to this round's unique handle and a round settles once: no replay.
    function settle(uint256 id, bool hitClear, bytes calldata decryptionProof) external {
        Round storage r = _rounds[id];
        if (r.player == address(0)) revert UnknownRound(id);
        if (r.settled) revert AlreadySettled(id);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(r.hit);
        FHE.checkSignatures(handles, abi.encode(hitClear), decryptionProof);

        r.settled = true;
        r.hitClear = hitClear;
        emit Settled(id, hitClear);
    }

    function getRound(
        uint256 id
    ) external view returns (address player, ebool hit, euint8 mine, euint8 sealed_, bool settled, bool hitClear) {
        Round storage r = _rounds[id];
        return (r.player, r.hit, r.mine, r.sealed_, r.settled, r.hitClear);
    }
}
