// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { ebool, euint8, euint32, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { BattleLib } from "./BattleLib.sol";

// Shared by ImagoGame and its linked libraries (CareerLib, ExitLib): game storage, rule constants, events, errors
// and small internal helpers. Every library function runs by DELEGATECALL in ImagoGame's context, on ImagoGame's
// storage (`GameStorage`), ACL and coprocessor configuration.

/// @notice Rule constants (rule sections 5, 6, 11, 12; numbers that are not part of the frozen rule: "default").
library K {
    uint8 internal constant MODE_FIRST_GAME = 0;
    uint8 internal constant MODE_FREE = 1;
    uint8 internal constant MODE_RANKED = 2;
    /// Own battles in a life (defences do not count).
    uint8 internal constant LIFESPAN = 6;
    /// `evolvedAt` of the automatic end-of-life evolution of a first game: "remaining battles" = 0.
    uint8 internal constant AUTO_EVOLVED_AT = 7;
    /// A pool seed retires after this many defences (default).
    uint16 internal constant SEED_DEFENSES = 4;
    /// A creature whose owner did not act for this long can be retired by anyone (default).
    uint64 internal constant INACTIVITY_TIMEOUT = 7 days;
    /// Minimum eligible candidates in the same evolution state; below this the other state is used.
    uint256 internal constant MATCH_MIN_SAME_STATE = 5;
    /// Opponent candidates kept at selection: one primary and two backups.
    uint256 internal constant CANDIDATES = 3;
    // Seed kinds
    uint8 internal constant SEED_POOL = 0; // regular pool seed: retires after SEED_DEFENSES defences
    uint8 internal constant SEED_STOCK = 1; // first-game stock: single use, reserved by one first game
    uint8 internal constant SEED_TUTORIAL_1 = 2; // minted by the contract for first-game battle 1
    uint8 internal constant SEED_TUTORIAL_2 = 3; // minted by the contract for first-game battle 2
    uint8 internal constant SEED_MINTED = 4; // minted by the contract for a first-game battle 3-6 (stock empty)
    // Tutorial weakenings (rule section 11, decision in section 9): every hit -7 / HP -26; every hit -5 / HP -18
    uint8 internal constant WEAK_HIT_1 = 7;
    uint8 internal constant WEAK_HP_1 = 26;
    uint8 internal constant WEAK_HIT_2 = 5;
    uint8 internal constant WEAK_HP_2 = 18;
    // Pool indexes (Creature.pool = index + 1)
    uint256 internal constant POOL_UNEVOLVED = 0;
    uint256 internal constant POOL_EVOLVED = 1;
    uint256 internal constant POOL_STOCK = 2;
}

enum Status {
    None,
    Active,
    Retired
}

enum EndReason {
    None,
    Finished, // 6th battle settled
    Fled, // unevolved and out of hearts
    Timeout, // retired by anyone after INACTIVITY_TIMEOUT
    SeedDone, // pool seed after SEED_DEFENSES defences
    Popped, // sealed an invalid setup (publicly proven): disqualified
    WithPlayer // first-game rival (tutorial, stock or minted seed): retired when its first-game player's career ended
}

enum EvoClass {
    None, // not evolved, or evolved and not settled yet (see evolvedAt)
    Radiant,
    Plain,
    Scarred
}

/// @notice Public evolution request attached to a battle: two public guesses (0..3 each).
///         First game, battle 6, `evolve == false` and not evolved yet: the two guesses are the player's guesses
///         for the automatic end-of-life evolution (applied when battle 6 settles, unless the creature fled).
struct EvolveRequest {
    bool evolve;
    uint8 guessElement;
    uint8 guessAffinity;
}

