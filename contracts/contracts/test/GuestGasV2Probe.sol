// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { GuestGasV2 } from "../guest/GuestGasV2.sol";

/// @title GuestGasV2Probe (TEST ONLY - never deployed outside tests)
/// @notice Reads GuestGasV2's views inside a transaction, where `block.basefee` is the block's real base fee (the
///         local node runs eth_call with a zero base fee).
contract GuestGasV2Probe {
    event Quote(uint256 amount, uint8 reason);
    event Can(bool ok, uint8 reason, uint256 send);

    function probe(GuestGasV2 g, address to) external {
        (uint256 amount, uint8 reason) = g.quote();
        emit Quote(amount, reason);
        (bool ok, uint8 r, uint256 s) = g.canDrip(to);
        emit Can(ok, r, s);
    }
}
