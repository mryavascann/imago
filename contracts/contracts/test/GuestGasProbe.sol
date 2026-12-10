// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { GuestGas } from "../guest/GuestGas.sol";

/// @title GuestGasProbe (TEST ONLY - never deployed outside tests)
/// @notice Reads GuestGas's views inside a transaction, where `block.basefee` is the block's real base fee (the
///         local node runs eth_call with a zero base fee).
contract GuestGasProbe {
    event Quote(uint256 amount, uint8 reason);
    event Can(bool ok, uint8 reason, uint256 amount);

    function probe(GuestGas g, address to) external {
        (uint256 amount, uint8 reason) = g.quote();
        emit Quote(amount, reason);
        (bool ok, uint8 r, uint256 a) = g.canDrip(to);
        emit Can(ok, r, a);
    }
}
