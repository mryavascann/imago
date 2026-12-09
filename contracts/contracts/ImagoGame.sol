// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8, euint64, externalEuint8 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { BattleLib } from "./BattleLib.sol";
import { CareerLib } from "./CareerLib.sol";
import { ExitLib } from "./ExitLib.sol";
import {
    K,
    Status,
    EndReason,
    EvoClass,
    EvolveRequest,
    Creature,
    Battle,
    MintDraw,
    Draws,
    GameStorage,
    GameBase,
    IImagoGameEvents
} from "./GameTypes.sol";

/// @title ImagoGame
/// @notice Imago game contract: hatch (free play, or the first game with its tutorial seeds), seed eggs (pool and
///         first-game stock), matchmaking against other players' sealed creatures (one primary and two backup
///         candidates), battle in one transaction (setup + optional evolution + fight + settlement of the previous
///         battle), result settlement with KMS proofs, hearts and flee, evolution and card value, retirement with
///         public reveal, chain-only publication of revealed values. No owner, no admin, no pause, no upgrade.
/// @dev    Entry points, encrypted-input conversion, randomness hooks and views live here; the logic lives in the
///         linked libraries CareerLib (career flow), ExitLib (retirement, reveal, publication) and BattleLib (battle
///         math). All of them run by DELEGATECALL on this contract's storage, ACL rights and events.
///
///         Who can decrypt what (ACL; packed layouts in BattleLib):
///         - nature (element, affinity): nobody, owner included. Evolution makes the evolution code public (the
///           true element plus the class bits, one handle); retirement makes element and affinity public.
///         - packed setup (with focus) of every own battle: nobody until the creature retires, then public.
///         - winner of a battle: public right away.
///         - shared battle view (one handle: 6 hit buckets, flags): both owners. Own view (one handle per side:
///           bars and "Attuned!", plus effectiveness for the challenger): that side's owner only (contract-owned
///           rivals: nobody).
///         - packed dice: nobody until both creatures of the battle are retired, then public (`revealDice`, or at
///           the end of a first game for its battles against its reserved rivals).
///         - validity bit of every stored sealed record: public at sealing (true for every honest player).
///           Settlement proves [winner, challenger validity]; an invalid setup "pops" the creature (career over,
///           score 0). An invalid seed can be popped by anyone with the proof of its validity bit (`popSeed`).
///           Contract-minted rivals have no stored record (valid by construction).
///         - first-game rivals (tutorial seeds, reserved stock seeds, minted rivals): nobody until their player's
///           career ends; then they retire with it and their nature, setup and the dice of those battles are public.
///         - rest of the sealed record and the attunement bit: nobody, ever (derivable after retirement).
contract ImagoGame is ZamaEthereumConfig, IImagoGameEvents {
    // ------------------------------------------------------------------------------------------------------
    // Rules (readable constants; same numbers as packages/rules)
    // ------------------------------------------------------------------------------------------------------

    uint8 public constant MODE_FIRST_GAME = K.MODE_FIRST_GAME;
    uint8 public constant MODE_FREE = K.MODE_FREE;
    uint8 public constant MODE_RANKED = K.MODE_RANKED;
    /// @notice Own battles in a life (defences do not count).
    uint8 public constant LIFESPAN = K.LIFESPAN;
    /// @notice `evolvedAt` of the first game's automatic end-of-life evolution ("remaining battles" 0).
    uint8 public constant AUTO_EVOLVED_AT = K.AUTO_EVOLVED_AT;
    /// @notice A pool seed retires after this many defences (default).
    uint16 public constant SEED_DEFENSES = K.SEED_DEFENSES;
    /// @notice A creature whose owner did not act for this long can be retired by anyone (default).
    uint64 public constant INACTIVITY_TIMEOUT = K.INACTIVITY_TIMEOUT;
    /// @notice Minimum eligible candidates in the same evolution state; below this the other state is used.
    uint256 public constant MATCH_MIN_SAME_STATE = K.MATCH_MIN_SAME_STATE;
    /// @notice Seed kinds: pool seed, first-game stock seed, tutorial seed of battle 1 / battle 2.
    uint8 public constant SEED_POOL = K.SEED_POOL;
    uint8 public constant SEED_STOCK = K.SEED_STOCK;
    uint8 public constant SEED_TUTORIAL_1 = K.SEED_TUTORIAL_1;
    uint8 public constant SEED_TUTORIAL_2 = K.SEED_TUTORIAL_2;
    /// @notice Seed kind of a rival minted by the contract for a first-game battle 3-6 when the stock is empty.
    uint8 public constant SEED_MINTED = K.SEED_MINTED;

    /// @notice Public view of a creature (no handles).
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
        uint32 opponent; // the opponent the next battle fights: first still-active candidate (0 = none)
        uint8 arena;
        bool inPool;
        uint8 evolvedAt; // 1..6 evolved in that battle; 7 automatic end-of-life evolution; 0 not evolved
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
        uint32[3] candidates; // pre-selected primary and two backups, as selected (0 = none)
        uint8 seedKind; // seeds: 0 pool, 1 first-game stock, 2/3 tutorial seed of battle 1/2, 4 minted rival
        uint32 reservedFor; // first-game rivals: the first-game creature they are reserved for
    }

    GameStorage internal _s;

    // ------------------------------------------------------------------------------------------------------
    // Hatch and seeds
    // ------------------------------------------------------------------------------------------------------

    /// @notice Hatches an egg. The nature is drawn on-chain and nobody may decrypt it. The first opponent and arena
    ///         are selected now.
    ///         - MODE_FREE: with no eligible rival the call reverts (`NoRivals`).
    ///         - MODE_FIRST_GAME: only as a wallet's first hatch (`FirstGameUsed`); also mints its two tutorial seeds
    ///           (ids id+1, id+2) and selects the first of them.
    function hatch(uint8 mode) external returns (uint256 id) {
        if (mode == MODE_FREE) {
            (euint8 e, euint8 a) = _drawNature();
            return CareerLib.hatchFree(_s, e, a);
        }
        if (mode != MODE_FIRST_GAME) revert ModeNotOpen(mode);
        euint8[6] memory n;
        euint8[2] memory f;
        (n[0], n[1]) = _drawNature();
        (n[2], n[3]) = _drawNature();
        f[0] = _drawFocus();
        (n[4], n[5]) = _drawNature();
        f[1] = _drawFocus();
        return CareerLib.hatchFirst(_s, n, f);
    }

    /// @notice Creates a pool seed and seals its setup (chosen by its owner) in one transaction. Seeds are flagged
    ///         on-chain, counted apart, never challenge, earn no score and retire after SEED_DEFENSES defences.
    function hatchSeed(externalEuint8[5] calldata setup, bytes calldata inputProof) external returns (uint256) {
        return _hatchSeed(K.SEED_POOL, setup, inputProof);
    }

    /// @notice `hatchSeed` with a kind: 0 pool seed, 1 first-game stock seed (single use: reserved by one first
    ///         game for one of its battles 3-6, never offered to anyone else, retires with that player).
    function hatchSeedKind(
        uint8 kind,
        externalEuint8[5] calldata setup,
        bytes calldata inputProof
    ) external returns (uint256) {
        return _hatchSeed(kind, setup, inputProof);
    }

    function _hatchSeed(uint8 kind, externalEuint8[5] calldata setup, bytes calldata proof) private returns (uint256) {
        BattleLib.Setup memory st = _readSetup(setup, proof);
        (euint8 e, euint8 a) = _drawNature();
        return CareerLib.hatchSeed(_s, kind, st, e, a);
    }

    // ------------------------------------------------------------------------------------------------------
    // Battle, settlement, opponents
    // ------------------------------------------------------------------------------------------------------

    /// @notice Fights the first still-active pre-selected candidate (primary, then the two backups) on the
    ///         pre-selected arena. A first-game rival minted by the contract (stock empty) is drawn here, at the
    ///         start of the battle that fights it (nature, focus, setup table entry; all encrypted).
    /// @param setup Power, Armor, Speed, Vitality, focus, encrypted under one proof.
    /// @param evo Optional evolution with two public guesses (gate must be open). First game, battle 6, not
    ///        evolving and not evolved: the guesses of the automatic end-of-life evolution (must be 0..3).
    /// @param prevCleartexts ABI-encoded public decryption of `settlementHandles(lastBattle)`; empty when the
    ///        previous battle is already settled (or there is none).
    /// @param prevProof KMS decryption proof for `prevCleartexts`.
    function battle(
        uint256 id,
        externalEuint8[5] calldata setup,
        bytes calldata inputProof,
        EvolveRequest calldata evo,
        bytes calldata prevCleartexts,
        bytes calldata prevProof
    ) external returns (uint256) {
        BattleLib.Setup memory st = _readSetup(setup, inputProof);
        Draws memory draws;
        if (_mintPending(id)) draws.mint = _drawMinted();
        draws.dice = _drawDice();
        return CareerLib.battle(_s, id, st, evo, draws, prevCleartexts, prevProof);
    }

    /// @dev The opponent this battle fights is a minted rival whose encrypted state is not drawn yet.
    function _mintPending(uint256 id) private view returns (bool) {
        Creature storage c = _s.creatures[id];
        if (c.mode != K.MODE_FIRST_GAME) return false;
        Creature storage o = _s.creatures[GameBase.currentOpponent(_s, c)];
        return o.seedKind == K.SEED_MINTED && !FHE.isInitialized(o.nature.element);
    }

    /// @notice Writes a battle's result with the KMS public-decryption proof of `settlementHandles(battleId)`.
    ///         Anyone may call it. A battle settles once. If the result ends the career (6th battle, or flee), the
    ///         creature retires in the same transaction; a first game also retires its reserved rivals and opens
    ///         the dice of those battles (and applies the automatic end-of-life evolution first, if due).
    function settle(uint256 battleId, bytes calldata cleartexts, bytes calldata proof) external {
        CareerLib.settle(_s, battleId, cleartexts, proof);
    }

    /// @notice Re-selects the next opponents when all pre-selected candidates left (retired or popped) or when
    ///         the creature was waiting for rivals. Owner only.
    function rematch(uint256 id) external {
        CareerLib.rematch(_s, id);
    }

    /// @notice Pops a seed whose sealed setup is invalid, with the KMS proof of its public validity bit.
    function popSeed(uint256 id, bytes calldata cleartexts, bytes calldata proof) external {
        ExitLib.popSeed(_s, id, cleartexts, proof);
    }

    // ------------------------------------------------------------------------------------------------------
    // Retirement, reveal, publication
    // ------------------------------------------------------------------------------------------------------

    /// @notice Retires a creature: allowed when its career is over (6th battle settled, or fled), or by anyone
    ///         once its owner has been inactive for INACTIVITY_TIMEOUT (seeds excluded).
    function retire(uint256 id) external {
        ExitLib.retireIdle(_s, id);
    }

    /// @notice Makes a battle's dice publicly decryptable once both creatures of the battle are retired.
    function revealDice(uint256 battleId) external {
        ExitLib.revealDice(_s, battleId);
    }

    /// @notice Chain-only verification: checks the KMS public-decryption proof of
    ///         `publishHandles(creatureIds, battleIds)` and emits the cleartexts (`CreaturePublished`,
    ///         `BattlePublished`). Anyone may call it, in as many chunks as needed; re-publishing re-emits.
    function publish(
        uint256[] calldata creatureIds,
        uint256[] calldata battleIds,
        bytes calldata cleartexts,
        bytes calldata proof
    ) external {
        ExitLib.publish(_s, creatureIds, battleIds, cleartexts, proof);
    }

    // ------------------------------------------------------------------------------------------------------
    // Randomness hooks (a test-only subclass overrides them; production draws on-chain)
    // ------------------------------------------------------------------------------------------------------

    function _drawNature() internal virtual returns (euint8 element, euint8 affinity) {
        element = FHE.randEuint8(4);
        affinity = FHE.randEuint8(4);
    }

    /// @dev Focus of a tutorial seed or a minted rival.
    function _drawFocus() internal virtual returns (euint8) {
        return FHE.randEuint8(4);
    }

    /// @dev A minted rival: nature, focus and the three bits of its setup table index (uniform over 8 entries).
    function _drawMinted() internal returns (MintDraw memory m) {
        (m.element, m.affinity) = _drawNature();
        m.focus = _drawFocus();
        m.bits = _drawSetupBits();
    }

    function _drawSetupBits() internal virtual returns (ebool[3] memory bits) {
        for (uint256 i = 0; i < 3; i++) bits[i] = FHE.randEbool();
    }

    function _drawDice() internal virtual returns (BattleLib.Dice memory d) {
        for (uint256 i = 0; i < 6; i++) d.hit[i] = FHE.randEuint8(4);
        for (uint256 i = 0; i < 3; i++) d.crit[i] = FHE.randEuint8(16);
        d.coin[0] = FHE.randEuint8(2);
        d.coin[1] = FHE.randEuint8(2);
    }

    function _readSetup(
        externalEuint8[5] calldata s,
        bytes calldata proof
    ) private returns (BattleLib.Setup memory st) {
        st.power = FHE.fromExternal(s[0], proof);
        st.armor = FHE.fromExternal(s[1], proof);
        st.speed = FHE.fromExternal(s[2], proof);
        st.vitality = FHE.fromExternal(s[3], proof);
        st.focus = FHE.fromExternal(s[4], proof);
    }

    // ------------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------------

    /// @notice Mode table (rule section 11): hearts, protected battles, wins that open the gate, battle count
    ///         after which the gate also opens (0 = never), evolution deadline (evolution only on battles BEFORE
    ///         this number; 0 = none). Same numbers as `MODES` in packages/rules.
    function modeRules(
        uint8 mode
    )
        external
        pure
        returns (uint8 hearts, uint8 protectedBattles, uint8 gateWins, uint8 gateOpensAfterBattle, uint8 deadline)
    {
        return GameBase.modeRules(mode);
    }

    function creatureCount() external view returns (uint256) {
        return _s.creatureCount;
    }

    function battleCount() external view returns (uint256) {
        return _s.battleCount;
    }

    function seedCount() external view returns (uint256) {
        return _s.seedCount;
    }

    function radiantCount() external view returns (uint256) {
        return _s.radiantCount;
    }

    /// @notice Whether `wallet` may still hatch its first game (it has not hatched any creature yet).
    function firstGameOpen(address wallet) external view returns (bool) {
        return !_s.hatched[wallet];
    }

    /// @notice Creature ids owned by `wallet`, in hatch order (seeds included; tutorial seeds belong to the game).
    function creaturesOf(address wallet) external view returns (uint32[] memory) {
        return _s.owned[wallet];
    }

    function getCreature(uint256 id) external view returns (CreatureView memory v) {
        Creature storage c = GameBase.creature(_s, id);
        v.owner = c.owner;
        v.mode = c.mode;
        v.status = c.status;
        v.endReason = c.endReason;
        v.seed = c.seed;
        v.battlesPlayed = c.battlesPlayed;
        v.wins = c.wins;
        v.hearts = c.hearts;
        v.defenses = c.defenses;
        v.opponent = GameBase.currentOpponent(_s, c);
        v.arena = c.arena;
        v.inPool = c.pool == 1 || c.pool == 2;
        v.evolvedAt = c.evolvedAt;
        v.evoClass = c.evoClass;
        v.guessElement = c.guessElement;
        v.guessAffinity = c.guessAffinity;
        v.element = c.element;
        v.form = c.form;
        v.cardX2 = c.cardX2;
        v.scoreX2 = c.seed ? int16(0) : GameBase.scoreX2(c);
        v.lastBattle = c.lastBattle;
        v.lastBattleSettled = c.lastBattle == 0 || _s.battles[c.lastBattle].settled;
        v.setupBattle = c.setupBattle;
        v.lastActive = c.lastActive;
        v.popped = c.popped;
        v.battles = c.battles;
        v.candidates = [c.opponent, c.backup1, c.backup2];
        v.seedKind = c.seedKind;
        v.reservedFor = c.reservedFor;
    }

    /// @notice Encrypted handles of a creature (handles are public identifiers; decryption follows the ACL).
    ///         `evo.evolved` is also true once the first game's end-of-life guesses are attached (see `evolvedAt`).
    function getCreatureHandles(
        uint256 id
    )
        external
        view
        returns (
            BattleLib.Nature memory nature,
            BattleLib.Evolution memory evo,
            BattleLib.Sealed memory record,
            euint64 seedSetup
        )
    {
        Creature storage c = GameBase.creature(_s, id);
        return (c.nature, c.evo, c.record, c.seedSetup);
    }

    function getBattle(uint256 battleId) external view returns (Battle memory) {
        return GameBase.battle(_s, battleId);
    }

    /// @notice Handles whose public decryption (in this order) settles the battle.
    function settlementHandles(uint256 battleId) external view returns (bytes32[] memory) {
        Battle storage b = GameBase.battle(_s, battleId);
        return GameBase.settlementHandles(b, _s.creatures[b.challenger]);
    }

    /// @notice Handles whose public decryption (in this order) `publish` checks (see ExitLib.publishHandles).
    function publishHandles(
        uint256[] calldata creatureIds,
        uint256[] calldata battleIds
    ) external view returns (bytes32[] memory) {
        return ExitLib.publishHandles(_s, creatureIds, battleIds);
    }

    /// @notice The creature's last battle if it is not settled yet (0 otherwise): a reloaded page resumes there.
    function pendingBattle(uint256 id) external view returns (uint256) {
        uint32 last = GameBase.creature(_s, id).lastBattle;
        return last != 0 && !_s.battles[last].settled ? last : 0;
    }

    /// @notice Pool members in matchmaking order.
    function getPool(bool evolved) external view returns (uint32[] memory) {
        return _s.pools[evolved ? K.POOL_EVOLVED : K.POOL_UNEVOLVED];
    }

    /// @notice First-game stock seeds not reserved yet, in selection order.
    function getStock() external view returns (uint32[] memory) {
        return _s.pools[K.POOL_STOCK];
    }

    /// @notice Number of first-game stock seeds not reserved yet (`getStock().length`).
    function stockCount() external view returns (uint256) {
        return _s.pools[K.POOL_STOCK].length;
    }

    /// @notice Pool size by evolution state and by kind (seed / player); first-game stock not included.
    function poolCounts() external view returns (uint256 unevolved, uint256 evolved, uint256 seeds, uint256 players) {
        unevolved = _s.pools[K.POOL_UNEVOLVED].length;
        evolved = _s.pools[K.POOL_EVOLVED].length;
        seeds = _s.seedsInPool;
        players = unevolved + evolved - seeds;
    }
}
