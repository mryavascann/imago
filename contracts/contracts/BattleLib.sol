// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import { FHE, ebool, euint8, euint16, euint32, euint64 } from "@fhevm/solidity/lib/FHE.sol";

/// @title BattleLib
/// @notice Encrypted battle rule of Imago (frozen rule, sections 1-5). Every value is an FHE handle; there is no
///         encrypted branching, only `select` and arithmetic. Public inputs (arena, evolution guesses, the
///         `evolved` flag) are the only things the code branches on.
/// @dev    Deployed as a linked library (public functions run by DELEGATECALL in the caller's context, so the
///         caller's ACL and coprocessor configuration apply). Results come back transiently allowed to the
///         caller; the caller decides what is stored, granted and made public.
///
///         Cost techniques (see the measurements doc): scalar operand always on the right; multi-term additions
///         through `FHE.sum`; ebool -> euint8 casts (32 HCU) instead of `select` for 0/1 terms; armor table as a
///         sum of threshold bits; cumulative damage instead of decrementing HP; no `min` for the crit threshold.
///         Storage is the dominant cost on Sepolia (every stored handle is a storage slot and an ACL slot), so
///         the nature is stored as two handles and everything derived from it is recomputed where it is used,
///         and the values that leave a battle (setup, dice, views) are packed into one wide handle each.
///
///         Packed layouts (bit 0 = least significant; the decoders are in packages/rules/src/view.js):
///         - setup (euint64): byte k = [Power, Armor, Speed, Vitality, focus][k], k = 0..4 (the raw input bytes).
///         - dice (euint32): bits 2k..2k+1 hit die k (k = 0..5, order A r1, B r1, A r2, ...); bits 12+4k..15+4k
///           crit die k (k = 0..2); bit 24 coin of the challenger; bit 25 coin of the defender.
///         - shared view (euint64): byte k = hit >> 1 of strike k (k = 0..5, strike order); byte 6 = flags.
///         - challenger's own view (euint16): bits 0-5 bars; bits 6-7 effectiveness; bit 8 "Attuned!".
///         - defender's own view (euint8): bits 0-5 bars; bit 6 "Attuned!".
///         - evolution code (euint8): element + 4 * [element right] + 8 * [Radiant]
///           (Scarred 0..3, Plain 4..7, Radiant 12..15).
///
///         Overflow analysis (all euint8 arithmetic wraps silently; for VALID inputs no value ever wraps):
///         - effective stat <= 8 + 3 (attunement) = 11; 7 + Power <= 18; armor multiplier T in [4, 16].
///         - (7 + Power) * T <= 18 * 16 = 288 > 255: this product is the only euint16 operation; after `>> 4` the
///           core hit is <= 18.
///         - per-hit flat <= 18 + 1 (element) + 5 (arena) + 1 (Radiant) = 25; first striker adds <= 4 + 1 (surge,
///           speed >= 6); plus die <= 3 -> 33; crit `v + (v >> 1)` -> <= 49.
///         - cumulative damage <= 3 * 49 = 147.
///         - HP = 38 + 3*min(V,4) + 2*max(V-4,0) + 4 (Vitality attunement) + 1 (Plain) <= 63; minimum HP is
///           38 - 4 (Scarred) = 34, so `hp - 4` never goes below zero.
///         - final comparison hp + damage dealt + 1 <= 63 + 147 + 1 = 211 < 256.
///         Invalid inputs may wrap anywhere; the battle is still computed and the final `and` with the validity
///         bit makes the challenger lose. Packed values keep every byte as computed (wrapped bytes included).
library BattleLib {
    // ------------------------------------------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------------------------------------------

    /// @notice Hidden nature drawn at hatch. Nobody (not even the owner) is ever granted these handles.
    ///         Element relation, arena bonus, attunement bits and the evolution class are derived where used.
    struct Nature {
        euint8 element; // 0 Fire, 1 Grass, 2 Earth, 3 Water
        euint8 affinity; // 0 Power, 1 Armor, 2 Speed, 3 Vitality
    }

    /// @notice Evolution class, stored encrypted as one code (public from the evolution battle on).
    ///         Unevolved creatures carry no handle (`evolved == false`).
    struct Evolution {
        bool evolved; // public: an evolution happened
        euint8 code; // element + 4 * [element right] + 8 * [Radiant]
    }

    /// @notice Setup of one battle, as encrypted inputs already converted with `fromExternal`.
    struct Setup {
        euint8 power;
        euint8 armor;
        euint8 speed;
        euint8 vitality;
        euint8 focus;
    }

    /// @notice Everything a fight needs from one side, prepared once per sealed setup.
    struct Sealed {
        ebool valid; // sum == 16, every stat <= 8, focus <= 3
        ebool attuned; // focus == hidden affinity (or Radiant)
        euint8 power7; // 7 + effective Power
        euint8 armorT; // armor multiplier T[effective Armor] (rule section 2 table)
        euint8 speed; // effective Speed
        euint8 hp;
        euint8 dmgHalf; // hp - (hp >> 1): damage below this keeps the bar above half
        euint8 dmgQuarter; // hp - (hp >> 2): damage below this keeps the bar above a quarter
        euint8 hitBonus; // evolution bonus on every hit (Radiant +1); uninitialized when not evolved
    }

    /// @notice One side as the fight sees it: sealed record + element.
    struct Fighter {
        Sealed s;
        euint8 element;
        uint8 weakHit; // PUBLIC tutorial-seed weakening of every hit (defender only; 0 = none, the ordinary path)
    }

    /// @notice Dice of one battle. Production draws them with FHE.rand*; tests pass encrypted inputs.
    struct Dice {
        euint8[6] hit; // randEuint8(4): A r1, B r1, A r2, B r2, A r3, B r3
        euint8[3] crit; // randEuint8(16): one per round, used by the faster side
        euint8[2] coin; // randEuint8(2): "Attuned!" display coin, [challenger, defender]
    }

    /// @notice Result of a fight. View values are packed (layouts in the library header).
    struct Result {
        ebool challengerWins; // validity folded in; the only value made publicly decryptable
        euint64 shared; // both owners: 6 hit buckets (strike order) + flags
        euint16 ownA; // challenger's owner: bars, effectiveness, "Attuned!"
        euint8 ownB; // defender's owner: bars, "Attuned!"
        // --- full resolution (intermediates that exist anyway; never granted by production code) ---
        euint8[6] hits; // exact hits, strike order
        ebool aFirst;
        euint8 dmgToFirst; // cumulative damage taken by the first striker
        euint8 dmgToSecond; // cumulative damage taken by the second striker
    }

    // ------------------------------------------------------------------------------------------------------
    // Evolution
    // ------------------------------------------------------------------------------------------------------

    /// @notice Evolution class from two PUBLIC guesses (each 0..3, checked by the caller).
    ///         Radiant = element and affinity right; Plain = element right, affinity wrong; Scarred = element wrong.
    function evolve(
        Nature memory n,
        uint8 guessElement,
        uint8 guessAffinity
    ) public returns (Evolution memory e) {
        ebool elementRight = FHE.eq(n.element, guessElement);
        ebool radiant = FHE.and(elementRight, FHE.eq(n.affinity, guessAffinity));
        euint8 right = FHE.asEuint8(elementRight);
        euint8 rad = FHE.asEuint8(radiant);
        euint8[] memory t = new euint8[](13);
        t[0] = n.element;
        for (uint256 i = 1; i < 5; i++) t[i] = right; // weight 4
        for (uint256 i = 5; i < 13; i++) t[i] = rad; // weight 8
        e.evolved = true;
        e.code = FHE.sum(t);
    }

    // ------------------------------------------------------------------------------------------------------
    // Prepare (rule section 2)
    // ------------------------------------------------------------------------------------------------------

    /// @notice Seals one setup: validity, attunement, effective stats, armor multiplier, HP and bar thresholds.
    function prepare(Setup memory st, Nature memory n, Evolution memory evo) public returns (Sealed memory s) {
        s.valid = _validity(st);

        ebool attuned = FHE.eq(st.focus, n.affinity);
        ebool notRadiant;
        if (evo.evolved) {
            notRadiant = FHE.lt(evo.code, 12);
            ebool radiant = FHE.not(notRadiant);
            attuned = FHE.or(attuned, radiant);
            s.hitBonus = FHE.asEuint8(radiant);
        }
        s.attuned = attuned;

        // Attunement bonus goes to the stat of the hidden affinity (= focus when attuned; Radiant ignores focus):
        // the boosted stat index is the affinity when attuned, else 4 (no stat).
        euint8 boosted = FHE.select(attuned, n.affinity, FHE.asEuint8(4));
        euint8 bP = FHE.asEuint8(FHE.eq(boosted, 0));
        euint8 bA = FHE.asEuint8(FHE.eq(boosted, 1));
        euint8 bS = FHE.asEuint8(FHE.eq(boosted, 2));
        euint8 bV = FHE.asEuint8(FHE.eq(boosted, 3));

        s.power7 = FHE.sum(_list5(st.power, bP, bP, bP, FHE.asEuint8(7)));
        s.speed = FHE.sum(_list4(st.speed, bS, bS, bS));
        s.armorT = _armorT(FHE.sum(_list4(st.armor, bA, bA, bA)));
        s.hp = _hp(st.vitality, bV, evo, notRadiant);
        s.dmgHalf = FHE.sub(s.hp, FHE.shr(s.hp, 1));
        s.dmgQuarter = FHE.sub(s.hp, FHE.shr(s.hp, 2));
    }

    function _validity(Setup memory st) private returns (ebool) {
        ebool sum16 = FHE.eq(FHE.sum(_list4(st.power, st.armor, st.speed, st.vitality)), 16);
        ebool ok1 = FHE.and(FHE.lt(st.power, 9), FHE.lt(st.armor, 9));
        ebool ok2 = FHE.and(FHE.lt(st.speed, 9), FHE.lt(st.vitality, 9));
        ebool ok3 = FHE.and(sum16, FHE.lt(st.focus, 4));
        return FHE.and(FHE.and(ok1, ok2), ok3);
    }

    /// @dev T = 4 + [z<11] + [z<8] + [z<6] + [z<5] + [z<4] + 2[z<3] + 2[z<2] + 3[z<1]
    ///      gives 16,13,11,9,8,7,6,6,5,5,5,4 for z = 0..11 (rule table; T = 16*4/(4+z) rounded).
    function _armorT(euint8 z) private returns (euint8) {
        euint8[] memory t = new euint8[](13);
        t[0] = FHE.asEuint8(4);
        t[1] = FHE.asEuint8(FHE.lt(z, 11));
        t[2] = FHE.asEuint8(FHE.lt(z, 8));
        t[3] = FHE.asEuint8(FHE.lt(z, 6));
        t[4] = FHE.asEuint8(FHE.lt(z, 5));
        t[5] = FHE.asEuint8(FHE.lt(z, 4));
        t[6] = FHE.asEuint8(FHE.lt(z, 3));
        t[7] = t[6];
        t[8] = FHE.asEuint8(FHE.lt(z, 2));
        t[9] = t[8];
        t[10] = FHE.asEuint8(FHE.lt(z, 1));
        t[11] = t[10];
        t[12] = t[10];
        return FHE.sum(t);
    }

    /// @dev HP = 38 + 3*min(V,4) + 2*max(V-4,0) (+4 Vitality attunement) (+1 Plain) (-4 Scarred).
    ///      For V <= 8: 3*min(V,4) + 2*max(V-4,0) = 2V + min(V,4). Evolved: base 33 + 5*[element right] +
    ///      [not Radiant] (Radiant 38, Plain 39, Scarred 34), read from the evolution code.
    function _hp(euint8 v, euint8 bV, Evolution memory evo, ebool notRadiant) private returns (euint8) {
        euint8[] memory t = new euint8[](evo.evolved ? 14 : 8);
        t[0] = v;
        t[1] = v;
        t[2] = FHE.min(v, 4);
        t[3] = bV;
        t[4] = bV;
        t[5] = bV;
        t[6] = bV;
        if (evo.evolved) {
            t[7] = FHE.asEuint8(33);
            euint8 right = FHE.asEuint8(FHE.ge(evo.code, 4));
            for (uint256 i = 8; i < 13; i++) t[i] = right;
            t[13] = FHE.asEuint8(notRadiant);
        } else {
            t[7] = FHE.asEuint8(38);
        }
        return FHE.sum(t);
    }

    /// @notice Tutorial-seed HP weakening of a sealed record: HP - `hpCut` and the two bar thresholds recomputed
    ///         from the new HP. Seed HP >= 50 > 26: no wrap.
    function weaken(Sealed memory s, uint8 hpCut) public returns (Sealed memory) {
        s.hp = FHE.sub(s.hp, hpCut);
        s.dmgHalf = FHE.sub(s.hp, FHE.shr(s.hp, 1));
        s.dmgQuarter = FHE.sub(s.hp, FHE.shr(s.hp, 2));
        return s;
    }

    // ------------------------------------------------------------------------------------------------------
    // Packing (values that leave a battle: one wide handle each)
    // ------------------------------------------------------------------------------------------------------

    /// @notice Setup bytes [Power, Armor, Speed, Vitality, focus] packed into one euint64 (byte k = field k).
    function packSetup(Setup memory st) public returns (euint64) {
        euint64[] memory t = new euint64[](5);
        t[0] = FHE.asEuint64(st.power);
        t[1] = FHE.shl(FHE.asEuint64(st.armor), 8);
        t[2] = FHE.shl(FHE.asEuint64(st.speed), 16);
        t[3] = FHE.shl(FHE.asEuint64(st.vitality), 24);
        t[4] = FHE.shl(FHE.asEuint64(st.focus), 32);
        return FHE.sum(t);
    }

    /// @notice The five setup bytes of a packed setup.
    function unpackSetup(euint64 p) public returns (Setup memory st) {
        st.power = FHE.asEuint8(p);
        st.armor = FHE.asEuint8(FHE.shr(p, 8));
        st.speed = FHE.asEuint8(FHE.shr(p, 16));
        st.vitality = FHE.asEuint8(FHE.shr(p, 24));
        st.focus = FHE.asEuint8(FHE.shr(p, 32));
    }

    /// @notice The 11 dice packed into one euint32 (layout in the library header).
    function packDice(Dice memory d) public returns (euint32) {
        euint32[] memory t = new euint32[](11);
        t[0] = FHE.asEuint32(d.hit[0]);
        for (uint256 k = 1; k < 6; k++) t[k] = FHE.shl(FHE.asEuint32(d.hit[k]), uint8(2 * k));
        for (uint256 k = 0; k < 3; k++) t[6 + k] = FHE.shl(FHE.asEuint32(d.crit[k]), uint8(12 + 4 * k));
        t[9] = FHE.shl(FHE.asEuint32(d.coin[0]), 24);
        t[10] = FHE.shl(FHE.asEuint32(d.coin[1]), 25);
        return FHE.sum(t);
    }

    // ------------------------------------------------------------------------------------------------------
    // Contract-minted first-game rival (stock empty): setup from a public table, chosen under encryption
    // ------------------------------------------------------------------------------------------------------

    /// @notice Setup of a contract-minted rival: table entry `b0 + 2 b1 + 4 b2` of MINTED_RIVAL_SETUPS (same
    ///         table in packages/rules), chosen with a select tree on the three encrypted bits, so the result is
    ///         always a table entry (valid by construction). Returns the setup and its packed form.
    function mintedSetup(ebool[3] memory bits, euint8 focus) public returns (Setup memory st, euint64 packed) {
        // entries as packed bytes P | A << 8 | S << 16 | V << 24
        // 0: 1-6-1-8, 1: 2-6-0-8, 2: 4-4-4-4, 3: 5-3-4-4, 4: 6-0-6-4, 5: 3-5-2-6, 6: 2-4-2-8, 7: 4-6-2-4
        euint64 x01 = FHE.select(bits[0], FHE.asEuint64(0x08000602), FHE.asEuint64(0x08010601));
        euint64 x23 = FHE.select(bits[0], FHE.asEuint64(0x04040305), FHE.asEuint64(0x04040404));
        euint64 x45 = FHE.select(bits[0], FHE.asEuint64(0x06020503), FHE.asEuint64(0x04060006));
        euint64 x67 = FHE.select(bits[0], FHE.asEuint64(0x04020604), FHE.asEuint64(0x08020402));
        euint64 x03 = FHE.select(bits[1], x23, x01);
        euint64 x47 = FHE.select(bits[1], x67, x45);
        euint64 x = FHE.select(bits[2], x47, x03);
        st.power = FHE.asEuint8(x);
        st.armor = FHE.asEuint8(FHE.shr(x, 8));
        st.speed = FHE.asEuint8(FHE.shr(x, 16));
        st.vitality = FHE.asEuint8(FHE.shr(x, 24));
        st.focus = focus;
        packed = FHE.or(x, FHE.shl(FHE.asEuint64(focus), 32));
    }

    // ------------------------------------------------------------------------------------------------------
    // Fight (rule sections 3-4)
    // ------------------------------------------------------------------------------------------------------

    /// @dev Working values in the first/second striker frame (F = first striker, S = second striker).
    struct Frame {
        ebool aFirst; // challenger strikes first (strictly faster); equal speed: defender first
        euint8 diff; // speed difference, >= 0
        ebool surge; // diff >= 4: +4 on the first striker's round-1 hit
        ebool quick; // diff >= 6: +1 on every hit of the first striker
        euint8 flatF;
        euint8 flatS;
        euint8 hpF;
        euint8 hpS;
        euint8 zero;
        euint8[3] rawF; // first striker's hits after crit, before "a fainted striker does not hit"
        euint8[3] rawS;
        ebool[3] crit;
        // chain outputs
        euint8[3] dmgF; // cumulative damage taken by F after each round
        euint8[3] dmgS;
        ebool[3] aliveF; // F still standing after each round
        ebool[3] aliveS;
        ebool[2] bothAlive; // nobody fainted after rounds 1 and 2 (= F strikes in rounds 2 and 3)
        ebool[3] sStrikes; // S strikes in round 1..3
    }

    /// @notice Fights challenger `a` against defender `b` on the public `arena`.
    function fight(Fighter memory a, Fighter memory b, uint8 arena, Dice memory d) public returns (Result memory r) {
        Frame memory f;
        f.zero = FHE.asEuint8(0);
        // element relation: A is superior to B iff B = A + 1 (mod 4); B superior to A iff B = A + 3 (mod 4)
        euint8 rel = FHE.and(FHE.sub(b.element, a.element), 3);
        ebool aBeatsB = FHE.eq(rel, 1);
        ebool bBeatsA = FHE.eq(rel, 3);

        // per-hit flat part, A/B frame: ((7 + P) * T[opponent armor]) >> 4 + element + arena + evolution
        euint8 flatA = _flat(a.s, b.s.armorT, FHE.not(bBeatsA), FHE.eq(a.element, arena));
        euint8 flatB = _flat(b.s, a.s.armorT, FHE.not(aBeatsB), FHE.eq(b.element, arena));

        _speed(f, a.s.speed, b.s.speed);
        f.flatF = FHE.select(f.aFirst, flatA, flatB);
        f.flatS = FHE.select(f.aFirst, flatB, flatA);
        f.hpF = FHE.select(f.aFirst, a.s.hp, b.s.hp);
        f.hpS = FHE.select(f.aFirst, b.s.hp, a.s.hp);

        if (b.weakHit == 0) {
            _rawHits(f, d);
        } else {
            _rawHitsWeakB(f, d, b.weakHit);
        }
        _chain(f, r);
        _winner(f, r, a.s.valid, b.s.valid);
        _view(f, r, a.s, b.s, d, aBeatsB, bBeatsA);
    }

    function _flat(Sealed memory me, euint8 oppT, ebool notWeak, ebool onArena) private returns (euint8) {
        euint16 prod = FHE.mul(FHE.asEuint16(me.power7), FHE.asEuint16(oppT));
        euint8 core = FHE.asEuint8(FHE.shr(prod, 4));
        euint8 elem = FHE.asEuint8(notWeak); // elem bonus [1, 1, 0]: +1 unless weak
        euint8 arena = FHE.asEuint8(onArena);
        bool evolved = FHE.isInitialized(me.hitBonus);
        euint8[] memory t = new euint8[](evolved ? 8 : 7);
        t[0] = core;
        t[1] = elem;
        for (uint256 i = 2; i < 7; i++) t[i] = arena; // +5 on the own-element arena
        if (evolved) t[7] = me.hitBonus;
        return FHE.sum(t);
    }

    function _speed(Frame memory f, euint8 sA, euint8 sB) private {
        f.aFirst = FHE.gt(sA, sB);
        f.diff = FHE.sub(FHE.select(f.aFirst, sA, sB), FHE.select(f.aFirst, sB, sA));
        f.surge = FHE.ge(f.diff, 4);
        f.quick = FHE.ge(f.diff, 6);
    }

    /// @dev Raw hits: base + die; the first striker also gets surge/quick and the crit (crit die < diff).
    ///      Only the faster side can crit; at equal speed diff = 0 and no die is < 0.
    function _rawHits(Frame memory f, Dice memory d) private {
        euint8 quick = FHE.asEuint8(f.quick);
        euint8 surge = FHE.asEuint8(f.surge);
        for (uint256 k = 0; k < 3; k++) {
            euint8 dieF = FHE.select(f.aFirst, d.hit[2 * k], d.hit[2 * k + 1]);
            euint8 dieS = FHE.select(f.aFirst, d.hit[2 * k + 1], d.hit[2 * k]);
            euint8 h;
            if (k == 0) {
                h = FHE.sum(_list7(f.flatF, quick, surge, surge, surge, surge, dieF));
            } else {
                h = FHE.sum(_list3(f.flatF, quick, dieF));
            }
            f.crit[k] = FHE.lt(d.crit[k], f.diff);
            f.rawF[k] = FHE.select(f.crit[k], FHE.add(h, FHE.shr(h, 1)), h);
            f.rawS[k] = FHE.add(f.flatS, dieS);
        }
    }

    /// @dev Raw hits when the defender (B) is a tutorial seed whose every hit is weakened by the public `w`.
    ///      Reference `roundBases`: per-round base before the die = flat + surge (round 1) + quick for the faster
    ///      side, then the weakening, clamped at 0 (`b < 0 ? 0 : b`); then the die; then the crit (first striker).
    ///      Clamp without a signed type: max(base, w) - w. B is the first striker exactly when the challenger is not.
    ///      Unweakened bases never wrap (<= 30), so the clamp is exact.
    function _rawHitsWeakB(Frame memory f, Dice memory d, uint8 w) private {
        euint8 quick = FHE.asEuint8(f.quick);
        euint8 surge = FHE.asEuint8(f.surge);
        euint8 baseF0 = FHE.sum(_list6(f.flatF, quick, surge, surge, surge, surge));
        euint8 baseF1 = FHE.add(f.flatF, quick);
        euint8 wF0 = FHE.select(f.aFirst, baseF0, _cut(baseF0, w));
        euint8 wF1 = FHE.select(f.aFirst, baseF1, _cut(baseF1, w));
        euint8 wS = FHE.select(f.aFirst, _cut(f.flatS, w), f.flatS);
        for (uint256 k = 0; k < 3; k++) {
            euint8 dieF = FHE.select(f.aFirst, d.hit[2 * k], d.hit[2 * k + 1]);
            euint8 dieS = FHE.select(f.aFirst, d.hit[2 * k + 1], d.hit[2 * k]);
            euint8 h = FHE.add(k == 0 ? wF0 : wF1, dieF);
            f.crit[k] = FHE.lt(d.crit[k], f.diff);
            f.rawF[k] = FHE.select(f.crit[k], FHE.add(h, FHE.shr(h, 1)), h);
            f.rawS[k] = FHE.add(wS, dieS);
        }
    }

    /// @dev max(x, w) - w: x - w clamped at 0.
    function _cut(euint8 x, uint8 w) private returns (euint8) {
        return FHE.sub(FHE.max(x, w), w);
    }

    /// @dev Strike order F1, S1, F2, S2, F3, S3 with cumulative damage. A strike happens only while both sides
    ///      stand, so after a faint every later hit is 0 and the damage totals freeze.
    function _chain(Frame memory f, Result memory r) private {
        // round 1
        euint8 toS = f.rawF[0];
        ebool aliveS = FHE.lt(toS, f.hpS);
        f.sStrikes[0] = aliveS;
        euint8 hS = FHE.select(aliveS, f.rawS[0], f.zero);
        euint8 toF = hS;
        ebool aliveF = FHE.lt(toF, f.hpF);
        r.hits[0] = f.rawF[0];
        r.hits[1] = hS;
        f.dmgF[0] = toF;
        f.dmgS[0] = toS;
        f.aliveF[0] = aliveF;
        f.aliveS[0] = aliveS;
        // rounds 2 and 3
        for (uint256 k = 1; k < 3; k++) {
            ebool both = FHE.and(aliveS, aliveF);
            f.bothAlive[k - 1] = both;
            euint8 hF = FHE.select(both, f.rawF[k], f.zero);
            toS = FHE.add(toS, hF);
            aliveS = FHE.lt(toS, f.hpS);
            f.sStrikes[k] = FHE.and(aliveS, aliveF);
            hS = FHE.select(f.sStrikes[k], f.rawS[k], f.zero);
            toF = FHE.add(toF, hS);
            aliveF = FHE.lt(toF, f.hpF);
            r.hits[2 * k] = hF;
            r.hits[2 * k + 1] = hS;
            f.dmgF[k] = toF;
            f.dmgS[k] = toS;
            f.aliveF[k] = aliveF;
            f.aliveS[k] = aliveS;
        }
        r.dmgToFirst = toF;
        r.dmgToSecond = toS;
    }

    /// @dev A wins iff hpA - dmgToA > hpB - dmgToB, i.e. hpA + dmgByA > hpB + dmgByB (no subtraction, no wrap);
    ///      a tie goes to the defender. In the F/S frame: F wins iff hpF + dmgToS + [F is defender] > hpS + dmgToF.
    ///      A faint is covered by the same comparison because the damage totals freeze after it.
    function _winner(Frame memory f, Result memory r, ebool validA, ebool validB) private {
        euint8 xF = FHE.sum(_list3(f.hpF, f.dmgS[2], FHE.asEuint8(FHE.not(f.aFirst))));
        euint8 xS = FHE.add(f.hpS, f.dmgF[2]);
        ebool fWins = FHE.gt(xF, xS);
        ebool aWins = FHE.not(FHE.xor(f.aFirst, fWins));
        r.challengerWins = FHE.and(validA, FHE.or(aWins, FHE.not(validB)));
        r.aFirst = f.aFirst;
    }

    function _view(
        Frame memory f,
        Result memory r,
        Sealed memory a,
        Sealed memory b,
        Dice memory d,
        ebool aBeatsB,
        ebool bBeatsA
    ) private {
        r.shared = _sharedView(r.hits, _flags(f));
        (euint8 barsA, euint8 barsB) = _barsView(f, a, b);

        // "Attuned!" = attunement AND that side's coin; challenger also sees its element effectiveness
        euint8 shownA = FHE.and(FHE.asEuint8(a.attuned), d.coin[0]);
        euint8 shownB = FHE.and(FHE.asEuint8(b.attuned), d.coin[1]);
        euint8 weak = FHE.asEuint8(bBeatsA);
        euint8 extraA = FHE.sum(_list7(FHE.asEuint8(aBeatsB), weak, weak, shownA, shownA, shownA, shownA));
        r.ownA = FHE.or(FHE.asEuint16(barsA), FHE.shl(FHE.asEuint16(extraA), 6));
        r.ownB = FHE.or(barsB, FHE.shl(shownB, 6));
    }

    /// @dev Shared flags: first striker, surge, crit per round (only for strikes that happened), strike count.
    ///      Strike count = 1 (F r1 always strikes) + S r1 + F r2 + S r2 + F r3 + S r3, weight 32 (bits 5-7):
    ///      the 5 bits are summed once and that sum is repeated 32 times in the flags sum (no shift).
    function _flags(Frame memory f) private returns (euint8) {
        euint8 c0 = FHE.asEuint8(f.crit[0]);
        euint8 c1 = FHE.asEuint8(FHE.and(f.crit[1], f.bothAlive[0]));
        euint8 c2 = FHE.asEuint8(FHE.and(f.crit[2], f.bothAlive[1]));
        euint8 sg = FHE.asEuint8(f.surge);
        euint8[] memory sb = new euint8[](5);
        sb[0] = FHE.asEuint8(f.sStrikes[0]);
        sb[1] = FHE.asEuint8(f.bothAlive[0]);
        sb[2] = FHE.asEuint8(f.sStrikes[1]);
        sb[3] = FHE.asEuint8(f.bothAlive[1]);
        sb[4] = FHE.asEuint8(f.sStrikes[2]);
        euint8 extraStrikes = FHE.sum(sb);
        euint8[] memory t = new euint8[](64);
        t[0] = FHE.asEuint8(f.aFirst);
        t[1] = sg;
        t[2] = sg;
        for (uint256 i = 3; i < 7; i++) t[i] = c0;
        for (uint256 i = 7; i < 15; i++) t[i] = c1;
        for (uint256 i = 15; i < 31; i++) t[i] = c2;
        for (uint256 i = 31; i < 63; i++) t[i] = extraStrikes;
        t[63] = FHE.asEuint8(32); // the first striker's round-1 strike always happens
        return FHE.sum(t);
    }

    /// @dev Shared view: the exact hits at bytes 0..5 and the flags one bit further (bit 49), then one `>> 1`
    ///      turns every hit byte into its bucket (hit >> 1) and moves the flags to byte 6; the mask clears the low
    ///      bit of the next hit that the shift moved into bit 7 of each bucket byte.
    function _sharedView(euint8[6] memory hits, euint8 flags) private returns (euint64) {
        euint64[] memory sv = new euint64[](7);
        sv[0] = FHE.asEuint64(hits[0]);
        for (uint256 k = 1; k < 6; k++) sv[k] = FHE.shl(FHE.asEuint64(hits[k]), uint8(8 * k));
        sv[6] = FHE.shl(FHE.asEuint64(flags), 49);
        return FHE.and(FHE.shr(FHE.sum(sv), 1), 0x00FF7F7F7F7F7F7F);
    }

    /// @dev Own bars, computed in the F/S frame then mapped back to A/B.
    function _barsView(Frame memory f, Sealed memory a, Sealed memory b) private returns (euint8 barsA, euint8 barsB) {
        euint8 halfF = FHE.select(f.aFirst, a.dmgHalf, b.dmgHalf);
        euint8 halfS = FHE.select(f.aFirst, b.dmgHalf, a.dmgHalf);
        euint8 quarterF = FHE.select(f.aFirst, a.dmgQuarter, b.dmgQuarter);
        euint8 quarterS = FHE.select(f.aFirst, b.dmgQuarter, a.dmgQuarter);
        euint8 barsF = _bars(f.dmgF, f.aliveF, halfF, quarterF);
        euint8 barsS = _bars(f.dmgS, f.aliveS, halfS, quarterS);
        barsA = FHE.select(f.aFirst, barsF, barsS);
        barsB = FHE.select(f.aFirst, barsS, barsF);
    }

    /// @dev Bar per round = [dmg < hp - hp/2] + [dmg < hp - hp/4] + [standing]; packed 2 bits per round.
    function _bars(
        euint8[3] memory dmg,
        ebool[3] memory alive,
        euint8 half,
        euint8 quarter
    ) private returns (euint8) {
        euint8[] memory t = new euint8[](63);
        uint256 n = 0;
        for (uint256 k = 0; k < 3; k++) {
            euint8 b1 = FHE.asEuint8(FHE.lt(dmg[k], half));
            euint8 b2 = FHE.asEuint8(FHE.lt(dmg[k], quarter));
            euint8 b3 = FHE.asEuint8(alive[k]);
            uint256 w = 1 << (2 * k); // weight 1, 4, 16
            for (uint256 i = 0; i < w; i++) {
                t[n++] = b1;
                t[n++] = b2;
                t[n++] = b3;
            }
        }
        return FHE.sum(t);
    }

    // ------------------------------------------------------------------------------------------------------
    // Small array builders for FHE.sum
    // ------------------------------------------------------------------------------------------------------

    function _list3(euint8 x0, euint8 x1, euint8 x2) private pure returns (euint8[] memory t) {
        t = new euint8[](3);
        t[0] = x0;
        t[1] = x1;
        t[2] = x2;
    }

    function _list4(euint8 x0, euint8 x1, euint8 x2, euint8 x3) private pure returns (euint8[] memory t) {
        t = new euint8[](4);
        t[0] = x0;
        t[1] = x1;
        t[2] = x2;
        t[3] = x3;
    }

    function _list5(euint8 x0, euint8 x1, euint8 x2, euint8 x3, euint8 x4) private pure returns (euint8[] memory t) {
        t = new euint8[](5);
        t[0] = x0;
        t[1] = x1;
        t[2] = x2;
        t[3] = x3;
        t[4] = x4;
    }

    function _list6(
        euint8 x0,
        euint8 x1,
        euint8 x2,
        euint8 x3,
        euint8 x4,
        euint8 x5
    ) private pure returns (euint8[] memory t) {
        t = new euint8[](6);
        t[0] = x0;
        t[1] = x1;
        t[2] = x2;
        t[3] = x3;
        t[4] = x4;
        t[5] = x5;
    }

    function _list7(
        euint8 x0,
        euint8 x1,
        euint8 x2,
        euint8 x3,
        euint8 x4,
        euint8 x5,
        euint8 x6
    ) private pure returns (euint8[] memory t) {
        t = new euint8[](7);
        t[0] = x0;
        t[1] = x1;
        t[2] = x2;
        t[3] = x3;
        t[4] = x4;
        t[5] = x5;
        t[6] = x6;
    }
}
