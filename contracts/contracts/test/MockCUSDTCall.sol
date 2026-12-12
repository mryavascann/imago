// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint64, externalEuint64 } from "@fhevm/solidity/lib/FHE.sol";
import { MockCUSDT } from "./MockCUSDT.sol";

interface IERC7984ReceiverMock {
    function onConfidentialTransferReceived(
        address operator,
        address from,
        euint64 amount,
        bytes calldata data
    ) external returns (ebool);
}

/// @title MockCUSDTCall (TEST ONLY - never deployed outside tests)
/// @notice MockCUSDT plus ERC-7984 transfer-and-call, ported line by line from the token the live season uses:
///         cUSDTMock 0x4E7B06D78965594eB5EF5414c357ca21E1554491 on Sepolia, implementation
///         0xae37b998d453e1fabe85dd46cf04295ca4a3af04 (Sourcify exact match), `contracts/token/ERC7984Upgradeable.sol`
///         (Zama's port of OpenZeppelin Confidential Contracts 0.5.3) and `ERC7984Utils.checkOnTransferReceived`
///         (OZ 0.5.2/0.5.3):
///         - `sent` = what really moved (zero when the balance is short or was never initialized);
///         - the receiver is called only if it has code, with (operator = msg.sender, from, sent, data); its answer
///           must be uninitialized or allowed to the receiver (`ERC7984UtilsUnauthorizedUseOfEncryptedAmount`); a
///           revert with no data becomes `ERC7984InvalidReceiver(to)`, any other revert is bubbled up;
///         - an EOA receiver counts as `true`; an uninitialized answer counts as `false` (FHE.select);
///         - `false`: the token moves `sent` back from the receiver (`refund`, again "up to" the receiver's balance);
///         - returns `sent - refund`, transiently allowed to the caller.
///         MockCUSDT's `_transfer` is the same arithmetic as the token's `_update` for two accounts (tryDecrease,
///         select, add; allowances to the contract, `from` and `to`).
contract MockCUSDTCall is MockCUSDT {
    error ERC7984InvalidReceiver(address receiver);
    error ERC7984UtilsUnauthorizedUseOfEncryptedAmount(ebool retval, address to);

    function confidentialTransferAndCall(
        address to,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof,
        bytes calldata data
    ) external returns (euint64 transferred) {
        transferred = _transferAndCall(msg.sender, to, FHE.fromExternal(encryptedAmount, inputProof), data);
        FHE.allowTransient(transferred, msg.sender);
    }

    function confidentialTransferAndCall(
        address to,
        euint64 amount,
        bytes calldata data
    ) external returns (euint64 transferred) {
        if (!FHE.isAllowed(amount, msg.sender)) revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        transferred = _transferAndCall(msg.sender, to, amount, data);
        FHE.allowTransient(transferred, msg.sender);
    }

    function confidentialTransferFromAndCall(
        address from,
        address to,
        euint64 amount,
        bytes calldata data
    ) external returns (euint64 transferred) {
        if (!FHE.isAllowed(amount, msg.sender)) revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        if (!isOperator(from, msg.sender)) revert ERC7984UnauthorizedSpender(from, msg.sender);
        transferred = _transferAndCall(from, to, amount, data);
        FHE.allowTransient(transferred, msg.sender);
    }

    function _transferAndCall(
        address from,
        address to,
        euint64 amount,
        bytes calldata data
    ) internal returns (euint64 transferred) {
        euint64 sent = _transfer(from, to, amount);
        ebool success = _checkOnTransferReceived(msg.sender, from, to, sent, data);
        euint64 refund = _transfer(to, from, FHE.select(success, FHE.asEuint64(0), sent));
        transferred = FHE.sub(sent, refund);
    }

    function _checkOnTransferReceived(
        address operator,
        address from,
        address to,
        euint64 amount,
        bytes calldata data
    ) internal returns (ebool) {
        if (to.code.length == 0) return FHE.asEbool(true);
        try IERC7984ReceiverMock(to).onConfidentialTransferReceived(operator, from, amount, data) returns (ebool retval) {
            if (FHE.isInitialized(retval) && !FHE.isAllowed(retval, to)) {
                revert ERC7984UtilsUnauthorizedUseOfEncryptedAmount(retval, to);
            }
            return retval;
        } catch (bytes memory reason) {
            if (reason.length == 0) revert ERC7984InvalidReceiver(to);
            assembly ("memory-safe") {
                revert(add(32, reason), mload(reason))
            }
        }
    }
}
