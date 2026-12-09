// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8, euint16, euint32, euint64, externalEuint8 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { BattleLib } from "../BattleLib.sol";

/// @title BattleHarness (TEST ONLY - not part of the game)
/// @notice Drives BattleLib the way the game contract will, so that HCU, depth and gas can be measured and the
///         results compared with the frozen reference rule.
///         Production-shaped entry points (measured): `hatch`, `seal`, `battleOneTx` (plan A), `battleSealed`
///         (plan B, second transaction). Their ACL work is the production one: the winner is made publicly
///         decryptable, the packed shared view goes to both owners, each packed own view to that owner, and the
///         contract keeps `allowThis` on everything it stores. (The game additionally packs the setup and dice.)
///         Test-only entry points: `setNature`, `forceEvolution`, `battleWithDice`, `battleSealedWithDice`.
///         They keep full-resolution handles in `_debug` for equality tests (read through the mock cleartext DB,
///         no ACL grant and no extra FHE operation).
contract BattleHarness is ZamaEthereumConfig {
    struct Creature {
        address owner;
        bool hatched;
        bool sealed_;
        BattleLib.Nature nature;
        BattleLib.Evolution evo;
        BattleLib.Sealed record;
    }

    struct BattleView {
        uint256 challenger;
        uint256 defender;
        uint8 arena;
        ebool challengerWins;
        euint64 shared; // packed: hit buckets x6, flags
        euint16 ownA; // packed: bars, effectiveness, "Attuned!"
        euint8 ownB; // packed: bars, "Attuned!"
    }

    struct BattleDebug {
        euint8[6] hits;
        ebool aFirst;
        euint8 dmgToFirst;
        euint8 dmgToSecond;
    }

    /// @dev Public evolution request attached to a battle.
    struct EvolveRequest {
        bool evolve;
        uint8 guessElement;
        uint8 guessAffinity;
    }

    mapping(uint256 => Creature) private _creatures;
    mapping(uint256 => BattleView) private _battles;
    mapping(uint256 => BattleDebug) private _debug;
    uint256 public battleCount;

    event Hatched(uint256 indexed id, address indexed owner);
    event Sealed(uint256 indexed id);
    event Evolved(uint256 indexed id);
    event Battle(uint256 indexed battleId, uint256 indexed challenger, uint256 indexed defender);

    error AlreadyHatched(uint256 id);
    error NotHatched(uint256 id);
    error NotSealed(uint256 id);
    error NotOwner(uint256 id);
    error AlreadyEvolved(uint256 id);
    error BadPublicInput();

    // ------------------------------------------------------------------------------------------------------
    // Hatch
    // ------------------------------------------------------------------------------------------------------

    /// @notice Production hatch: element and affinity drawn on-chain, nobody is granted them.
    function hatch(uint256 id) external {
        _newCreature(id, FHE.randEuint8(4), FHE.randEuint8(4));
    }

    /// @notice TEST ONLY: hatch with a chosen nature (encrypted inputs under one proof).
    function setNature(uint256 id, externalEuint8 element, externalEuint8 affinity, bytes calldata proof) external {
        _newCreature(id, FHE.fromExternal(element, proof), FHE.fromExternal(affinity, proof));
    }

    function _newCreature(uint256 id, euint8 element, euint8 affinity) private {
        Creature storage c = _creatures[id];
        if (c.hatched) revert AlreadyHatched(id);
        c.owner = msg.sender;
        c.hatched = true;
        c.nature = BattleLib.Nature(element, affinity);
        FHE.allowThis(element);
        FHE.allowThis(affinity);
        emit Hatched(id, msg.sender);
    }

    /// @notice TEST ONLY: evolve outside a battle (same library code as the in-battle evolution).
    function forceEvolution(uint256 id, uint8 guessElement, uint8 guessAffinity) external {
        Creature storage c = _owned(id);
        _evolve(id, c, EvolveRequest(true, guessElement, guessAffinity));
    }

    function _evolve(uint256 id, Creature storage c, EvolveRequest memory req) private {
        if (c.evo.evolved) revert AlreadyEvolved(id);
        if (req.guessElement > 3 || req.guessAffinity > 3) revert BadPublicInput();
        BattleLib.Evolution memory e = BattleLib.evolve(c.nature, req.guessElement, req.guessAffinity);
        c.evo = e;
        FHE.allowThis(e.code);
        emit Evolved(id);
    }

    // ------------------------------------------------------------------------------------------------------
    // Seal (plan B setup transaction; also how a defender gets its sealed record)
    // ------------------------------------------------------------------------------------------------------

    function seal(uint256 id, externalEuint8[5] calldata setup, bytes calldata proof) external {
        Creature storage c = _owned(id);
        _storeSealed(id, c, BattleLib.prepare(_setup(setup, proof), c.nature, c.evo));
    }

    // ------------------------------------------------------------------------------------------------------
    // Battles
    // ------------------------------------------------------------------------------------------------------

    /// @notice PLAN A: setup + optional evolution + fight in one transaction, on-chain dice.
    function battleOneTx(
        uint256 challenger,
        uint256 defender,
        externalEuint8[5] calldata setup,
        bytes calldata proof,
        uint8 arena,
        EvolveRequest calldata req
    ) external returns (uint256) {
        _prepareChallenger(challenger, defender, setup, proof, req);
        BattleLib.Result memory r = _fight(challenger, defender, arena, _drawDice());
        return _publish(challenger, defender, arena, r);
    }

    /// @notice PLAN B, second transaction: fight between two stored sealed records, on-chain dice.
    function battleSealed(uint256 challenger, uint256 defender, uint8 arena) external returns (uint256) {
        _checkPair(challenger, defender);
        if (!_creatures[challenger].sealed_) revert NotSealed(challenger);
        BattleLib.Result memory r = _fight(challenger, defender, arena, _drawDice());
        return _publish(challenger, defender, arena, r);
    }

    /// @notice TEST ONLY: plan A with dice as encrypted inputs.
    ///         inputs[0..4] = Power, Armor, Speed, Vitality, focus; [5..10] hit dice (A r1, B r1, ...);
    ///         [11..13] crit dice; [14..15] coins (challenger, defender). One proof for all 16.
    function battleWithDice(
        uint256 challenger,
        uint256 defender,
        externalEuint8[16] calldata inputs,
        bytes calldata proof,
        uint8 arena,
        EvolveRequest calldata req
    ) external returns (uint256 id) {
        externalEuint8[5] memory setup;
        for (uint256 i = 0; i < 5; i++) setup[i] = inputs[i];
        _prepareChallengerMem(challenger, defender, setup, proof, req);
        BattleLib.Result memory r = _fight(challenger, defender, arena, _inputDice(inputs, 5, proof));
        id = _publish(challenger, defender, arena, r);
        _debug[id] = BattleDebug(r.hits, r.aFirst, r.dmgToFirst, r.dmgToSecond);
    }

    /// @notice TEST ONLY: plan B fight with dice as encrypted inputs (11 values, same order as above from 5).
    function battleSealedWithDice(
        uint256 challenger,
        uint256 defender,
        externalEuint8[11] calldata dice,
        bytes calldata proof,
        uint8 arena
    ) external returns (uint256 id) {
        _checkPair(challenger, defender);
        if (!_creatures[challenger].sealed_) revert NotSealed(challenger);
        externalEuint8[16] memory all;
        for (uint256 i = 0; i < 11; i++) all[5 + i] = dice[i];
        BattleLib.Result memory r = _fight(challenger, defender, arena, _inputDiceMem(all, proof));
        id = _publish(challenger, defender, arena, r);
        _debug[id] = BattleDebug(r.hits, r.aFirst, r.dmgToFirst, r.dmgToSecond);
    }

    // ------------------------------------------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------------------------------------------

    function _prepareChallenger(
        uint256 challenger,
        uint256 defender,
        externalEuint8[5] calldata setup,
        bytes calldata proof,
        EvolveRequest calldata req
    ) private {
        externalEuint8[5] memory s = setup;
        _prepareChallengerMem(challenger, defender, s, proof, req);
    }

    function _prepareChallengerMem(
        uint256 challenger,
        uint256 defender,
        externalEuint8[5] memory setup,
        bytes calldata proof,
        EvolveRequest calldata req
    ) private {
        _checkPair(challenger, defender);
        Creature storage c = _creatures[challenger];
        if (c.owner != msg.sender) revert NotOwner(challenger);
        if (req.evolve) _evolve(challenger, c, req);
        _storeSealed(challenger, c, BattleLib.prepare(_setupMem(setup, proof), c.nature, c.evo));
    }

    function _checkPair(uint256 challenger, uint256 defender) private view {
        if (!_creatures[challenger].hatched) revert NotHatched(challenger);
        if (!_creatures[defender].hatched) revert NotHatched(defender);
        if (!_creatures[defender].sealed_) revert NotSealed(defender);
        if (challenger == defender) revert BadPublicInput();
    }

    function _owned(uint256 id) private view returns (Creature storage c) {
        c = _creatures[id];
        if (!c.hatched) revert NotHatched(id);
        if (c.owner != msg.sender) revert NotOwner(id);
    }

    function _setup(externalEuint8[5] calldata s, bytes calldata proof) private returns (BattleLib.Setup memory) {
        externalEuint8[5] memory m = s;
        return _setupMem(m, proof);
    }

    function _setupMem(externalEuint8[5] memory s, bytes calldata proof) private returns (BattleLib.Setup memory st) {
        st.power = FHE.fromExternal(s[0], proof);
        st.armor = FHE.fromExternal(s[1], proof);
        st.speed = FHE.fromExternal(s[2], proof);
        st.vitality = FHE.fromExternal(s[3], proof);
        st.focus = FHE.fromExternal(s[4], proof);
    }

    function _storeSealed(uint256 id, Creature storage c, BattleLib.Sealed memory s) private {
        c.record = s;
        c.sealed_ = true;
        FHE.allowThis(s.valid);
        FHE.allowThis(s.attuned);
        FHE.allowThis(s.power7);
        FHE.allowThis(s.armorT);
        FHE.allowThis(s.speed);
        FHE.allowThis(s.hp);
        FHE.allowThis(s.dmgHalf);
        FHE.allowThis(s.dmgQuarter);
        if (FHE.isInitialized(s.hitBonus)) FHE.allowThis(s.hitBonus);
        emit Sealed(id);
    }

    function _fighter(uint256 id) private view returns (BattleLib.Fighter memory f) {
        Creature storage c = _creatures[id];
        f.s = c.record;
        f.element = c.nature.element;
    }

    function _fight(
        uint256 challenger,
        uint256 defender,
        uint8 arena,
        BattleLib.Dice memory dice
    ) private returns (BattleLib.Result memory) {
        if (arena > 3) revert BadPublicInput();
        return BattleLib.fight(_fighter(challenger), _fighter(defender), arena, dice);
    }

    function _drawDice() private returns (BattleLib.Dice memory d) {
        for (uint256 i = 0; i < 6; i++) d.hit[i] = FHE.randEuint8(4);
        for (uint256 i = 0; i < 3; i++) d.crit[i] = FHE.randEuint8(16);
        d.coin[0] = FHE.randEuint8(2);
        d.coin[1] = FHE.randEuint8(2);
    }

    function _inputDice(
        externalEuint8[16] calldata v,
        uint256 from,
        bytes calldata proof
    ) private returns (BattleLib.Dice memory d) {
        for (uint256 i = 0; i < 6; i++) d.hit[i] = FHE.fromExternal(v[from + i], proof);
        for (uint256 i = 0; i < 3; i++) d.crit[i] = FHE.fromExternal(v[from + 6 + i], proof);
        d.coin[0] = FHE.fromExternal(v[from + 9], proof);
        d.coin[1] = FHE.fromExternal(v[from + 10], proof);
    }

    function _inputDiceMem(externalEuint8[16] memory v, bytes calldata proof) private returns (BattleLib.Dice memory d) {
        for (uint256 i = 0; i < 6; i++) d.hit[i] = FHE.fromExternal(v[5 + i], proof);
        for (uint256 i = 0; i < 3; i++) d.crit[i] = FHE.fromExternal(v[11 + i], proof);
        d.coin[0] = FHE.fromExternal(v[14], proof);
        d.coin[1] = FHE.fromExternal(v[15], proof);
    }

    /// @dev Production ACL work for one battle + storage of the view handles.
    function _publish(
        uint256 challenger,
        uint256 defender,
        uint8 arena,
        BattleLib.Result memory r
    ) private returns (uint256 id) {
        address ownerA = _creatures[challenger].owner;
        address ownerB = _creatures[defender].owner;

        FHE.allowThis(r.challengerWins);
        FHE.makePubliclyDecryptable(r.challengerWins);

        FHE.allowThis(r.shared);
        FHE.allow(r.shared, ownerA);
        FHE.allow(r.shared, ownerB);
        FHE.allowThis(r.ownA);
        FHE.allow(r.ownA, ownerA);
        FHE.allowThis(r.ownB);
        FHE.allow(r.ownB, ownerB);

        id = battleCount++;
        BattleView storage v = _battles[id];
        v.challenger = challenger;
        v.defender = defender;
        v.arena = arena;
        v.challengerWins = r.challengerWins;
        v.shared = r.shared;
        v.ownA = r.ownA;
        v.ownB = r.ownB;
        emit Battle(id, challenger, defender);
    }

    // ------------------------------------------------------------------------------------------------------
    // Packing round trip (TEST ONLY)
    // ------------------------------------------------------------------------------------------------------

    euint64 public packedSetup;
    euint32 public packedDice;
    euint8[5] private _unpacked;

    /// @notice TEST ONLY: packs setup bytes [0..4] and dice [5..15] (same order as `battleWithDice`) with the
    ///         game's packers, and unpacks the setup again; the handles are read through the mock cleartext DB.
    function packInputs(externalEuint8[16] calldata v, bytes calldata proof) external {
        externalEuint8[5] memory setup;
        for (uint256 i = 0; i < 5; i++) setup[i] = v[i];
        BattleLib.Setup memory st = _setupMem(setup, proof);
        packedSetup = BattleLib.packSetup(st);
        packedDice = BattleLib.packDice(_inputDice(v, 5, proof));
        BattleLib.Setup memory back = BattleLib.unpackSetup(packedSetup);
        _unpacked = [back.power, back.armor, back.speed, back.vitality, back.focus];
    }

    function unpacked() external view returns (euint8[5] memory) {
        return _unpacked;
    }

    // ------------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------------

    function getBattle(uint256 id) external view returns (BattleView memory) {
        return _battles[id];
    }

    function getDebug(uint256 id) external view returns (BattleDebug memory) {
        return _debug[id];
    }

    function getSealed(uint256 id) external view returns (BattleLib.Sealed memory) {
        return _creatures[id].record;
    }

    function getNature(uint256 id) external view returns (BattleLib.Nature memory) {
        return _creatures[id].nature;
    }

    function getEvolution(uint256 id) external view returns (BattleLib.Evolution memory) {
        return _creatures[id].evo;
    }

    function ownerOf(uint256 id) external view returns (address) {
        return _creatures[id].owner;
    }
}
