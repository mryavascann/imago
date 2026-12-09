// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, euint8, externalEuint8 } from "@fhevm/solidity/lib/FHE.sol";
import { ImagoGame } from "../ImagoGame.sol";
import { BattleLib } from "../BattleLib.sol";

/// @title ImagoGameTestable (TEST ONLY - never deployed outside tests)
/// @notice ImagoGame with chosen randomness: the next hatch takes a queued nature and the next battle takes queued
///         dice, both given as encrypted inputs. Everything else is the production code path.
contract ImagoGameTestable is ImagoGame {
    euint8 private _qElement;
    euint8 private _qAffinity;
    bool private _natureQueued;
    euint8[11] private _qDice;
    bool private _diceQueued;

    function queueNature(externalEuint8 element, externalEuint8 affinity, bytes calldata proof) external {
        _qElement = FHE.fromExternal(element, proof);
        _qAffinity = FHE.fromExternal(affinity, proof);
        FHE.allowThis(_qElement);
        FHE.allowThis(_qAffinity);
        _natureQueued = true;
    }

    /// @param dice hit x6 (challenger r1, defender r1, ...), crit x3, coin x2 (challenger, defender).
    function queueDice(externalEuint8[11] calldata dice, bytes calldata proof) external {
        for (uint256 i = 0; i < 11; i++) {
            _qDice[i] = FHE.fromExternal(dice[i], proof);
            FHE.allowThis(_qDice[i]);
        }
        _diceQueued = true;
    }

    function _drawNature() internal override returns (euint8 element, euint8 affinity) {
        if (!_natureQueued) return super._drawNature();
        _natureQueued = false;
        return (_qElement, _qAffinity);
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
