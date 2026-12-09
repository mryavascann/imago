// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8, externalEuint8 } from "@fhevm/solidity/lib/FHE.sol";
import { ImagoGame } from "../ImagoGame.sol";
import { BattleLib } from "../BattleLib.sol";

/// @title ImagoGameTestable (TEST ONLY - never deployed outside tests)
/// @notice ImagoGame with chosen randomness: natures, tutorial-seed / minted-rival focuses, the minted rival's
///         setup table index and battle dice are taken from queues (first in, first out) of encrypted inputs; an
///         empty queue falls back to the on-chain draw. Everything else is the production code path. A first-game
///         hatch draws three natures (creature, tutorial seed 1, tutorial seed 2) and two focuses; a battle that
///         fights a minted rival draws its nature, its focus and its setup index first.
contract ImagoGameTestable is ImagoGame {
    euint8[] private _qNature; // element, affinity pairs
    uint256 private _qNatureHead;
    euint8[] private _qFocus;
    uint256 private _qFocusHead;
    euint8[11] private _qDice;
    bool private _diceQueued;
    ebool[3] private _qBits;
    bool private _bitsQueued;

    function queueNature(externalEuint8 element, externalEuint8 affinity, bytes calldata proof) external {
        euint8 e = FHE.fromExternal(element, proof);
        euint8 a = FHE.fromExternal(affinity, proof);
        FHE.allowThis(e);
        FHE.allowThis(a);
        _qNature.push(e);
        _qNature.push(a);
    }

    function queueFocus(externalEuint8 focus, bytes calldata proof) external {
        euint8 f = FHE.fromExternal(focus, proof);
        FHE.allowThis(f);
        _qFocus.push(f);
    }

    /// @param dice hit x6 (challenger r1, defender r1, ...), crit x3, coin x2 (challenger, defender).
    function queueDice(externalEuint8[11] calldata dice, bytes calldata proof) external {
        for (uint256 i = 0; i < 11; i++) {
            _qDice[i] = FHE.fromExternal(dice[i], proof);
            FHE.allowThis(_qDice[i]);
        }
        _diceQueued = true;
    }

    /// @param index setup table index 0..7 of the next minted rival (test only: converted to the three bits here).
    function queueSetupIndex(externalEuint8 index, bytes calldata proof) external {
        euint8 i = FHE.fromExternal(index, proof);
        for (uint8 k = 0; k < 3; k++) {
            _qBits[k] = FHE.ne(FHE.and(i, uint8(1) << k), 0);
            FHE.allowThis(_qBits[k]);
        }
        _bitsQueued = true;
    }

    function _drawSetupBits() internal override returns (ebool[3] memory bits) {
        if (!_bitsQueued) return super._drawSetupBits();
        _bitsQueued = false;
        bits = _qBits;
    }

    function _drawNature() internal override returns (euint8 element, euint8 affinity) {
        if (_qNatureHead >= _qNature.length) return super._drawNature();
        element = _qNature[_qNatureHead];
        affinity = _qNature[_qNatureHead + 1];
        _qNatureHead += 2;
    }

    function _drawFocus() internal override returns (euint8 f) {
        if (_qFocusHead >= _qFocus.length) return super._drawFocus();
        f = _qFocus[_qFocusHead++];
    }

    function _drawDice() internal override returns (BattleLib.Dice memory d) {
        if (!_diceQueued) return super._drawDice();
        _diceQueued = false;
        for (uint256 i = 0; i < 6; i++) d.hit[i] = _qDice[i];
        for (uint256 i = 0; i < 3; i++) d.crit[i] = _qDice[6 + i];
        d.coin[0] = _qDice[9];
        d.coin[1] = _qDice[10];
    }
}