struct Creature {
    // slot 0
    address owner;
    uint8 mode;
    Status status;
    EndReason endReason;
    bool seed;
    uint8 battlesPlayed;
    uint8 wins;
    uint8 hearts;
    uint8 arena; // arena of the pre-selected next battle
    uint8 pool; // 0 none, 1 unevolved pool, 2 evolved pool, 3 first-game stock
    uint8 evolvedAt; // battle number the evolution was attached to; 7 = automatic end-of-life; 0 = not evolved
    EvoClass evoClass; // settled class
    uint8 guessElement;
    // slot 1
    uint8 guessAffinity;
    uint8 element; // true element; public (and set) once the evolution is settled
    uint8 form; // element * 2 + path group of the guessed affinity (0 attack, 1 endurance)
    int16 cardX2;
    uint16 defenses;
    uint32 opponent; // pre-selected primary opponent; 0 = none (waiting for rivals, or career over)
    uint32 lastBattle;
    uint32 setupBattle; // battle whose setup this creature defends with; 0 = its seed setup
    uint64 lastActive;
    bool popped; // disqualified: an invalid sealed setup was publicly proven
    uint8 seedKind; // seeds only: K.SEED_* (contract-minted rivals: tutorial 2/3, minted 4)
    // slot 2
    uint32 backup1; // pre-selected backup opponents (0 = none)
    uint32 backup2;
    uint32 reservedFor; // first-game rivals: the first-game creature they are reserved for
    // slot 3
    uint32[6] battles; // own battles in order
    // encrypted state
    BattleLib.Nature nature; // contract-minted stock-empty rival: drawn at the start of the battle that fights it
    BattleLib.Evolution evo;
    BattleLib.Sealed record; // what this creature defends with (contract-minted rivals: none, prepared in the fight)
    euint64 seedSetup; // seeds only: packed Power, Armor, Speed, Vitality, focus (BattleLib.packSetup layout)
}

struct Battle {
    // slot 0
    uint32 challenger;
    uint32 defender;
    uint32 defenderSetup; // battle whose setup the defender used; 0 = the defender's seed setup
    uint8 arena;
    uint8 battleNo; // challenger's battle number (1..6)
    bool evolved; // the challenger evolved in this battle
    bool defenderEvolved;
    bool settled;
    bool challengerWins; // valid once settled
    bool diceRevealed;
    bool autoEvolve; // first game, battle 6: carries the end-of-life evolution guesses
    uint8 weakHit; // defender is a tutorial seed: public weakening of every hit (7 or 5); 0 otherwise
    // handles kept for settlement and the reveal (the view handles are only emitted: `BattleHandles`)
    ebool winner; // publicly decryptable
    euint64 setup; // challenger's packed setup (BattleLib.packSetup layout)
    euint32 dice; // packed dice (BattleLib.packDice layout)
}

/// @notice Encrypted draws of a contract-minted first-game rival, made by the game at the start of the battle
///         that fights it (`ImagoGame._drawMinted`); empty (uninitialized) when the battle needs none.
struct MintDraw {
    euint8 element;
    euint8 affinity;
    euint8 focus;
    ebool[3] bits; // setup table index b0 + 2 b1 + 4 b2
}

/// @notice Encrypted draws of one battle transaction: the dice, and a minted rival's draws when needed.
struct Draws {
    BattleLib.Dice dice;
    MintDraw mint;
}

struct GameStorage {
    uint256 creatureCount; // ids 1..creatureCount (seeds included)
    uint256 battleCount; // ids 1..battleCount
    uint256 seedCount;
    uint256 radiantCount; // settled Radiant evolutions (seeds never evolve)
    mapping(uint256 => Creature) creatures;
    mapping(uint256 => Battle) battles;
    uint32[][3] pools; // [0] unevolved, [1] evolved, [2] first-game stock; storage order = matchmaking order
    mapping(uint256 => uint256) poolPos; // index + 1
    mapping(address => uint256[3]) ownedInPool;
    uint256 seedsInPool; // seeds in pools 0 and 1
    mapping(address => uint32[]) owned; // creature ids by owner (tutorial seeds: the game contract)
    mapping(address => bool) hatched; // the wallet hatched a (non-seed) creature: its first game is no longer open
}

