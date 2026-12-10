// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title MockCUSDT (TEST ONLY - never deployed outside tests)
/// @notice Hand-written stand-in for the confidential test stablecoin (ERC-7984, OpenZeppelin Confidential
///         Contracts 0.5.3) with the same transfer semantics, on the FHEVM mock network:
///         - the caller must be allowed on the amount handle (`ERC7984UnauthorizedUseOfEncryptedAmount`);
///         - `confidentialTransferFrom` needs the caller to be an operator of `from` (`ERC7984UnauthorizedSpender`);
///         - an insufficient balance does not revert: it moves zero (`transferred = select(ge, amount, 0)`); a
///           sender whose balance was never initialized moves zero too (`success = eq(amount, 0)`, as in OZ 0.5.3);
///         - new balances are allowed to the contract and their holder; `transferred` persistently to `from` and
///           `to`, transiently to the caller.
///         6 decimals. `mint` is open: tests only.
contract MockCUSDT is ZamaEthereumConfig {
    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators;

    event OperatorSet(address indexed holder, address indexed operator, uint48 until);
    event ConfidentialTransfer(address indexed from, address indexed to, euint64 indexed amount);

    error ERC7984UnauthorizedUseOfEncryptedAmount(euint64 amount, address user);
    error ERC7984UnauthorizedSpender(address holder, address spender);

    function decimals() external pure returns (uint8) {
        return 6;
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= _operators[holder][spender];
    }

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    /// @notice Test helper: credits `amount` (cleartext) to `to`.
    function mint(address to, uint64 amount) external {
        euint64 ptr = FHE.add(_balances[to], FHE.asEuint64(amount));
        FHE.allowThis(ptr);
        FHE.allow(ptr, to);
        _balances[to] = ptr;
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred) {
        if (!FHE.isAllowed(amount, msg.sender)) revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        transferred = _transfer(msg.sender, to, amount);
        FHE.allowTransient(transferred, msg.sender);
    }

    function confidentialTransferFrom(
        address from,
        address to,
        euint64 amount
    ) external virtual returns (euint64 transferred) {
        if (!FHE.isAllowed(amount, msg.sender)) revert ERC7984UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        if (!isOperator(from, msg.sender)) revert ERC7984UnauthorizedSpender(from, msg.sender);
        transferred = _transfer(from, to, amount);
        FHE.allowTransient(transferred, msg.sender);
    }

    function _transfer(address from, address to, euint64 amount) internal returns (euint64 transferred) {
        euint64 fromBalance = _balances[from];
        ebool success;
        euint64 newFrom;
        if (!FHE.isInitialized(fromBalance)) {
            // never-initialized balance (FHESafeMath.tryDecrease): only a zero amount "succeeds"
            success = FHE.eq(amount, 0);
            transferred = FHE.select(success, amount, FHE.asEuint64(0));
            newFrom = FHE.asEuint64(0);
        } else {
            success = FHE.ge(fromBalance, amount);
            transferred = FHE.select(success, amount, FHE.asEuint64(0));
            newFrom = FHE.sub(fromBalance, transferred);
        }
        FHE.allowThis(newFrom);
        FHE.allow(newFrom, from);
        _balances[from] = newFrom;
        euint64 newTo = FHE.add(_balances[to], transferred);
        FHE.allowThis(newTo);
        FHE.allow(newTo, to);
        _balances[to] = newTo;
        FHE.allowThis(transferred);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
        emit ConfidentialTransfer(from, to, transferred);
    }
}
