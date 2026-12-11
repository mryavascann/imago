// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { IImagoGameReader } from "../season/ISeason.sol";

/// @title MockGame (TEST ONLY - never deployed outside tests)
/// @notice Settable stand-in for the read side of ImagoGame: `creaturesOf` and `getCreature` with the game's ABI.
///         Creatures get ids 1, 2, ... in creation order and are appended to their owner's list. The full view is
///         stored, so a read costs about what a real `getCreature` costs in storage reads.
contract MockGame is IImagoGameReader {
    mapping(uint256 => CreatureView) private _creatures;
    mapping(address => uint32[]) private _owned;
    uint32 public creatureCount;

    error UnknownCreature(uint256 id);

    function add(address owner, uint8 mode, bool seed, EvoClass evoClass, int16 scoreX2) public returns (uint32 id) {
        id = ++creatureCount;
        CreatureView storage c = _creatures[id];
        c.owner = owner;
        c.mode = mode;
        c.status = Status.Active;
        c.seed = seed;
        c.evoClass = evoClass;
        c.scoreX2 = scoreX2;
        c.battles = [id, id, id, id, id, id]; // non-zero filler: realistic read cost
        c.candidates = [id, id, id];
        _owned[owner].push(id);
    }

    /// @notice `n` identical creatures for `owner`.
    function addMany(address owner, uint8 mode, bool seed, EvoClass evoClass, int16 scoreX2, uint256 n) external {
        for (uint256 i = 0; i < n; i++) add(owner, mode, seed, evoClass, scoreX2);
    }

    /// @notice Sets how many battles a creature fought and whether its last battle is settled (the real game
    ///         reports `lastBattleSettled == true` for a creature that has not fought yet).
    function setPlay(uint256 id, uint8 battlesPlayed, bool lastBattleSettled) public {
        if (id == 0 || id > creatureCount) revert UnknownCreature(id);
        _creatures[id].battlesPlayed = battlesPlayed;
        _creatures[id].lastBattleSettled = lastBattleSettled;
    }

    /// @notice Sets a creature's `lastActive` (hatch time or its last own battle in the real game).
    function setLastActive(uint256 id, uint64 t) external {
        if (id == 0 || id > creatureCount) revert UnknownCreature(id);
        _creatures[id].lastActive = t;
    }

    /// @notice `add` plus `setPlay`: a creature with a known number of battles (all settled).
    function addPlayed(
        address owner,
        uint8 mode,
        bool seed,
        EvoClass evoClass,
        int16 scoreX2,
        uint8 battlesPlayed
    ) external returns (uint32 id) {
        id = add(owner, mode, seed, evoClass, scoreX2);
        setPlay(id, battlesPlayed, true);
    }

    /// @notice `n` identical creatures that fought `battlesPlayed` battles (all settled).
    function addManyPlayed(address owner, uint8 mode, bool seed, EvoClass evoClass, int16 scoreX2, uint8 battlesPlayed, uint256 n) external {
        for (uint256 i = 0; i < n; i++) setPlay(add(owner, mode, seed, evoClass, scoreX2), battlesPlayed, true);
    }

    /// @notice Lengthens `owner`'s list by `n` entries (the last creature's id, repeated) without creating
    ///         creatures: a cheap long list for cost and gas-cap tests.
    function pad(address owner, uint256 n) external {
        uint32 id = creatureCount;
        for (uint256 i = 0; i < n; i++) _owned[owner].push(id);
    }

    function setScore(uint256 id, EvoClass evoClass, int16 scoreX2) external {
        if (id == 0 || id > creatureCount) revert UnknownCreature(id);
        _creatures[id].evoClass = evoClass;
        _creatures[id].scoreX2 = scoreX2;
    }

    function creaturesOf(address wallet) external view returns (uint32[] memory) {
        return _owned[wallet];
    }

    function getCreature(uint256 id) external view returns (CreatureView memory) {
        if (id == 0 || id > creatureCount) revert UnknownCreature(id);
        return _creatures[id];
    }
}
