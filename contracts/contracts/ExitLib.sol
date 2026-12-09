// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8 } from "@fhevm/solidity/lib/FHE.sol";
import {
    K,
    Status,
    EndReason,
    Creature,
    Battle,
    GameStorage,
    GameBase,
    IImagoGameEvents as E
} from "./GameTypes.sol";

/// @title ExitLib
/// @notice End of a career and everything public that follows: retirement with reveal, the first game's rivals
///         retiring with their player (and the dice of those battles), dice reveal, popping an invalid seed, and
///         the chain-only publication of revealed cleartexts (KMS proof checked on-chain, values emitted as events).
/// @dev    Linked library: public functions run by DELEGATECALL in ImagoGame's context (storage, ACL, events).
library ExitLib {
    // ------------------------------------------------------------------------------------------------------
    // Retirement
    // ------------------------------------------------------------------------------------------------------

    /// @notice Retires `id` with `reason` (called by CareerLib: 6th battle settled, fled, seed done).
    function retire(GameStorage storage s, uint256 id, EndReason reason) public {
        _retire(s, id, s.creatures[id], reason);
    }

    /// @notice `ImagoGame.retire`: career over (6th battle settled, or fled), or the owner inactive for
    ///         INACTIVITY_TIMEOUT (anyone may call it). Seeds are excluded (they retire by defences or with their
    ///         first-game player).
    function retireIdle(GameStorage storage s, uint256 id) public {
        Creature storage c = GameBase.creature(s, id);
        if (c.status != Status.Active || c.seed) revert E.NotRetirable(id);
        if (GameBase.careerOver(s, c)) {
            _retire(s, id, c, GameBase.fled(c) ? EndReason.Fled : EndReason.Finished);
        } else if (block.timestamp >= uint256(c.lastActive) + K.INACTIVITY_TIMEOUT) {
            _retire(s, id, c, EndReason.Timeout);
        } else {
            revert E.NotRetirable(id);
        }
    }

    /// @dev Leaves the pool; nature and every setup/focus of this creature become publicly decryptable. A first-game
    ///      creature takes its reserved rivals with it (see `_releaseRivals`).
    function _retire(GameStorage storage s, uint256 id, Creature storage c, EndReason reason) private {
        uint32 next = c.opponent;
        c.status = Status.Retired;
        c.endReason = reason;
        c.opponent = 0;
        c.backup1 = 0;
        c.backup2 = 0;
        if (c.pool != 0) GameBase.poolRemove(s, id, c);
        FHE.makePubliclyDecryptable(c.nature.element);
        FHE.makePubliclyDecryptable(c.nature.affinity);
        if (c.seed) {
            for (uint256 i = 0; i < 5; i++) FHE.makePubliclyDecryptable(c.seedSetup[i]);
        } else {
            for (uint256 k = 0; k < c.battlesPlayed; k++) {
                Battle storage b = s.battles[c.battles[k]];
                for (uint256 i = 0; i < 5; i++) FHE.makePubliclyDecryptable(b.setup[i]);
            }
        }
        emit E.Retired(id, reason, GameBase.scoreX2(c));
        if (!c.seed && c.mode == K.MODE_FIRST_GAME) _releaseRivals(s, id, c, next);
    }

    /// @dev First game over (finished, fled, popped or timed out): its rivals were reserved for it alone, so they
    ///      retire now (nature and setup public) and the dice of every battle against them open (both sides are
    ///      retired at this point). Rivals: the two tutorial seeds (ids id+1, id+2, minted with the creature), the
    ///      stock seeds it fought, and a stock seed it had reserved but not fought yet.
    function _releaseRivals(GameStorage storage s, uint256 id, Creature storage c, uint32 next) private {
        _release(s, id, id + 1);
        _release(s, id, id + 2);
        for (uint256 k = 0; k < c.battlesPlayed; k++) {
            uint256 bid = c.battles[k];
            Battle storage b = s.battles[bid];
            if (s.creatures[b.defender].reservedFor == id) {
                _release(s, id, b.defender);
                if (!b.diceRevealed) _revealDice(b, bid);
            }
        }
        if (next != 0) _release(s, id, next);
    }

    function _release(GameStorage storage s, uint256 player, uint256 rid) private {
        Creature storage r = s.creatures[rid];
        if (r.reservedFor == player && r.status == Status.Active) _retire(s, rid, r, EndReason.WithPlayer);
    }

    // ------------------------------------------------------------------------------------------------------
    // Dice and popping
    // ------------------------------------------------------------------------------------------------------

    /// @notice Makes a battle's dice publicly decryptable once both creatures of the battle are retired.
    function revealDice(GameStorage storage s, uint256 bid) public {
        Battle storage b = GameBase.battle(s, bid);
        if (b.diceRevealed) revert E.DiceAlreadyRevealed(bid);
        if (s.creatures[b.challenger].status != Status.Retired || s.creatures[b.defender].status != Status.Retired) {
            revert E.NotBothRetired(bid);
        }
        _revealDice(b, bid);
    }

    function _revealDice(Battle storage b, uint256 bid) private {
        b.diceRevealed = true;
        for (uint256 i = 0; i < 11; i++) FHE.makePubliclyDecryptable(b.dice[i]);
        emit E.DiceRevealed(bid);
    }

    /// @notice Pops a seed whose sealed setup is invalid, with the KMS proof of its public validity bit
    ///         (`[record.valid]`). Anyone may call it. A valid seed cannot be popped. A first-game rival cannot be
    ///         popped while it is reserved and active (popping retires and reveals it; it is revealed with its
    ///         player instead); after that, popping only sets the flag.
    function popSeed(GameStorage storage s, uint256 id, bytes calldata cleartexts, bytes calldata proof) public {
        Creature storage c = GameBase.creature(s, id);
        if (!c.seed) revert E.NotASeed(id);
        if (c.popped) revert E.AlreadyPopped(id);
        if (c.reservedFor != 0 && c.status == Status.Active) revert E.SeedReserved(id);
        bytes32[] memory h = new bytes32[](1);
        h[0] = ebool.unwrap(c.record.valid);
        FHE.checkSignatures(h, cleartexts, proof);
        if (abi.decode(cleartexts, (bool))) revert E.SetupValid(id);
        _pop(s, id, c, 0);
    }

    /// @notice Disqualification (called by CareerLib when a settlement proves an invalid challenger setup).
    function pop(GameStorage storage s, uint256 id, uint256 bid) public {
        _pop(s, id, s.creatures[id], bid);
    }

    /// @dev Flag, card and score 0, out of the pool, career over (retired with reveal).
    function _pop(GameStorage storage s, uint256 id, Creature storage c, uint256 bid) private {
        c.popped = true;
        c.cardX2 = 0;
        emit E.Popped(id, bid);
        if (c.status == Status.Active) _retire(s, id, c, EndReason.Popped);
    }

    // ------------------------------------------------------------------------------------------------------
    // Chain-only publication of revealed values
    // ------------------------------------------------------------------------------------------------------

    /// @notice Handles whose public decryption (in this order) `publish` checks: for each creature (retired)
    ///         [element, affinity] and, for a seed, its seed setup [P, A, S, V, focus]; then for each battle
    ///         (challenger retired) the challenger's setup [P, A, S, V, focus] and, if the dice are revealed, the
    ///         11 dice [hit x6, crit x3, coin x2]. Callers split a career into several calls as needed (the KMS
    ///         decrypts at most 2,048 bits per request: 256 euint8 values).
    function publishHandles(
        GameStorage storage s,
        uint256[] calldata creatureIds,
        uint256[] calldata battleIds
    ) public view returns (bytes32[] memory h) {
        uint256 n;
        for (uint256 i = 0; i < creatureIds.length; i++) {
            Creature storage c = GameBase.creature(s, creatureIds[i]);
            if (c.status != Status.Retired) revert E.NotRetired(creatureIds[i]);
            n += c.seed ? 7 : 2;
        }
        for (uint256 i = 0; i < battleIds.length; i++) {
            Battle storage b = GameBase.battle(s, battleIds[i]);
            if (s.creatures[b.challenger].status != Status.Retired) revert E.NotRetired(b.challenger);
            n += b.diceRevealed ? 16 : 5;
        }
        h = new bytes32[](n);
        uint256 w;
        for (uint256 i = 0; i < creatureIds.length; i++) {
            Creature storage c = s.creatures[creatureIds[i]];
            h[w++] = euint8.unwrap(c.nature.element);
            h[w++] = euint8.unwrap(c.nature.affinity);
            if (c.seed) for (uint256 j = 0; j < 5; j++) h[w++] = euint8.unwrap(c.seedSetup[j]);
        }
        for (uint256 i = 0; i < battleIds.length; i++) {
            Battle storage b = s.battles[battleIds[i]];
            for (uint256 j = 0; j < 5; j++) h[w++] = euint8.unwrap(b.setup[j]);
            if (b.diceRevealed) for (uint256 j = 0; j < 11; j++) h[w++] = euint8.unwrap(b.dice[j]);
        }
    }

    /// @notice Checks the KMS public-decryption proof of `publishHandles(creatureIds, battleIds)` and emits the
    ///         cleartexts as `CreaturePublished` / `BattlePublished` events (no storage). Anyone may call it;
    ///         publishing the same values again only re-emits the same (proven) events.
    function publish(
        GameStorage storage s,
        uint256[] calldata creatureIds,
        uint256[] calldata battleIds,
        bytes calldata cleartexts,
        bytes calldata proof
    ) public {
        FHE.checkSignatures(publishHandles(s, creatureIds, battleIds), cleartexts, proof);
        uint256 w;
        for (uint256 i = 0; i < creatureIds.length; i++) {
            Creature storage c = s.creatures[creatureIds[i]];
            uint8 element = GameBase.word8(cleartexts, w++);
            uint8 affinity = GameBase.word8(cleartexts, w++);
            uint8[5] memory setup;
            if (c.seed) for (uint256 j = 0; j < 5; j++) setup[j] = GameBase.word8(cleartexts, w++);
            emit E.CreaturePublished(creatureIds[i], element, affinity, setup);
        }
        for (uint256 i = 0; i < battleIds.length; i++) {
            Battle storage b = s.battles[battleIds[i]];
            uint8[5] memory setup;
            uint8[11] memory dice;
            for (uint256 j = 0; j < 5; j++) setup[j] = GameBase.word8(cleartexts, w++);
            if (b.diceRevealed) for (uint256 j = 0; j < 11; j++) dice[j] = GameBase.word8(cleartexts, w++);
            emit E.BattlePublished(battleIds[i], setup, b.diceRevealed, dice);
        }
    }
}
