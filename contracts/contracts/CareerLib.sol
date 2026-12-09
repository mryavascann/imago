// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8 } from "@fhevm/solidity/lib/FHE.sol";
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
    GameStorage,
    GameBase,
    IImagoGameEvents as E
} from "./GameTypes.sol";

/// @title CareerLib
/// @notice Career flow of ImagoGame: hatch (free play and the first game with its two tutorial seeds), seeds
///         (pool and first-game stock), the one-transaction battle, settlement, matchmaking with backups, rematch.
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
        id = _newCreature(s, msg.sender, false, K.MODE_FREE, element, affinity);
        _selectOpponent(s, id, s.creatures[id]);
    }

    /// @notice First game (a wallet's first hatch only): the creature (4 hearts) and its two tutorial seeds, minted
    ///         right after it (ids id+1 and id+2): random nature, setup 4-4-4-4 (public constants, trivially
    ///         encrypted), random focus, weakened (battle 1: every hit -7, HP -26; battle 2: -5 / -18). They are
    ///         reserved for this creature, never in the pool, and retire with it.
    /// @param natures element, affinity of the creature, then of tutorial seed 1, then of tutorial seed 2.
    /// @param focus focus of tutorial seed 1 and 2.
    function hatchFirst(
        GameStorage storage s,
        euint8[6] memory natures,
        euint8[2] memory focus
    ) public returns (uint256 id) {
        if (s.hatched[msg.sender]) revert E.FirstGameUsed();
        s.hatched[msg.sender] = true;
        id = _newCreature(s, msg.sender, false, K.MODE_FIRST_GAME, natures[0], natures[1]);
        euint8 four = FHE.asEuint8(4);
        FHE.allowThis(four);
        _mintTutorial(s, id, K.SEED_TUTORIAL_1, natures[2], natures[3], four, focus[0]);
        _mintTutorial(s, id, K.SEED_TUTORIAL_2, natures[4], natures[5], four, focus[1]);
        _selectOpponent(s, id, s.creatures[id]);
    }

    function _mintTutorial(
        GameStorage storage s,
        uint256 player,
        uint8 kind,
        euint8 element,
        euint8 affinity,
        euint8 four,
        euint8 focus
    ) private {
        uint256 id = _newCreature(s, address(this), true, K.MODE_FIRST_GAME, element, affinity);
        Creature storage c = s.creatures[id];
        c.seedKind = kind;
        c.reservedFor = uint32(player);
        BattleLib.Setup memory st = BattleLib.Setup(four, four, four, four, focus);
        uint8 hpCut = kind == K.SEED_TUTORIAL_1 ? K.WEAK_HP_1 : K.WEAK_HP_2;
        _storeRecord(c, BattleLib.weaken(BattleLib.prepare(st, c.nature, c.evo), hpCut));
        FHE.allowThis(focus);
        c.seedSetup = [four, four, four, four, focus];
        emit E.SeedKind(id, kind, player);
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
        id = _newCreature(s, msg.sender, true, K.MODE_FREE, element, affinity);
        Creature storage c = s.creatures[id];
        c.seedKind = kind;
        _storeRecord(c, BattleLib.prepare(st, c.nature, c.evo));
        euint8[5] memory raw = _rawSetup(st);
        c.seedSetup = raw;
        GameBase.poolAdd(s, id, c, kind == K.SEED_STOCK ? K.POOL_STOCK : K.POOL_UNEVOLVED);
        emit E.SeedSealed(id, GameBase.ids5(raw));
        if (kind != K.SEED_POOL) emit E.SeedKind(id, kind, 0);
    }

    function _newCreature(
        GameStorage storage s,
        address owner,
        bool seed,
        uint8 mode,
        euint8 element,
        euint8 affinity
    ) private returns (uint256 id) {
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
        BattleLib.Nature memory n = BattleLib.nature(element, affinity);
        c.nature = n;
        FHE.allowThis(n.element);
        FHE.allowThis(n.affinity);
        FHE.allowThis(n.beats);
        for (uint256 i = 0; i < 4; i++) {
            FHE.allowThis(n.elementIs[i]);
            FHE.allowThis(n.affinityIs[i]);
        }
        s.owned[owner].push(uint32(id));
        emit E.Hatched(id, owner, mode, seed);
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
        BattleLib.Dice memory dice,
        bytes calldata prevCleartexts,
        bytes calldata prevProof
    ) public returns (uint256 bid) {
        Creature storage c = GameBase.owned(s, id);
        if (c.seed) revert E.SeedsDoNotChallenge(id);
        uint32 prev = c.lastBattle;
        if (prev != 0 && !s.battles[prev].settled) _settle(s, prev, prevCleartexts, prevProof);
        uint32 opp = _checkBattle(s, id, c, evo);
        bid = _fight(s, id, c, opp, st, evo, dice);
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
        BattleLib.Dice memory dice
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
        b.defenderValid = d.record.valid;
        b.weakHit = d.seedKind == K.SEED_TUTORIAL_1 ? K.WEAK_HIT_1 : (d.seedKind == K.SEED_TUTORIAL_2 ? K.WEAK_HIT_2 : 0);
        if (req.evolve) {
            b.evolved = true;
            _evolve(id, bid, c, req, b.battleNo);
        }
        BattleLib.Sealed memory sl = BattleLib.prepare(st, c.nature, c.evo);
        _storeRecord(c, sl);
        b.setup = _rawSetup(st);
        _storeDice(b, dice);
        BattleLib.Result memory r = BattleLib.fight(
            _fighter(c, sl, b.arena, 0),
            _fighter(d, d.record, b.arena, b.weakHit),
            dice
        );
        _publish(b, r, c.owner, d.owner);
        if (!req.evolve && _autoEvolveDue(c)) {
            // after the fight: the end-of-life evolution changes nothing in this battle
            b.autoEvolve = true;
            _evolve(id, bid, c, req, 0);
        }
        emit E.BattleFought(bid, id, opp, b.battleNo, b.arena, b.defenderSetup, b.evolved, b.defenderEvolved);
        emit E.BattleHandles(
            bid,
            ebool.unwrap(b.winner),
            _ids7(b.shared),
            [euint8.unwrap(b.own[0]), euint8.unwrap(b.own[1]), euint8.unwrap(b.own[2]), euint8.unwrap(b.own[3])],
            GameBase.ids5(b.setup),
            _ids11(b.dice)
        );
    }

    /// @dev battleNo 0: the first game's end-of-life guesses (evolvedAt is set only when battle 6 settles and the
    ///      creature did not flee).
    function _evolve(uint256 id, uint256 bid, Creature storage c, EvolveRequest calldata req, uint8 battleNo) private {
        BattleLib.Evolution memory e = BattleLib.evolve(c.nature, req.guessElement, req.guessAffinity);
        c.evo = e;
        if (battleNo != 0) c.evolvedAt = battleNo;
        c.guessElement = req.guessElement;
        c.guessAffinity = req.guessAffinity;
        FHE.allowThis(e.radiant);
        FHE.allowThis(e.plain);
        // Public at evolution: the class bits and the true element (Radiant also implies the affinity = guess).
        FHE.makePubliclyDecryptable(e.radiant);
        FHE.makePubliclyDecryptable(e.elementRight);
        FHE.makePubliclyDecryptable(c.nature.element);
        bytes32 rad = ebool.unwrap(e.radiant);
        bytes32 right = ebool.unwrap(e.elementRight);
        bytes32 el = euint8.unwrap(c.nature.element);
        if (battleNo != 0) {
            emit E.Evolved(id, bid, req.guessElement, req.guessAffinity, rad, right, el);
        } else {
            emit E.EndOfLifeGuesses(id, bid, req.guessElement, req.guessAffinity, rad, right, el);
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
        // [winner, validity] lead every settlement (an evolution battle adds three more words)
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
        // end of a first-game life, unevolved: automatic evolution with the battle-6 guesses ("remaining" 0),
        // unless the hearts ran out in this battle (flee comes first) or the career already ended (timeout)
        if (b.autoEvolve && c.hearts > 0 && c.evolvedAt == 0 && c.status == Status.Active) {
            c.evolvedAt = K.AUTO_EVOLVED_AT;
            _settleEvolution(s, cid, c, cleartexts);
        }
        emit E.BattleSettled(bid, cid, won, c.wins, c.hearts);
    }

    function _settleEvolution(GameStorage storage s, uint256 id, Creature storage c, bytes calldata cleartexts) private {
        (, , bool radiant, bool elementRight, uint8 element) = abi.decode(
            cleartexts,
            (bool, bool, bool, bool, uint8)
        );
        EvoClass k = radiant ? EvoClass.Radiant : (elementRight ? EvoClass.Plain : EvoClass.Scarred);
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
    ///      first-game stock (`_reserveStock`), else the regular pool. Everyone else: the regular pool, one primary
    ///      and up to two backups (`_pickPool`; mirrored by `pickPoolOpponent` in packages/rules).
    ///      Arena = (random >> 128) mod 4. Randomness: public, block.prevrandao.
    function _selectOpponent(GameStorage storage s, uint256 id, Creature storage c) private {
        uint256 r = _random(id, c.battlesPlayed);
        uint32[3] memory cand;
        if (c.mode == K.MODE_FIRST_GAME) {
            uint256 next = uint256(c.battlesPlayed) + 1;
            cand[0] = next <= 2 ? uint32(id + next) : _reserveStock(s, id, c.owner, r);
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

    /// @dev Raw setup handles kept for the retirement reveal (contract-only until then).
    function _rawSetup(BattleLib.Setup memory st) private returns (euint8[5] memory raw) {
        raw = [st.power, st.armor, st.speed, st.vitality, st.focus];
        for (uint256 i = 0; i < 5; i++) FHE.allowThis(raw[i]);
    }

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

    function _storeDice(Battle storage b, BattleLib.Dice memory d) private {
        for (uint256 i = 0; i < 6; i++) b.dice[i] = d.hit[i];
        for (uint256 i = 0; i < 3; i++) b.dice[6 + i] = d.crit[i];
        b.dice[9] = d.coin[0];
        b.dice[10] = d.coin[1];
        for (uint256 i = 0; i < 11; i++) FHE.allowThis(b.dice[i]);
    }

    function _fighter(
        Creature storage x,
        BattleLib.Sealed memory sl,
        uint8 arena,
        uint8 weakHit
    ) private view returns (BattleLib.Fighter memory f) {
        f.s = sl;
        f.element = x.nature.element;
        f.beats = x.nature.beats;
        f.onArena = x.nature.elementIs[arena];
        f.weakHit = weakHit;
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
        if (ownerB != address(this)) FHE.allow(h, ownerB);
        return h;
    }

    function _own(euint8 h, address owner) private returns (euint8) {
        FHE.allowThis(h);
        if (owner != address(this)) FHE.allow(h, owner);
        return h;
    }

    function _ids7(euint8[7] memory a) private pure returns (bytes32[7] memory out) {
        for (uint256 i = 0; i < 7; i++) out[i] = euint8.unwrap(a[i]);
    }

    function _ids11(euint8[11] memory a) private pure returns (bytes32[11] memory out) {
        for (uint256 i = 0; i < 11; i++) out[i] = euint8.unwrap(a[i]);
    }
}
