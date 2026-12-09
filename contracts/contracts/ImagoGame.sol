// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8, externalEuint8 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { BattleLib } from "./BattleLib.sol";

/// @title ImagoGame
/// @notice Imago game contract: hatch, seed eggs, matchmaking against other players' sealed creatures, battle in one
///         transaction (setup + optional evolution + fight), result settlement with KMS proofs, hearts and flee,
///         evolution and card value, retirement with public reveal. No owner, no admin, no pause, no upgrade.
/// @dev    Battle math lives in the linked library `BattleLib`. Career rules mirror packages/rules (career.js);
///         every career score is stored doubled (x2) so it stays an integer.
///
///         Who can decrypt what (ACL):
///         - nature (element, affinity and their derived bits): nobody, owner included. Evolution makes the true
///           element public (plus the class bits); retirement makes element and affinity public.
///         - setup and focus of every own battle: nobody until the creature retires, then public.
///         - winner of a battle: public right away.
///         - shared battle view (6 hit buckets, flags): both owners. Own bars and "Attuned!"/effectiveness: that
///           side's owner only.
///         - dice: nobody until both creatures of the battle are retired, then public (`revealDice`).
///         - validity bit of every sealed record: public at sealing (true for every honest player). Settlement
///           proves [winner, challenger validity]; an invalid setup "pops" the creature (career over, score 0).
///           An invalid seed can be popped by anyone with the proof of its validity bit (`popSeed`).
///         - rest of the sealed record and the attunement bit: nobody, ever (derivable after retirement).
///         The contract keeps `allowThis` on every handle it stores (needed for computation, user decryption and
///         later reveals).
contract ImagoGame is ZamaEthereumConfig {
    // ------------------------------------------------------------------------------------------------------
    // Rules (rule sections 5, 6, 11, 12; numbers that are not part of the frozen rule are marked "default")
    // ------------------------------------------------------------------------------------------------------

    uint8 public constant MODE_FIRST_GAME = 0;
    uint8 public constant MODE_FREE = 1;
    uint8 public constant MODE_RANKED = 2;

    /// @notice Own battles in a life (defences do not count).
    uint8 public constant LIFESPAN = 6;
    /// @notice A seed retires after this many defences (default).
    uint16 public constant SEED_DEFENSES = 4;
    /// @notice A creature whose owner did not act for this long can be retired by anyone (default).
    uint64 public constant INACTIVITY_TIMEOUT = 7 days;
    /// @notice Minimum eligible candidates in the same evolution state; below this the other state is used.
    uint256 public constant MATCH_MIN_SAME_STATE = 5;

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
        SeedDone, // seed after SEED_DEFENSES defences
        Popped // sealed an invalid setup (publicly proven): disqualified
    }

    enum EvoClass {
        None, // not evolved, or evolved and not settled yet (see evolvedAt)
        Radiant,
        Plain,
        Scarred
    }

    /// @notice Public evolution request attached to a battle: two public guesses (0..3 each).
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
        uint8 pool; // 0 not in the pool, 1 unevolved pool, 2 evolved pool
        uint8 evolvedAt; // battle number the evolution was attached to; 0 = not evolved
        EvoClass evoClass; // settled class
        uint8 guessElement;
        // slot 1
        uint8 guessAffinity;
        uint8 element; // true element; public (and set) once the evolution is settled
        uint8 form; // element * 2 + path group of the guessed affinity (0 attack, 1 endurance)
        int16 cardX2;
        uint16 defenses;
        uint32 opponent; // pre-selected next opponent; 0 = none (waiting for rivals, or career over)
        uint32 lastBattle;
        uint32 setupBattle; // battle whose setup this creature defends with; 0 = its seed setup
        uint64 lastActive;
        bool popped; // disqualified: an invalid sealed setup was publicly proven
        // slot 2
        uint32[6] battles; // own battles in order
        // encrypted state
        BattleLib.Nature nature;
        BattleLib.Evolution evo;
        BattleLib.Sealed record; // what this creature defends with
        euint8[5] seedSetup; // seeds only: Power, Armor, Speed, Vitality, focus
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
        // handles
        ebool winner; // publicly decryptable
        euint8[7] shared; // hit buckets (strike order) x6, flags: both owners
        euint8[4] own; // barsA, extraA (challenger's owner); barsB, attunedShownB (defender's owner)
        euint8[5] setup; // challenger's setup: Power, Armor, Speed, Vitality, focus
        euint8[11] dice; // hit x6, crit x3, coin x2
    }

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
    }

    // ------------------------------------------------------------------------------------------------------
    // Storage
    // ------------------------------------------------------------------------------------------------------

    uint256 public creatureCount; // ids 1..creatureCount (seeds included)
    uint256 public battleCount; // ids 1..battleCount
    uint256 public seedCount;
    uint256 public radiantCount; // settled Radiant evolutions (seeds never evolve)

    mapping(uint256 => Creature) private _creatures;
    mapping(uint256 => Battle) private _battles;
    uint32[][2] private _pools; // [0] unevolved, [1] evolved; storage order is the matchmaking order
    mapping(uint256 => uint256) private _poolPos; // index + 1
    mapping(address => uint256[2]) private _ownedInPool;
    uint256 private _seedsInPool;

    // ------------------------------------------------------------------------------------------------------
    // Events (a wallet-less page can rebuild every creature, career and battle from these)
    // ------------------------------------------------------------------------------------------------------

    event Hatched(uint256 indexed id, address indexed owner, uint8 mode, bool seed);
    event SeedSealed(uint256 indexed id, bytes32[5] setup);
    /// @notice Next opponent and arena; opponent 0 = no eligible rival right now (waiting for rivals).
    event OpponentSelected(uint256 indexed id, uint256 indexed opponent, uint8 arena, uint256 random);
    event Evolved(
        uint256 indexed id,
        uint256 indexed battleId,
        uint8 guessElement,
        uint8 guessAffinity,
        bytes32 radiant,
        bytes32 elementRight,
        bytes32 element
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
    event BattleHandles(
        uint256 indexed battleId,
        bytes32 winner,
        bytes32[7] shared,
        bytes32[4] own,
        bytes32[5] setup,
        bytes32[11] dice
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

    // ------------------------------------------------------------------------------------------------------
    // Errors
    // ------------------------------------------------------------------------------------------------------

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

    // ------------------------------------------------------------------------------------------------------
    // Hatch and seeds
    // ------------------------------------------------------------------------------------------------------

    /// @notice Hatches an egg in `mode` (M1: free play only). The nature is drawn on-chain and nobody may decrypt
    ///         it. The first opponent and arena are selected now; with no eligible rival the call reverts
    ///         (`NoRivals`) so that no career starts that cannot continue.
    function hatch(uint8 mode) external returns (uint256 id) {
        if (mode != MODE_FREE) revert ModeNotOpen(mode);
        (uint32 opp, , ) = _pick(creatureCount + 1, msg.sender, false, 0);
        if (opp == 0) revert NoRivals();
        id = _newCreature(false, mode);
        _selectOpponent(id, _creatures[id]);
    }

    /// @notice Creates a seed creature and seals its setup (chosen by its owner) in one transaction. Seeds are
    ///         flagged on-chain, counted apart, never challenge, earn no score and retire after SEED_DEFENSES
    ///         defences.
    function hatchSeed(externalEuint8[5] calldata setup, bytes calldata inputProof) external returns (uint256 id) {
        id = _newCreature(true, MODE_FREE);
        Creature storage c = _creatures[id];
        BattleLib.Setup memory st = _readSetup(setup, inputProof);
        _storeRecord(c, BattleLib.prepare(st, c.nature, c.evo));
        euint8[5] memory raw = _rawSetup(st);
        c.seedSetup = raw;
        _poolAdd(id, c);
        emit SeedSealed(id, _ids5(raw));
    }

    function _newCreature(bool seed, uint8 mode) private returns (uint256 id) {
        id = ++creatureCount;
        Creature storage c = _creatures[id];
        c.owner = msg.sender;
        c.mode = mode;
        c.status = Status.Active;
        c.seed = seed;
        c.lastActive = uint64(block.timestamp);
        if (seed) {
            seedCount++;
        } else {
            (uint8 hearts, , , , ) = modeRules(mode);
            c.hearts = hearts;
        }
        (euint8 element, euint8 affinity) = _drawNature();
        BattleLib.Nature memory n = BattleLib.nature(element, affinity);
        c.nature = n;
        FHE.allowThis(n.element);
        FHE.allowThis(n.affinity);
        FHE.allowThis(n.beats);
        for (uint256 i = 0; i < 4; i++) {
            FHE.allowThis(n.elementIs[i]);
            FHE.allowThis(n.affinityIs[i]);
        }
        emit Hatched(id, msg.sender, mode, seed);
    }

    // ------------------------------------------------------------------------------------------------------
    // Battle (plan A: one transaction, one signature)
    // ------------------------------------------------------------------------------------------------------

    /// @notice Fights the pre-selected opponent on the pre-selected arena.
    /// @param setup Power, Armor, Speed, Vitality, focus, encrypted under one proof.
    /// @param evo Optional evolution with two public guesses (gate must be open).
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
    ) external returns (uint256 battleId) {
        Creature storage c = _owned(id);
        if (c.seed) revert SeedsDoNotChallenge(id);
        uint32 prev = c.lastBattle;
        if (prev != 0 && !_battles[prev].settled) _settle(prev, prevCleartexts, prevProof);
        _checkBattle(id, c, evo);
        battleId = _fight(id, c, _readSetup(setup, inputProof), evo);
        _afterBattle(id, c, battleId);
    }

    function _checkBattle(uint256 id, Creature storage c, EvolveRequest calldata evo) private view {
        if (c.status != Status.Active || c.battlesPlayed >= LIFESPAN || _fled(c)) revert CareerOver(id);
        uint32 opp = c.opponent;
        if (opp == 0 || _creatures[opp].status != Status.Active) revert NoOpponent(id);
        if (evo.evolve) {
            if (evo.guessElement > 3 || evo.guessAffinity > 3) revert BadGuess();
            if (!_gateOpen(c)) revert GateClosed(id);
        }
    }

    function _fight(
        uint256 id,
        Creature storage c,
        BattleLib.Setup memory st,
        EvolveRequest calldata req
    ) private returns (uint256 bid) {
        bid = ++battleCount;
        Battle storage b = _battles[bid];
        Creature storage d = _creatures[c.opponent];
        b.challenger = uint32(id);
        b.defender = c.opponent;
        b.defenderSetup = d.setupBattle;
        b.arena = c.arena;
        b.battleNo = c.battlesPlayed + 1;
        b.defenderEvolved = d.evo.evolved;
        if (req.evolve) {
            b.evolved = true;
            _evolve(id, bid, c, req, b.battleNo);
        }
        BattleLib.Sealed memory s = BattleLib.prepare(st, c.nature, c.evo);
        _storeRecord(c, s);
        b.setup = _rawSetup(st);
        BattleLib.Dice memory dice = _drawDice();
        _storeDice(b, dice);
        BattleLib.Result memory r = BattleLib.fight(_fighter(c, s, b.arena), _fighter(d, d.record, b.arena), dice);
        _publish(b, r, c.owner, d.owner);
        emit BattleFought(bid, id, b.defender, b.battleNo, b.arena, b.defenderSetup, b.evolved, b.defenderEvolved);
        emit BattleHandles(
            bid,
            ebool.unwrap(b.winner),
            _ids7(b.shared),
            [euint8.unwrap(b.own[0]), euint8.unwrap(b.own[1]), euint8.unwrap(b.own[2]), euint8.unwrap(b.own[3])],
            _ids5(b.setup),
            _ids11(b.dice)
        );
    }

    function _evolve(uint256 id, uint256 bid, Creature storage c, EvolveRequest calldata req, uint8 battleNo) private {
        BattleLib.Evolution memory e = BattleLib.evolve(c.nature, req.guessElement, req.guessAffinity);
        c.evo = e;
        c.evolvedAt = battleNo;
        c.guessElement = req.guessElement;
        c.guessAffinity = req.guessAffinity;
        FHE.allowThis(e.radiant);
        FHE.allowThis(e.plain);
        // Public at evolution: the class bits and the true element (Radiant also implies the affinity = guess).
        FHE.makePubliclyDecryptable(e.radiant);
        FHE.makePubliclyDecryptable(e.elementRight);
        FHE.makePubliclyDecryptable(c.nature.element);
        emit Evolved(
            id,
            bid,
            req.guessElement,
            req.guessAffinity,
            ebool.unwrap(e.radiant),
            ebool.unwrap(e.elementRight),
            euint8.unwrap(c.nature.element)
        );
    }

    function _afterBattle(uint256 id, Creature storage c, uint256 bid) private {
        uint8 n = ++c.battlesPlayed;
        c.battles[n - 1] = uint32(bid);
        c.lastBattle = uint32(bid);
        c.setupBattle = uint32(bid);
        c.lastActive = uint64(block.timestamp);
        // the challenger now defends with this setup; evolving moves it to the evolved pool
        uint8 target = c.evolvedAt != 0 ? 2 : 1;
        if (c.pool != target) {
            if (c.pool != 0) _poolRemove(id, c);
            _poolAdd(id, c);
        }
        uint256 did = _battles[bid].defender;
        Creature storage d = _creatures[did];
        d.defenses++;
        if (d.seed && d.defenses >= SEED_DEFENSES && d.status == Status.Active) _retire(did, d, EndReason.SeedDone);
        if (n < LIFESPAN) {
            _selectOpponent(id, c);
        } else {
            c.opponent = 0;
        }
    }

    // ------------------------------------------------------------------------------------------------------
    // Settlement
    // ------------------------------------------------------------------------------------------------------

    /// @notice Writes a battle's result with the KMS public-decryption proof of `settlementHandles(battleId)`.
    ///         Anyone may call it. A battle settles once. If the result ends the career (6th battle, or flee), the
    ///         creature retires in the same transaction.
    function settle(uint256 battleId, bytes calldata cleartexts, bytes calldata proof) external {
        _settle(battleId, cleartexts, proof);
        uint256 cid = _battles[battleId].challenger;
        Creature storage c = _creatures[cid];
        if (c.status == Status.Active && _careerOver(c)) _retire(cid, c, _fled(c) ? EndReason.Fled : EndReason.Finished);
    }

    function _settle(uint256 bid, bytes calldata cleartexts, bytes calldata proof) private {
        Battle storage b = _battles[bid];
        if (b.challenger == 0) revert UnknownBattle(bid);
        if (b.settled) revert AlreadySettled(bid);
        uint256 cid = b.challenger;
        Creature storage c = _creatures[cid];
        FHE.checkSignatures(_settlementHandles(b, c), cleartexts, proof);
        b.settled = true;
        bool won;
        bool valid;
        if (b.evolved) {
            bool radiant;
            bool elementRight;
            uint8 element;
            (won, valid, radiant, elementRight, element) = abi.decode(cleartexts, (bool, bool, bool, bool, uint8));
            if (valid) _settleEvolution(cid, c, radiant, elementRight, element);
        } else {
            (won, valid) = abi.decode(cleartexts, (bool, bool));
        }
        b.challengerWins = won;
        if (!valid) {
            emit BattleSettled(bid, cid, won, c.wins, c.hearts);
            _pop(cid, c, bid);
            return;
        }
        (, uint8 protectedBattles, , , ) = modeRules(c.mode);
        if (won) {
            c.wins++;
        } else if (b.battleNo > protectedBattles && c.hearts > 0) {
            c.hearts--;
        }
        emit BattleSettled(bid, cid, won, c.wins, c.hearts);
    }

    function _settleEvolution(uint256 id, Creature storage c, bool radiant, bool elementRight, uint8 element) private {
        EvoClass k = radiant ? EvoClass.Radiant : (elementRight ? EvoClass.Plain : EvoClass.Scarred);
        c.evoClass = k;
        c.element = element;
        // path group of the GUESSED affinity: Power or Speed -> attack (0); Armor or Vitality -> endurance (1)
        c.form = element * 2 + (c.guessAffinity % 2);
        int16 card;
        if (k == EvoClass.Radiant) {
            card = 6 + int16(uint16(LIFESPAN - c.evolvedAt + 1)); // 2 * (3 + 0.5 * remaining)
            radiantCount++;
        } else if (k == EvoClass.Plain) {
            card = 2; // 2 * 1
        } else {
            card = -10; // 2 * (-5)
        }
        c.cardX2 = card;
        emit EvolutionSettled(id, k, element, c.form, card);
    }

    /// @notice Pops a seed whose sealed setup is invalid, with the KMS proof of its public validity bit
    ///         (`[record.valid]`). Anyone may call it. A valid seed cannot be popped.
    function popSeed(uint256 id, bytes calldata cleartexts, bytes calldata proof) external {
        Creature storage c = _creature(id);
        if (!c.seed) revert NotASeed(id);
        if (c.popped) revert AlreadyPopped(id);
        bytes32[] memory h = new bytes32[](1);
        h[0] = ebool.unwrap(c.record.valid);
        FHE.checkSignatures(h, cleartexts, proof);
        if (abi.decode(cleartexts, (bool))) revert SetupValid(id);
        _pop(id, c, 0);
    }

    /// @dev Disqualification: flag, card and score 0, out of the pool, career over (retired with reveal).
    function _pop(uint256 id, Creature storage c, uint256 bid) private {
        c.popped = true;
        c.cardX2 = 0;
        emit Popped(id, bid);
        if (c.status == Status.Active) _retire(id, c, EndReason.Popped);
    }

    // ------------------------------------------------------------------------------------------------------
    // Opponents
    // ------------------------------------------------------------------------------------------------------

    /// @notice Re-selects the next opponent when the pre-selected one left the pool (retired) or when the
    ///         creature was waiting for rivals. Owner only.
    function rematch(uint256 id) external {
        Creature storage c = _owned(id);
        if (c.seed) revert SeedsDoNotChallenge(id);
        if (c.status != Status.Active || c.battlesPlayed >= LIFESPAN || _fled(c)) revert CareerOver(id);
        uint32 opp = c.opponent;
        if (opp != 0 && _creatures[opp].status == Status.Active) revert OpponentStillAvailable(id);
        _selectOpponent(id, c);
        if (c.opponent == 0) revert NoRivals();
    }

    function _selectOpponent(uint256 id, Creature storage c) private {
        (uint32 opp, uint8 arena, uint256 r) = _pick(id, c.owner, c.evolvedAt != 0, c.battlesPlayed);
        c.opponent = opp;
        c.arena = arena;
        emit OpponentSelected(id, opp, arena, r);
    }

    /// @dev Matchmaking (rule section 12, outside ranked mode; mirrored by `pickPoolOpponent` in packages/rules):
    ///      same evolution state when it has >= 5 eligible candidates, else the other state if it has any, else the
    ///      same state. Eligible = owned by someone else. Index: random mod length, then walk forward to the first
    ///      eligible candidate. Arena = (random >> 128) mod 4. Randomness: public, block.prevrandao.
    function _pick(
        uint256 id,
        address owner,
        bool evolved,
        uint8 played
    ) private view returns (uint32 opp, uint8 arena, uint256 r) {
        r = uint256(keccak256(abi.encode(block.prevrandao, id, played)));
        uint256 s = evolved ? 1 : 0;
        uint256 o = 1 - s;
        uint256 eligibleSame = _pools[s].length - _ownedInPool[owner][s];
        uint256 eligibleOther = _pools[o].length - _ownedInPool[owner][o];
        bool useSame = eligibleSame >= MATCH_MIN_SAME_STATE || eligibleOther == 0;
        if ((useSame ? eligibleSame : eligibleOther) == 0) return (0, 0, r);
        uint32[] storage list = _pools[useSame ? s : o];
        uint256 len = list.length;
        uint256 j = r % len;
        while (_creatures[list[j]].owner == owner) j = (j + 1) % len;
        opp = list[j];
        arena = uint8((r >> 128) % 4);
    }

    function _poolAdd(uint256 id, Creature storage c) private {
        uint256 p = c.evolvedAt != 0 ? 1 : 0;
        _pools[p].push(uint32(id));
        _poolPos[id] = _pools[p].length;
        _ownedInPool[c.owner][p]++;
        c.pool = uint8(p + 1);
        if (c.seed) _seedsInPool++;
    }

    function _poolRemove(uint256 id, Creature storage c) private {
        uint256 p = c.pool - 1;
        uint32[] storage list = _pools[p];
        uint256 i = _poolPos[id] - 1;
        uint256 last = list.length - 1;
        if (i != last) {
            uint32 moved = list[last];
            list[i] = moved;
            _poolPos[moved] = i + 1;
        }
        list.pop();
        delete _poolPos[id];
        _ownedInPool[c.owner][p]--;
        c.pool = 0;
        if (c.seed) _seedsInPool--;
    }

    // ------------------------------------------------------------------------------------------------------
    // Retirement and reveal
    // ------------------------------------------------------------------------------------------------------

    /// @notice Retires a creature: allowed when its career is over (6th battle settled, or fled), or by anyone
    ///         once its owner has been inactive for INACTIVITY_TIMEOUT (seeds excluded: they retire by defences).
    function retire(uint256 id) external {
        Creature storage c = _creature(id);
        if (c.status != Status.Active || c.seed) revert NotRetirable(id);
        if (_careerOver(c)) {
            _retire(id, c, _fled(c) ? EndReason.Fled : EndReason.Finished);
        } else if (block.timestamp >= uint256(c.lastActive) + INACTIVITY_TIMEOUT) {
            _retire(id, c, EndReason.Timeout);
        } else {
            revert NotRetirable(id);
        }
    }

    /// @dev Leaves the pool; nature and every setup/focus of this creature become publicly decryptable.
    function _retire(uint256 id, Creature storage c, EndReason reason) private {
        c.status = Status.Retired;
        c.endReason = reason;
        c.opponent = 0;
        if (c.pool != 0) _poolRemove(id, c);
        FHE.makePubliclyDecryptable(c.nature.element);
        FHE.makePubliclyDecryptable(c.nature.affinity);
        if (c.seed) {
            for (uint256 i = 0; i < 5; i++) FHE.makePubliclyDecryptable(c.seedSetup[i]);
        } else {
            for (uint256 k = 0; k < c.battlesPlayed; k++) {
                Battle storage b = _battles[c.battles[k]];
                for (uint256 i = 0; i < 5; i++) FHE.makePubliclyDecryptable(b.setup[i]);
            }
        }
        emit Retired(id, reason, _scoreX2(c));
    }

    /// @notice Makes a battle's dice publicly decryptable once both creatures of the battle are retired.
    function revealDice(uint256 battleId) external {
        Battle storage b = _battles[battleId];
        if (b.challenger == 0) revert UnknownBattle(battleId);
        if (b.diceRevealed) revert DiceAlreadyRevealed(battleId);
        if (_creatures[b.challenger].status != Status.Retired || _creatures[b.defender].status != Status.Retired) {
            revert NotBothRetired(battleId);
        }
        b.diceRevealed = true;
        for (uint256 i = 0; i < 11; i++) FHE.makePubliclyDecryptable(b.dice[i]);
        emit DiceRevealed(battleId);
    }

    // ------------------------------------------------------------------------------------------------------
    // Randomness hooks (a test-only subclass overrides them; production draws on-chain)
    // ------------------------------------------------------------------------------------------------------

    function _drawNature() internal virtual returns (euint8 element, euint8 affinity) {
        element = FHE.randEuint8(4);
        affinity = FHE.randEuint8(4);
    }

    function _drawDice() internal virtual returns (BattleLib.Dice memory d) {
        for (uint256 i = 0; i < 6; i++) d.hit[i] = FHE.randEuint8(4);
        for (uint256 i = 0; i < 3; i++) d.crit[i] = FHE.randEuint8(16);
        d.coin[0] = FHE.randEuint8(2);
        d.coin[1] = FHE.randEuint8(2);
    }

    // ------------------------------------------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------------------------------------------

    /// @notice Mode table (rule section 11): hearts, protected battles, wins that open the gate, battle count
    ///         after which the gate also opens (0 = never), evolution deadline (evolution only on battles BEFORE
    ///         this number; 0 = none). Same numbers as `MODES` in packages/rules.
    function modeRules(
        uint8 mode
    )
        public
        pure
        returns (uint8 hearts, uint8 protectedBattles, uint8 gateWins, uint8 gateOpensAfterBattle, uint8 deadline)
    {
        if (mode == MODE_FIRST_GAME) return (4, 2, 2, 3, 0);
        if (mode == MODE_FREE) return (3, 2, 2, 0, 6);
        if (mode == MODE_RANKED) return (4, 0, 2, 0, 5);
        revert ModeNotOpen(mode);
    }

    function _gateOpen(Creature storage c) private view returns (bool) {
        if (c.evolvedAt != 0) return false;
        (, , uint8 gateWins, uint8 gateAfter, uint8 deadline) = modeRules(c.mode);
        if (deadline != 0 && c.battlesPlayed + 1 >= deadline) return false;
        return c.wins >= gateWins || (gateAfter != 0 && c.battlesPlayed >= gateAfter);
    }

    function _fled(Creature storage c) private view returns (bool) {
        return !c.seed && c.hearts == 0 && c.evolvedAt == 0;
    }

    function _careerOver(Creature storage c) private view returns (bool) {
        if (_fled(c)) return true;
        return c.battlesPlayed >= LIFESPAN && _battles[c.lastBattle].settled;
    }

    function _scoreX2(Creature storage c) private view returns (int16) {
        if (c.popped) return 0;
        return int16(uint16(c.wins) * 2) + c.cardX2;
    }

    function _creature(uint256 id) private view returns (Creature storage c) {
        c = _creatures[id];
        if (c.status == Status.None) revert UnknownCreature(id);
    }

    function _owned(uint256 id) private view returns (Creature storage c) {
        c = _creature(id);
        if (c.owner != msg.sender) revert NotOwner(id);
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

    /// @dev Raw setup handles kept for the retirement reveal (contract-only until then).
    function _rawSetup(BattleLib.Setup memory st) private returns (euint8[5] memory raw) {
        raw = [st.power, st.armor, st.speed, st.vitality, st.focus];
        for (uint256 i = 0; i < 5; i++) FHE.allowThis(raw[i]);
    }

    function _storeRecord(Creature storage c, BattleLib.Sealed memory s) private {
        c.record = s;
        FHE.allowThis(s.valid);
        FHE.makePubliclyDecryptable(s.valid); // true for every honest setup: leaks nothing
        FHE.allowThis(s.attuned);
        FHE.allowThis(s.power7);
        FHE.allowThis(s.armorT);
        FHE.allowThis(s.speed);
        FHE.allowThis(s.hp);
        FHE.allowThis(s.dmgHalf);
        FHE.allowThis(s.dmgQuarter);
        if (FHE.isInitialized(s.hitBonus)) FHE.allowThis(s.hitBonus);
    }

    function _storeDice(Battle storage b, BattleLib.Dice memory d) private {
        for (uint256 i = 0; i < 6; i++) b.dice[i] = d.hit[i];
        for (uint256 i = 0; i < 3; i++) b.dice[6 + i] = d.crit[i];
        b.dice[9] = d.coin[0];
        b.dice[10] = d.coin[1];
        for (uint256 i = 0; i < 11; i++) FHE.allowThis(b.dice[i]);
    }

    function _fighter(
        Creature storage x,
        BattleLib.Sealed memory s,
        uint8 arena
    ) private view returns (BattleLib.Fighter memory f) {
        f.s = s;
        f.element = x.nature.element;
        f.beats = x.nature.beats;
        f.onArena = x.nature.elementIs[arena];
    }

    /// @dev ACL of one battle: winner public; shared view to both owners; own view to its owner only.
    function _publish(Battle storage b, BattleLib.Result memory r, address ownerA, address ownerB) private {
        FHE.allowThis(r.challengerWins);
        FHE.makePubliclyDecryptable(r.challengerWins);
        b.winner = r.challengerWins;
        for (uint256 i = 0; i < 6; i++) b.shared[i] = _shared(r.hitView[i], ownerA, ownerB);
        b.shared[6] = _shared(r.flags, ownerA, ownerB);
        b.own[0] = _own(r.barsA, ownerA);
        b.own[1] = _own(r.extraA, ownerA);
        b.own[2] = _own(r.barsB, ownerB);
        b.own[3] = _own(r.attunedShownB, ownerB);
    }

    function _shared(euint8 h, address ownerA, address ownerB) private returns (euint8) {
        FHE.allowThis(h);
        FHE.allow(h, ownerA);
        FHE.allow(h, ownerB);
        return h;
    }

    function _own(euint8 h, address owner) private returns (euint8) {
        FHE.allowThis(h);
        FHE.allow(h, owner);
        return h;
    }

    /// @dev [winner, challenger validity] or, for the battle that carried the evolution, [winner, validity,
    ///      radiant, elementRight, element]. The validity bit is the challenger's current sealed record: it is the
    ///      record of this battle, because the next own battle (which replaces it) settles this one first.
    function _settlementHandles(Battle storage b, Creature storage c) private view returns (bytes32[] memory h) {
        h = new bytes32[](b.evolved ? 5 : 2);
        h[0] = ebool.unwrap(b.winner);
        h[1] = ebool.unwrap(c.record.valid);
        if (b.evolved) {
            h[2] = ebool.unwrap(c.evo.radiant);
            h[3] = ebool.unwrap(c.evo.elementRight);
            h[4] = euint8.unwrap(c.nature.element);
        }
    }

    function _ids5(euint8[5] memory a) private pure returns (bytes32[5] memory out) {
        for (uint256 i = 0; i < 5; i++) out[i] = euint8.unwrap(a[i]);
    }

    function _ids7(euint8[7] memory a) private pure returns (bytes32[7] memory out) {
        for (uint256 i = 0; i < 7; i++) out[i] = euint8.unwrap(a[i]);
    }

    function _ids11(euint8[11] memory a) private pure returns (bytes32[11] memory out) {
        for (uint256 i = 0; i < 11; i++) out[i] = euint8.unwrap(a[i]);
    }

    // ------------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------------

    function getCreature(uint256 id) external view returns (CreatureView memory v) {
        Creature storage c = _creature(id);
        v.owner = c.owner;
        v.mode = c.mode;
        v.status = c.status;
        v.endReason = c.endReason;
        v.seed = c.seed;
        v.battlesPlayed = c.battlesPlayed;
        v.wins = c.wins;
        v.hearts = c.hearts;
        v.defenses = c.defenses;
        v.opponent = c.opponent;
        v.arena = c.arena;
        v.inPool = c.pool != 0;
        v.evolvedAt = c.evolvedAt;
        v.evoClass = c.evoClass;
        v.guessElement = c.guessElement;
        v.guessAffinity = c.guessAffinity;
        v.element = c.element;
        v.form = c.form;
        v.cardX2 = c.cardX2;
        v.scoreX2 = c.seed ? int16(0) : _scoreX2(c);
        v.lastBattle = c.lastBattle;
        v.lastBattleSettled = c.lastBattle == 0 || _battles[c.lastBattle].settled;
        v.setupBattle = c.setupBattle;
        v.lastActive = c.lastActive;
        v.popped = c.popped;
        v.battles = c.battles;
    }

    /// @notice Encrypted handles of a creature (handles are public identifiers; decryption follows the ACL).
    function getCreatureHandles(
        uint256 id
    )
        external
        view
        returns (
            BattleLib.Nature memory nature,
            BattleLib.Evolution memory evo,
            BattleLib.Sealed memory record,
            euint8[5] memory seedSetup
        )
    {
        Creature storage c = _creature(id);
        return (c.nature, c.evo, c.record, c.seedSetup);
    }

    function getBattle(uint256 battleId) external view returns (Battle memory) {
        Battle storage b = _battles[battleId];
        if (b.challenger == 0) revert UnknownBattle(battleId);
        return b;
    }

    /// @notice Handles whose public decryption (in this order) settles the battle.
    function settlementHandles(uint256 battleId) external view returns (bytes32[] memory) {
        Battle storage b = _battles[battleId];
        if (b.challenger == 0) revert UnknownBattle(battleId);
        return _settlementHandles(b, _creatures[b.challenger]);
    }

    /// @notice The creature's last battle if it is not settled yet (0 otherwise): a reloaded page resumes there.
    function pendingBattle(uint256 id) external view returns (uint256) {
        uint32 last = _creature(id).lastBattle;
        return last != 0 && !_battles[last].settled ? last : 0;
    }

    /// @notice Pool members in matchmaking order.
    function getPool(bool evolved) external view returns (uint32[] memory) {
        return _pools[evolved ? 1 : 0];
    }

    /// @notice Pool size by evolution state and by kind (seed / player).
    function poolCounts() external view returns (uint256 unevolved, uint256 evolved, uint256 seeds, uint256 players) {
        unevolved = _pools[0].length;
        evolved = _pools[1].length;
        seeds = _seedsInPool;
        players = unevolved + evolved - seeds;
    }
}
