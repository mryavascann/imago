// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { IConfidentialToken } from "./ISeason.sol";

/// @title Faucet
/// @notice Gives every wallet one drip of DRIP test tokens from its own confidential balance (it is filled by
///         wrapping tokens to its address). No owner. With an empty faucet the token moves zero (ERC-7984 does not
///         revert on an insufficient balance) and the wallet's drip is still used.
contract Faucet is ZamaEthereumConfig {
    /// @notice 50 tokens (6 decimals).
    uint64 public constant DRIP = 50_000_000;

    IConfidentialToken public immutable token;
    mapping(address => bool) public claimed;

    event Dripped(address indexed wallet, uint64 amount);

    error AlreadyClaimed(address wallet);

    constructor(IConfidentialToken token_) {
        token = token_;
    }

    function drip() external {
        if (claimed[msg.sender]) revert AlreadyClaimed(msg.sender);
        claimed[msg.sender] = true;
        emit Dripped(msg.sender, DRIP);
        euint64 amount = FHE.asEuint64(DRIP);
        FHE.allowTransient(amount, address(token));
        token.confidentialTransfer(msg.sender, amount);
    }
}
