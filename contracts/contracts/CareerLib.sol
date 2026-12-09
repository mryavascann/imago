// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8, euint16, euint32, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { BattleLib } from "./BattleLib.sol";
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
    IImagoGameEvents as E
} from "./GameTypes.sol";

/// @title CareerLib
/// @notice Career flow of ImagoGame: hatch (free play and the first game with its two tutorial seeds), seeds
///         (pool and first-game stock), the one-transaction battle, settlement, matchmaking with backups, rematch,
///         and the rival minted by the contract when the first-game stock is empty.
/// @dev    Linked library (linked to BattleLib and ExitLib): public functions run by DELEGATECALL in ImagoGame's
///         context. Career rules mirror packages/rules (career.js); every career score is stored doubled (x2).
library CareerLib {
    // ------------------------------------------------------------------------------------------------------
    // Hatch and seeds
    // ------------------------------------------------------------------------------------------------------

    /// @notice Free play: with no eligible rival the call reverts (`NoRivals`) so that no career starts that
    ///         cannot continue. Ends the wallet's first-game eligibility.
    function hatchFree(GameStorage storage s, euint8 element, euint8 affinity) public returns (uint256 id) {
        if (_pickPool(s, msg.sender, false, _random(s.creatureCount + 1, 0))[0] == 0) revert E.NoRivals();
        s.hatched[msg.sender] = true;
        id = _newCreature(s, msg.sender, false, K.MODE_FREE);
        _setNature(s.creatures[id], element, affinity);
        _selectOpponent(s, id, s.creatures[id]);
    }

    /// @notice First game (a wallet's first hatch only): the creature (4 hearts) and its two tutorial seeds, minted
    ///         right after it (ids id+1 and id+2): random nature, setup 4-4-4-4 (public constants), random focus,
    ///         weakened (battle 1: every hit -7, HP -26; battle 2: -5 / -18). They are reserved for this creature,
    ///         never in the pool, and retire with it. Only their nature and packed setup are stored: their sealed
    ///         record is prepared inside the battle that fights them (each defends exactly once).
    /// @param natures element, affinity of the creature, then of tutorial seed 1, then of tutorial seed 2.
    /// @param focus focus of tutorial seed 1 and 2.
    function hatchFirst(
        GameStorage storage s,
        euint8[6] memory natures,
        euint8[2] memory focus
    ) public returns (uint256 id) {
        if (s.hatched[msg.sender]) revert E.FirstGameUsed();
        s.hatched[msg.sender] = true;
        id = _newCreature(s, msg.sender, false, K.MODE_FIRST_GAME);
        _setNature(s.creatures[id], natures[0], natures[1]);
        _mintTutorial(s, id, K.SEED_TUTORIAL_1, natures[2], natures[3], focus[0]);
        _mintTutorial(s, id, K.SEED_TUTORIAL_2, natures[4], natures[5], focus[1]);
        _selectOpponent(s, id, s.creatures[id]);
    }

    function _mintTutorial(
        GameStorage storage s,
        uint256 player,
        uint8 kind,
        euint8 element,
        euint8 affinity,
        euint8 focus
    ) private {
        uint256 id = _newRival(s, player, kind);
        Creature storage c = s.creatures[id];
        _setNature(c, element, affinity);
        // packed 4-4-4-4 + focus (byte 4)
        _setSeedSetup(id, c, FHE.or(FHE.shl(FHE.asEuint64(focus), 32), 0x04040404));
    }

    /// @dev A contract-owned first-game rival reserved for `player` (public part only).
    function _newRival(GameStorage storage s, uint256 player, uint8 kind) private returns (uint256 id) {
        id = _newCreature(s, address(this), true, K.MODE_FIRST_GAME);
        Creature storage c = s.creatures[id];
        c.seedKind = kind;
        c.reservedFor = uint32(player);
        emit E.SeedKind(id, kind, player);
    }

    function _setSeedSetup(uint256 id, Creature storage c, euint64 packed) private {
        FHE.allowThis(packed);
        c.seedSetup = packed;
        emit E.SeedSealed(id, euint64.unwrap(packed));
    }

    /// @notice A seed sealed with its owner's setup. kind 0: pool seed (retires after SEED_DEFENSES defences);
    ///         kind 1: first-game stock seed (single use: reserved by one first game for one of its battles 3-6,
    ///         never offered to anyone else, retires with that player).
    function hatchSeed(
        GameStorage storage s,
        uint8 kind,
        BattleLib.Setup memory st,
        euint8 element,
        euint8 affinity
    ) public returns (uint256 id) {
        if (kind > K.SEED_STOCK) revert E.BadSeedKind(kind);
        id = _newCreature(s, msg.sender, true, K.MODE_FREE);
        Creature storage c = s.creatures[id];
        c.seedKind = kind;
        _setNature(c, element, affinity);
        _storeRecord(c, BattleLib.prepare(st, c.nature, c.evo));
        GameBase.poolAdd(s, id, c, kind == K.SEED_STOCK ? K.POOL_STOCK : K.POOL_UNEVOLVED);
        _setSeedSetup(id, c, BattleLib.packSetup(st));
        if (kind != K.SEED_POOL) emit E.SeedKind(id, kind, 0);
    }

    function _newCreature(GameStorage storage s, address owner, bool seed, uint8 mode) private returns (uint256 id) {
        id = ++s.creatureCount;
        Creature storage c = s.creatures[id];
        c.owner = owner;
        c.mode = mode;
        c.status = Status.Active;
        c.seed = seed;
        c.lastActive = uint64(block.timestamp);
        if (seed) {
            s.seedCount++;
        } else {
            (uint8 hearts, , , , ) = GameBase.modeRules(mode);
            c.hearts = hearts;
        }
        s.owned[owner].push(uint32(id));
        emit E.Hatched(id, owner, mode, seed);
    }

    function _setNature(Creature storage c, euint8 element, euint8 affinity) private {
        FHE.allowThis(element);
        FHE.allowThis(affinity);
        c.nature = BattleLib.Nature(element, affinity);
    }

    // ------------------------------------------------------------------------------------------------------
    // Battle (plan A: one transaction, one signature)
    // ------------------------------------------------------------------------------------------------------

    /// @notice Fights the first still-active pre-selected candidate (primary, backup 1, backup 2) on the
    ///         pre-selected arena, after settling the previous battle with its proof (if not settled yet).
    function battle(
        GameStorage storage s,
        uint256 id,
        BattleLib.Setup memory st,
        EvolveRequest calldata evo,
        Draws memory draws,
        bytes calldata prevCleartexts,
        bytes calldata prevProof
    ) public returns (uint256 bid) {
        Creature storage c = GameBase.owned(s, id);
        if (c.seed) revert E.SeedsDoNotChallenge(id);
        uint32 prev = c.lastBattle;
        if (prev != 0 && !s.battles[prev].settled) _settle(s, prev, prevCleartexts, prevProof);
        uint32 opp = _checkBattle(s, id, c, evo);
        bid = _fight(s, id, c, opp, st, evo, draws);
        _afterBattle(s, id, c, bid);
    }

    function _checkBattle(
        GameStorage storage s,
        uint256 id,
        Creature storage c,
        EvolveRequest calldata evo
    ) private view returns (uint32 opp) {
        if (c.status != Status.Active || c.battlesPlayed >= K.LIFESPAN || GameBase.fled(c)) revert E.CareerOver(id);
        opp = GameBase.currentOpponent(s, c);
        if (opp == 0) revert E.NoOpponent(id);
        bool badGuess = evo.guessElement > 3 || evo.guessAffinity > 3;
        if (evo.evolve) {
            if (badGuess) revert E.BadGuess();
            if (!_gateOpen(c)) revert E.GateClosed(id);
        } else if (badGuess && _autoEvolveDue(c)) {
            revert E.BadGuess();
        }
    }

    /// @dev First game, battle 6 about to be fought, not evolved: the battle carries the end-of-life guesses.
    function _autoEvolveDue(Creature storage c) private view returns (bool) {
        return c.mode == K.MODE_FIRST_GAME && c.battlesPlayed + 1 == K.LIFESPAN && c.evolvedAt == 0;
    }

    function _gateOpen(Creature storage c) private view returns (bool) {
        if (c.evolvedAt != 0) return false;
        (, , uint8 gateWins, uint8 gateAfter, uint8 deadline) = GameBase.modeRules(c.mode);
        if (deadline != 0 && c.battlesPlayed + 1 >= deadline) return false;
        return c.wins >= gateWins || (gateAfter != 0 && c.battlesPlayed >= gateAfter);
    }

    function _fight(
        GameStorage storage s,
        uint256 id,
        Creature storage c,
        uint32 opp,
        BattleLib.Setup memory st,
        EvolveRequest calldata req,
        Draws memory draws
    ) private returns (uint256 bid) {
        bid = ++s.battleCount;
        Battle storage b = s.battles[bid];
        Creature storage d = s.creatures[opp];
        b.challenger = uint32(id);
        b.defender = opp;
        b.defenderSetup = d.setupBattle;
        b.arena = c.arena;
        b.battleNo = c.battlesPlayed + 1;
        b.defenderEvolved = GameBase.evolvedInLife(d);
        b.weakHit = d.seedKind == K.SEED_TUTORIAL_1 ? K.WEAK_HIT_1 : (d.seedKind == K.SEED_TUTORIAL_2 ? K.WEAK_HIT_2 : 0);
        if (req.evolve) {
            b.evolved = true;
            _evolve(id, bid, c, req, b.battleNo);
        }
        BattleLib.Sealed memory sl = BattleLib.prepare(st, c.nature, c.evo);
        _storeRecord(c, sl);
        _storeSetupAndDice(b, st, draws.dice);
        (BattleLib.Sealed memory dl, bytes32 dValid) = _defenderRecord(opp, d, b.weakHit, draws.mint);
        BattleLib.Result memory r = BattleLib.fight(
            BattleLib.Fighter(sl, c.nature.element, 0),
            BattleLib.Fighter(dl, d.nature.element, b.weakHit),
            b.arena,
            draws.dice
        );
        _publish(b, r, c.owner, d.owner);
        if (!req.evolve && _autoEvolveDue(c)) {
            // after the fight: the end-of-life evolution changes nothing in this battle
            b.autoEvolve = true;
            _evolve(id, bid, c, req, 0);
        }
        emit E.BattleFought(bid, id, opp, b.battleNo, b.arena, b.defenderSetup, b.evolved, b.defenderEvolved);
        _emitHandles(bid, b, r, dValid);
    }

    /// @dev The challenger's packed setup (public at its retirement) and the packed dice (public once both sides
    ///      retired) are kept; nothing else of the battle is stored encrypted.
    function _storeSetupAndDice(Battle storage b, BattleLib.Setup memory st, BattleLib.Dice memory dice) private {
        euint64 setup = BattleLib.packSetup(st);
        FHE.allowThis(setup);
        b.setup = setup;
        euint32 packedDice = BattleLib.packDice(dice);
        FHE.allowThis(packedDice);
        b.dice = packedDice;
    }

    function _emitHandles(uint256 bid, Battle storage b, BattleLib.Result memory r, bytes32 dValid) private {
        emit E.BattleHandles(
            bid,
            ebool.unwrap(b.winner),
            euint64.unwrap(r.shared),
            euint16.unwrap(r.ownA),
            euint8.unwrap(r.ownB),
            euint64.unwrap(b.setup),
            euint32.unwrap(b.dice),
            dValid
        );
    }

    /// @dev The defender's sealed record and its public validity handle. Contract-minted rivals have no stored
    ///      record: a tutorial seed is prepared from 4-4-4-4 + its stored focus and weakened; a stock-empty rival
    ///      is drawn now (nature, focus, setup table entry) if not drawn yet, and prepared. Both are valid by
    ///      construction (validity handle 0).
    function _defenderRecord(
        uint32 opp,
        Creature storage d,
        uint8 weakHit,
        MintDraw memory mint
    ) private returns (BattleLib.Sealed memory dl, bytes32 dValid) {
        if (!GameBase.contractMinted(d)) return (d.record, ebool.unwrap(d.record.valid));
        BattleLib.Setup memory st;
        if (weakHit != 0) {
            euint8 four = FHE.asEuint8(4);
            st = BattleLib.Setup(four, four, four, four, FHE.asEuint8(FHE.shr(d.seedSetup, 32)));
        } else if (!FHE.isInitialized(d.nature.element)) {
            _setNature(d, mint.element, mint.affinity);
            euint64 packed;
            (st, packed) = BattleLib.mintedSetup(mint.bits, mint.focus);
            _setSeedSetup(opp, d, packed);
        } else {
            st = BattleLib.unpackSetup(d.seedSetup);
        }
        dl = BattleLib.prepare(st, d.nature, d.evo);
        if (weakHit != 0) dl = BattleLib.weaken(dl, weakHit == K.WEAK_HIT_1 ? K.WEAK_HP_1 : K.WEAK_HP_2);
    }

    /// @dev battleNo 0: the first game's end-of-life guesses (evolvedAt is set only when battle 6 settles, with 0
    ///      hearts too: a first game never flees).
    function _evolve(uint256 id, uint256 bid, Creature storage c, EvolveRequest calldata req, uint8 battleNo) private {
        BattleLib.Evolution memory e = BattleLib.evolve(c.nature, req.guessElement, req.guessAffinity);
        c.evo = e;
        if (battleNo != 0) c.evolvedAt = battleNo;
        c.guessElement = req.guessElement;
        c.guessAffinity = req.guessAffinity;
        // Public at evolution: the class bits and the true element, as one code (Radiant also implies the
        // affinity = guess).
        FHE.allowThis(e.code);
        FHE.makePubliclyDecryptable(e.code);
        bytes32 code = euint8.unwrap(e.code);
        if (battleNo != 0) {
            emit E.Evolved(id, bid, req.guessElement, req.guessAffinity, code);
        } else {
            emit E.EndOfLifeGuesses(id, bid, req.guessElement, req.guessAffinity, code);
        }
    }

    function _afterBattle(GameStorage storage s, uint256 id, Creature storage c, uint256 bid) private {
        uint8 n = ++c.battlesPlayed;
        c.battles[n - 1] = uint32(bid);
        c.lastBattle = uint32(bid);
        c.setupBattle = uint32(bid);
        c.lastActive = uint64(block.timestamp);
        // the challenger now defends with this setup; evolving moves it to the evolved pool
        uint256 target = GameBase.evolvedInLife(c) ? K.POOL_EVOLVED : K.POOL_UNEVOLVED;
        if (c.pool != target + 1) {
            if (c.pool != 0) GameBase.poolRemove(s, id, c);
            GameBase.poolAdd(s, id, c, target);
        }
        uint256 did = s.battles[bid].defender;
        Creature storage d = s.creatures[did];
        d.defenses++;
        if (d.seed && d.seedKind == K.SEED_POOL && d.defenses >= K.SEED_DEFENSES && d.status == Status.Active) {
            ExitLib.retire(s, did, EndReason.SeedDone);
        }
        if (n < K.LIFESPAN) {
            _selectOpponent(s, id, c);
        } else {
            c.opponent = 0;
            c.backup1 = 0;
            c.backup2 = 0;
        }
    }

    // ------------------------------------------------------------------------------------------------------
    // Settlement
    // ------------------------------------------------------------------------------------------------------

    /// @notice Writes a battle's result with the KMS public-decryption proof of `settlementHandles(battleId)`.
    ///         If the result ends the career (6th battle, or flee), the creature retires in the same transaction
    ///         (a first game takes its reserved rivals and the dice of those battles with it).
    function settle(GameStorage storage s, uint256 bid, bytes calldata cleartexts, bytes calldata proof) public {
        _settle(s, bid, cleartexts, proof);
        uint256 cid = s.battles[bid].challenger;
        Creature storage c = s.creatures[cid];
        if (c.status == Status.Active && GameBase.careerOver(s, c)) {
            ExitLib.retire(s, cid, GameBase.fled(c) ? EndReason.Fled : EndReason.Finished);
        }
    }

    function _settle(GameStorage storage s, uint256 bid, bytes calldata cleartexts, bytes calldata proof) private {
        Battle storage b = GameBase.battle(s, bid);
        if (b.settled) revert E.AlreadySettled(bid);
        uint256 cid = b.challenger;
        Creature storage c = s.creatures[cid];
        FHE.checkSignatures(GameBase.settlementHandles(b, c), cleartexts, proof);
        b.settled = true;
        // [winner, validity] lead every settlement (an evolution battle adds the evolution code)
        (bool won, bool valid) = abi.decode(cleartexts, (bool, bool));
        if (valid && b.evolved) _settleEvolution(s, cid, c, cleartexts);
        b.challengerWins = won;
        if (!valid) {
            emit E.BattleSettled(bid, cid, won, c.wins, c.hearts);
            ExitLib.pop(s, cid, bid);
            return;
        }
        (, uint8 protectedBattles, , , ) = GameBase.modeRules(c.mode);
        if (won) {
            c.wins++;
        } else if (b.battleNo > protectedBattles && c.hearts > 0) {
            c.hearts--;
        }
        // end of a first-game life, unevolved: automatic evolution with the battle-6 guesses ("remaining" 0), even
        // when this battle took the last heart (a first game never flees), unless the career already ended (timeout)
        if (b.autoEvolve && c.evolvedAt == 0 && c.status == Status.Active) {
            c.evolvedAt = K.AUTO_EVOLVED_AT;
            _settleEvolution(s, cid, c, cleartexts);
        }
        emit E.BattleSettled(bid, cid, won, c.wins, c.hearts);
    }

    function _settleEvolution(GameStorage storage s, uint256 id, Creature storage c, bytes calldata cleartexts) private {
        // code = element + 4 * [element right] + 8 * [Radiant]
        (, , uint8 code) = abi.decode(cleartexts, (bool, bool, uint8));
        uint8 element = code & 3;
        EvoClass k = code >= 12 ? EvoClass.Radiant : (code >= 4 ? EvoClass.Plain : EvoClass.Scarred);
        c.evoClass = k;
        c.element = element;
        // path group of the GUESSED affinity: Power or Speed -> attack (0); Armor or Vitality -> endurance (1)
        c.form = element * 2 + (c.guessAffinity % 2);
        int16 card;
        if (k == EvoClass.Radiant) {
            card = 6 + int16(uint16(K.LIFESPAN + 1 - c.evolvedAt)); // 2 * (3 + 0.5 * remaining); auto: remaining 0
            s.radiantCount++;
        } else if (k == EvoClass.Plain) {
            card = 2; // 2 * 1
        } else {
            card = -10; // 2 * (-5)
        }
        c.cardX2 = card;
        emit E.EvolutionSettled(id, k, element, c.form, card);
    }

    // ------------------------------------------------------------------------------------------------------
    // Opponents
    // ------------------------------------------------------------------------------------------------------

    /// @notice Re-selects the next opponents when every pre-selected candidate left (retired or popped) or when
    ///         the creature was waiting for rivals. Owner only.
    function rematch(GameStorage storage s, uint256 id) public {
        Creature storage c = GameBase.owned(s, id);
        if (c.seed) revert E.SeedsDoNotChallenge(id);
        if (c.status != Status.Active || c.battlesPlayed >= K.LIFESPAN || GameBase.fled(c)) revert E.CareerOver(id);
        if (GameBase.currentOpponent(s, c) != 0) revert E.OpponentStillAvailable(id);
        _selectOpponent(s, id, c);
        if (c.opponent == 0) revert E.NoRivals();
    }

    function _random(uint256 id, uint8 played) private view returns (uint256) {
        return uint256(keccak256(abi.encode(block.prevrandao, id, played)));
    }

    /// @dev First game: battles 1 and 2 against its tutorial seeds; battles 3-6 against a seed reserved from the
    ///      first-game stock (`_reserveStock`), else a rival minted by the contract for it (`_newRival`, kind
    ///      SEED_MINTED; its encrypted state is drawn at the start of the battle that fights it). Everyone else:
    ///      the regular pool, one primary and up to two backups (`_pickPool`; mirrored by `pickPoolOpponent` in
    ///      packages/rules).
    ///      Arena = (random >> 128) mod 4. Randomness: public, block.prevrandao.
    function _selectOpponent(GameStorage storage s, uint256 id, Creature storage c) private {
        uint256 r = _random(id, c.battlesPlayed);
        uint32[3] memory cand;
        if (c.mode == K.MODE_FIRST_GAME) {
            uint256 next = uint256(c.battlesPlayed) + 1;
            cand[0] = next <= 2 ? uint32(id + next) : _reserveStock(s, id, c.owner, r);
            if (cand[0] == 0) cand[0] = uint32(_newRival(s, id, K.SEED_MINTED));
        }
        if (cand[0] == 0) cand = _pickPool(s, c.owner, GameBase.evolvedInLife(c), r);
        uint8 arena = cand[0] == 0 ? 0 : uint8((r >> 128) % 4);
        c.opponent = cand[0];
        c.backup1 = cand[1];
        c.backup2 = cand[2];
        c.arena = arena;
        emit E.OpponentSelected(id, cand[0], arena, r);
    }

    /// @dev Stock: start at random mod length, walk forward to the first seed not owned by the player; it leaves
    ///      the stock at once (never offered to anyone else) and is reserved for `id`. 0 if none.
    ///      Mirrored by `pickStockSeed` in packages/rules.
    function _reserveStock(GameStorage storage s, uint256 id, address owner, uint256 r) private returns (uint32) {
        uint32[] storage list = s.pools[K.POOL_STOCK];
        uint256 len = list.length;
        uint256 start = len == 0 ? 0 : r % len;
        for (uint256 k = 0; k < len; k++) {
            uint32 x = list[(start + k) % len];
            Creature storage sd = s.creatures[x];
            if (sd.owner != owner) {
                GameBase.poolRemove(s, x, sd);
                sd.reservedFor = uint32(id);
                return x;
            }
        }
        return 0;
    }

    /// @dev Pool to pick from, or type(uint256).max when nobody is eligible.
    function _poolChoice(GameStorage storage s, address owner, bool evolved) private view returns (uint256) {
        uint256 same = evolved ? K.POOL_EVOLVED : K.POOL_UNEVOLVED;
        uint256 other = 1 - same;
        uint256 eligibleSame = s.pools[same].length - s.ownedInPool[owner][same];
        uint256 eligibleOther = s.pools[other].length - s.ownedInPool[owner][other];
        bool useSame = eligibleSame >= K.MATCH_MIN_SAME_STATE || eligibleOther == 0;
        if ((useSame ? eligibleSame : eligibleOther) == 0) return type(uint256).max;
        return useSame ? same : other;
    }

    /// @dev Matchmaking (rule section 12, outside ranked mode): same evolution state when it has >= 5 eligible
    ///      candidates, else the other state if it has any, else the same state. Eligible = owned by someone else.
    ///      Start at random mod length and walk forward (wrapping), collecting the first three eligible candidates.
    function _pickPool(
        GameStorage storage s,
        address owner,
        bool evolved,
        uint256 r
    ) private view returns (uint32[3] memory cand) {
        uint256 p = _poolChoice(s, owner, evolved);
        if (p == type(uint256).max) return cand;
        uint32[] storage list = s.pools[p];
        uint256 len = list.length;
        uint256 start = len == 0 ? 0 : r % len;
        uint256 n;
        for (uint256 k = 0; k < len && n < K.CANDIDATES; k++) {
            uint32 x = list[(start + k) % len];
            if (s.creatures[x].owner != owner) cand[n++] = x;
        }
    }

    // ------------------------------------------------------------------------------------------------------
    // Handles and ACL
    // ------------------------------------------------------------------------------------------------------

    function _storeRecord(Creature storage c, BattleLib.Sealed memory sl) private {
        c.record = sl;
        FHE.allowThis(sl.valid);
        FHE.makePubliclyDecryptable(sl.valid); // true for every honest setup: leaks nothing
        FHE.allowThis(sl.attuned);
        FHE.allowThis(sl.power7);
        FHE.allowThis(sl.armorT);
        FHE.allowThis(sl.speed);
        FHE.allowThis(sl.hp);
        FHE.allowThis(sl.dmgHalf);
        FHE.allowThis(sl.dmgQuarter);
        if (FHE.isInitialized(sl.hitBonus)) FHE.allowThis(sl.hitBonus);
    }

    /// @dev ACL of one battle: winner public; shared view to both owners; own view to its owner only. The view
    ///      handles are not stored (emitted in `BattleHandles`); the contract keeps access because user decryption
    ///      needs it. A contract-owned defender's own view is granted to nobody (not even kept).
    function _publish(Battle storage b, BattleLib.Result memory r, address ownerA, address ownerB) private {
        FHE.allowThis(r.challengerWins);
        FHE.makePubliclyDecryptable(r.challengerWins);
        b.winner = r.challengerWins;
        FHE.allowThis(r.shared);
        FHE.allow(r.shared, ownerA);
        FHE.allowThis(r.ownA);
        FHE.allow(r.ownA, ownerA);
        if (ownerB != address(this)) {
            FHE.allow(r.shared, ownerB);
            FHE.allowThis(r.ownB);
            FHE.allow(r.ownB, ownerB);
        }
    }
}