/// @notice Events and errors of ImagoGame (emitted / raised by the game and its linked libraries).
interface IImagoGameEvents {
    event Hatched(uint256 indexed id, address indexed owner, uint8 mode, bool seed);
    /// @notice Packed setup handle of a seed (BattleLib.packSetup layout): pool and stock seeds at hatch, tutorial
    ///         seeds at the first-game hatch, a minted rival when it is drawn (start of the battle that fights it).
    event SeedSealed(uint256 indexed id, bytes32 setup);
    /// @notice A seed of a non-pool kind: first-game stock (kind 1), a tutorial seed minted for `player`
    ///         (kinds 2, 3) or a rival minted for `player` when the stock was empty (kind 4). `player` is 0 for
    ///         stock seeds.
    event SeedKind(uint256 indexed id, uint8 kind, uint256 indexed player);
    /// @notice Next opponent and arena; opponent 0 = no eligible rival right now (waiting for rivals).
    ///         The two backups (if any) are in `getCreature(id).backups`.
    event OpponentSelected(uint256 indexed id, uint256 indexed opponent, uint8 arena, uint256 random);
    event Evolved(
        uint256 indexed id,
        uint256 indexed battleId,
        uint8 guessElement,
        uint8 guessAffinity,
        bytes32 evolution
    );
    /// @notice First game, battle 6 fought unevolved: the guesses of the automatic end-of-life evolution.
    event EndOfLifeGuesses(
        uint256 indexed id,
        uint256 indexed battleId,
        uint8 guessElement,
        uint8 guessAffinity,
        bytes32 evolution
    );
    event BattleFought(
        uint256 indexed battleId,
        uint256 indexed challenger,
        uint256 indexed defender,
        uint8 battleNo,
        uint8 arena,
        uint32 defenderSetup,
        bool evolved,
        bool defenderEvolved
    );
    /// @notice Handles of a battle. `shared` (euint64, both owners), `ownChallenger` (euint16, challenger's owner),
    ///         `ownDefender` (euint8, defender's owner; contract-owned defenders: nobody) are only emitted here.
    ///         `defenderValid`: public validity bit of the defender's sealed record used here (0 for a
    ///         contract-minted rival: valid by construction).
    event BattleHandles(
        uint256 indexed battleId,
        bytes32 winner,
        bytes32 shared,
        bytes32 ownChallenger,
        bytes32 ownDefender,
        bytes32 setup,
        bytes32 dice,
        bytes32 defenderValid
    );
    event BattleSettled(
        uint256 indexed battleId,
        uint256 indexed challenger,
        bool challengerWins,
        uint8 wins,
        uint8 hearts
    );
    event EvolutionSettled(uint256 indexed id, EvoClass evoClass, uint8 element, uint8 form, int16 cardX2);
    event Retired(uint256 indexed id, EndReason reason, int16 scoreX2);
    event DiceRevealed(uint256 indexed battleId);
    /// @notice The creature sealed an invalid setup (proven by the KMS proof of its public validity bit).
    ///         battleId 0: a seed popped through `popSeed`.
    event Popped(uint256 indexed id, uint256 indexed battleId);
    /// @notice Cleartext of a retired creature's revealed values, checked against the KMS proof.
    ///         seedSetup: Power, Armor, Speed, Vitality, focus (seeds only; zeros for players).
    event CreaturePublished(uint256 indexed id, uint8 element, uint8 affinity, uint8[5] seedSetup);
    /// @notice Cleartext of a battle's challenger setup (challenger retired) and, if `withDice`, of its dice
    ///         (both sides retired, dice revealed), checked against the KMS proof.
    event BattlePublished(uint256 indexed battleId, uint8[5] setup, bool withDice, uint8[11] dice);
    /// @notice Emitted by FHE.checkSignatures (inside the libraries) on every proof check; declared here so the game
    ///         ABI keeps it (same signature as in FHE.sol).
    event PublicDecryptionVerified(bytes32[] handlesList, bytes abiEncodedCleartexts);
    /// @notice Raised by FHE.checkSignatures on a bad KMS proof (same signature as in FHE.sol).
    error InvalidKMSSignatures();

    error ModeNotOpen(uint8 mode);
    error NoRivals();
    error UnknownCreature(uint256 id);
    error UnknownBattle(uint256 battleId);
    error NotOwner(uint256 id);
    error SeedsDoNotChallenge(uint256 id);
    error CareerOver(uint256 id);
    error NoOpponent(uint256 id);
    error OpponentStillAvailable(uint256 id);
    error GateClosed(uint256 id);
    error BadGuess();
    error AlreadySettled(uint256 battleId);
    error NotRetirable(uint256 id);
    error NotBothRetired(uint256 battleId);
    error DiceAlreadyRevealed(uint256 battleId);
    error NotASeed(uint256 id);
    error SetupValid(uint256 id);
    error AlreadyPopped(uint256 id);
    error FirstGameUsed();
    error BadSeedKind(uint8 kind);
    error SeedReserved(uint256 id);
    error NotRetired(uint256 id);
    /// @notice A minted rival that was never fought has no encrypted state to publish.
    error NothingToPublish(uint256 id);
}

