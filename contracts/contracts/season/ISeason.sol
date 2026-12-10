// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { euint64 } from "@fhevm/solidity/lib/FHE.sol";

/// @title IImagoGameReader
/// @notice The part of the deployed ImagoGame that the season contracts read. Same ABI as ImagoGame: the enums and
///         `CreatureView` copy the game's layout field by field (see contracts/ImagoGame.sol and GameTypes.sol).
interface IImagoGameReader {
    enum Status {
        None,
        Active,
        Retired
    }

    enum EndReason {
        None,
        Finished,
        Fled,
        Timeout,
        SeedDone,
        Popped,
        WithPlayer
    }

    enum EvoClass {
        None,
        Radiant,
        Plain,
        Scarred
    }

    struct CreatureView {
        address owner;
        uint8 mode;
        Status status;
        EndReason endReason;
        bool seed;
        uint8 battlesPlayed;
        uint8 wins;
        uint8 hearts;
        uint16 defenses;
        uint32 opponent;
        uint8 arena;
        bool inPool;
        uint8 evolvedAt;
        EvoClass evoClass;
        uint8 guessElement;
        uint8 guessAffinity;
        uint8 element;
        uint8 form;
        int16 cardX2;
        int16 scoreX2;
        uint32 lastBattle;
        bool lastBattleSettled;
        uint32 setupBattle;
        uint64 lastActive;
        bool popped;
        uint32[6] battles;
        uint32[3] candidates;
        uint8 seedKind;
        uint32 reservedFor;
    }

    /// @notice Creature ids owned by `wallet`, in hatch order (append-only, seeds included).
    function creaturesOf(address wallet) external view returns (uint32[] memory);

    function getCreature(uint256 id) external view returns (CreatureView memory);
}

/// @title IConfidentialToken
/// @notice The part of an ERC-7984 confidential token (OpenZeppelin Confidential Contracts 0.5.x) the season
///         contracts use. A transfer with an insufficient balance does not revert: it moves zero, and the returned
///         handle says what really moved.
interface IConfidentialToken {
    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred);

    function confidentialTransferFrom(
        address from,
        address to,
        euint64 amount
    ) external returns (euint64 transferred);

    function isOperator(address holder, address spender) external view returns (bool);

    function confidentialBalanceOf(address account) external view returns (euint64);
}
