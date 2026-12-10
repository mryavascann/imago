// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { MockCUSDT } from "./MockCUSDT.sol";

interface ISeasonVaultProbe {
    function currentSeason() external view returns (bool open, uint256 season, uint64 start, uint64 end);
}

/// @title ProbeCUSDT (TEST ONLY - never deployed outside tests)
/// @notice MockCUSDT that, inside `confidentialTransferFrom` (a call back into the token from the vault), records
///         the vault's view of the payer's ticket: checks-effects-interactions means the ticket is already written.
contract ProbeCUSDT is MockCUSDT {
    uint8 public seenState;
    uint32 public seenOrder;
    uint32 public seenStartIndex;

    function confidentialTransferFrom(
        address from,
        address to,
        euint64 amount
    ) external override returns (euint64 transferred) {
        (, uint256 season, , ) = ISeasonVaultProbe(msg.sender).currentSeason();
        // a ticket struct with an ebool at the end: decode only the three leading words
        (bool ok, bytes memory data) = msg.sender.staticcall(
            abi.encodeWithSignature("ticketOf(uint256,address)", season, from)
        );
        if (ok && data.length >= 96) (seenState, seenOrder, seenStartIndex) = abi.decode(data, (uint8, uint32, uint32));
        if (!FHE.isAllowed(amount, msg.sender)) revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        if (!isOperator(from, msg.sender)) revert ERC7984UnauthorizedSpender(from, msg.sender);
        transferred = _transfer(from, to, amount);
        FHE.allowTransient(transferred, msg.sender);
    }
}