/// @dev Internal helpers shared by the game and its libraries (inlined where used).
library GameBase {
    function creature(GameStorage storage s, uint256 id) internal view returns (Creature storage c) {
        c = s.creatures[id];
        if (c.status == Status.None) revert IImagoGameEvents.UnknownCreature(id);
    }

    function owned(GameStorage storage s, uint256 id) internal view returns (Creature storage c) {
        c = creature(s, id);
        if (c.owner != msg.sender) revert IImagoGameEvents.NotOwner(id);
    }

    function battle(GameStorage storage s, uint256 bid) internal view returns (Battle storage b) {
        b = s.battles[bid];
        if (b.challenger == 0) revert IImagoGameEvents.UnknownBattle(bid);
    }

    /// @dev Evolved in an own battle (1..6): its records from then on are sealed evolved. The automatic
    ///      end-of-life evolution (7) changes no record.
    function evolvedInLife(Creature storage c) internal view returns (bool) {
        return c.evolvedAt != 0 && c.evolvedAt <= K.LIFESPAN;
    }

    function fled(Creature storage c) internal view returns (bool) {
        return !c.seed && c.hearts == 0 && c.evolvedAt == 0;
    }

    function scoreX2(Creature storage c) internal view returns (int16) {
        if (c.popped) return 0;
        return int16(uint16(c.wins) * 2) + c.cardX2;
    }

    /// @dev First candidate (primary, backup 1, backup 2) that is still active (not retired, not popped).
    function currentOpponent(GameStorage storage s, Creature storage c) internal view returns (uint32) {
        uint32[3] memory cand = [c.opponent, c.backup1, c.backup2];
        for (uint256 i = 0; i < K.CANDIDATES; i++) {
            if (cand[i] != 0 && s.creatures[cand[i]].status == Status.Active) return cand[i];
        }
        return 0;
    }

    function poolAdd(GameStorage storage s, uint256 id, Creature storage c, uint256 p) internal {
        s.pools[p].push(uint32(id));
        s.poolPos[id] = s.pools[p].length;
        s.ownedInPool[c.owner][p]++;
        c.pool = uint8(p + 1);
        if (c.seed && p != K.POOL_STOCK) s.seedsInPool++;
    }

    function poolRemove(GameStorage storage s, uint256 id, Creature storage c) internal {
        uint256 p = c.pool - 1;
        uint32[] storage list = s.pools[p];
        uint256 i = s.poolPos[id] - 1;
        uint256 last = list.length - 1;
        if (i != last) {
            uint32 moved = list[last];
            list[i] = moved;
            s.poolPos[moved] = i + 1;
        }
        list.pop();
        delete s.poolPos[id];
        s.ownedInPool[c.owner][p]--;
        c.pool = 0;
        if (c.seed && p != K.POOL_STOCK) s.seedsInPool--;
    }

    /// @dev Word `i` of ABI-encoded cleartexts (one 32-byte word per decrypted handle).
    function word(bytes calldata cleartexts, uint256 i) internal pure returns (uint256) {
        return uint256(bytes32(cleartexts[32 * i:32 * i + 32]));
    }

    /// @dev Contract-minted first-game rival (tutorial seed or stock-empty mint): no stored sealed record, valid by
    ///      construction, prepared inside the battle that fights it.
    function contractMinted(Creature storage c) internal view returns (bool) {
        return c.seedKind >= K.SEED_TUTORIAL_1;
    }

    /// @dev Mode table (rule section 11): hearts, protected battles, wins that open the gate, battle count after
    ///      which the gate also opens (0 = never), evolution deadline (evolution only on battles BEFORE this
    ///      number; 0 = none). Same numbers as `MODES` in packages/rules.
    function modeRules(
        uint8 mode
    )
        internal
        pure
        returns (uint8 hearts, uint8 protectedBattles, uint8 gateWins, uint8 gateOpensAfterBattle, uint8 deadline)
    {
        if (mode == K.MODE_FIRST_GAME) return (4, 2, 2, 3, 0);
        if (mode == K.MODE_FREE) return (3, 2, 2, 0, 6);
        if (mode == K.MODE_RANKED) return (4, 0, 2, 0, 5);
        revert IImagoGameEvents.ModeNotOpen(mode);
    }

    function careerOver(GameStorage storage s, Creature storage c) internal view returns (bool) {
        if (fled(c)) return true;
        return c.battlesPlayed >= K.LIFESPAN && s.battles[c.lastBattle].settled;
    }

    /// @dev [winner, challenger validity] or, for the battle that carried an evolution (in-life or the first
    ///      game's end-of-life guesses), [winner, validity, evolution code]. The validity bit is
    ///      the challenger's current sealed record: it is the record of this battle, because the next own battle
    ///      (which replaces it) settles this one first.
    function settlementHandles(Battle storage b, Creature storage c) internal view returns (bytes32[] memory h) {
        bool evo = b.evolved || b.autoEvolve;
        h = new bytes32[](evo ? 3 : 2);
        h[0] = ebool.unwrap(b.winner);
        h[1] = ebool.unwrap(c.record.valid);
        if (evo) h[2] = euint8.unwrap(c.evo.code);
    }
}
