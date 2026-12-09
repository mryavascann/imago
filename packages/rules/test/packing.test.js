// Packed handles: every packed layout round-trips (random values, including the wrapped bytes of invalid inputs),
// the engine's packedView equals packing its decoded privateView, viewFor reads the packed cleartexts, and the
// minted-rival table is valid and varied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  battle, viewFor, VALID_SETUPS, isValidSetup,
  unpackShared, packShared, unpackOwnChallenger, packOwnChallenger, unpackOwnDefender, packOwnDefender,
  packView, unpackView, unpackSetup, packSetup, unpackDice, packDice, diceList,
  decodeEvolutionCode, evolutionCode, MINTED_RIVAL_SETUPS, mintedRivalSide, SEED_KINDS, publishedBattleInput,
} from '../src/index.js';
import { seededRng } from './helpers/reference.js';

const rnd = seededRng(Number(process.env.PACK_SEED ?? 20261211));
const int = (n) => Math.floor(rnd() * n);
const N = 2000;

test('shared view: random hit buckets (0..127) and flags (0..255) round-trip; layout byte k / byte 6', () => {
  for (let t = 0; t < N; t++) {
    const v = { hitView: Array.from({ length: 6 }, () => int(128)), flags: int(256) };
    const p = packShared(v);
    assert.ok(p < 2n ** 56n);
    assert.deepEqual(unpackShared(p), v);
    assert.deepEqual(unpackShared(p.toString()), v, 'decimal string');
    assert.deepEqual(unpackShared('0x' + p.toString(16)), v, 'hex string');
  }
  assert.equal(packShared({ hitView: [1, 2, 3, 4, 5, 6], flags: 0xab }), 0xab060504030201n);
});

test('own views: challenger (bars 6 bits, extra 3 bits) and defender (bars 6 bits, Attuned! 1 bit) round-trip', () => {
  for (let barsA = 0; barsA < 64; barsA++) {
    for (let extraA = 0; extraA < 8; extraA++) {
      const x = packOwnChallenger({ barsA, extraA });
      assert.ok(x < 512);
      assert.deepEqual(unpackOwnChallenger(x), { barsA, extraA });
      assert.deepEqual(unpackOwnChallenger(BigInt(x)), { barsA, extraA });
    }
    for (const attunedShownB of [0, 1]) {
      const y = packOwnDefender({ barsB: barsA, attunedShownB });
      assert.ok(y < 128);
      assert.deepEqual(unpackOwnDefender(y), { barsB: barsA, attunedShownB });
    }
  }
  assert.equal(packOwnChallenger({ barsA: 0b110111, extraA: 0b101 }), 0b101110111);
  assert.equal(packOwnDefender({ barsB: 0b001011, attunedShownB: 1 }), 0b1001011);
});

test('setup: five random bytes round-trip (wrapped invalid inputs too); layout byte k', () => {
  for (let t = 0; t < N; t++) {
    const s = Array.from({ length: 5 }, () => int(256));
    assert.deepEqual(unpackSetup(packSetup(s)), s);
  }
  assert.equal(packSetup([1, 2, 3, 4, 5]), 0x0504030201n);
  assert.deepEqual(unpackSetup(0x0504030201n), [1, 2, 3, 4, 5]);
});

test('dice: random dice round-trip; layout hits 2 bits, crits 4 bits from bit 12, coins bits 24 and 25', () => {
  for (let t = 0; t < N; t++) {
    const d = {
      hits: Array.from({ length: 6 }, () => int(4)),
      crits: Array.from({ length: 3 }, () => int(16)),
      coins: [int(2), int(2)],
    };
    const x = packDice(d);
    assert.ok(x < 2 ** 26);
    assert.deepEqual(unpackDice(x), d);
    assert.deepEqual(unpackDice(BigInt(x)), d);
    assert.deepEqual(diceList(x), [...d.hits, ...d.crits, ...d.coins]);
  }
  assert.equal(packDice({ hits: [3, 0, 0, 0, 0, 1], crits: [15, 0, 1], coins: [0, 1] }), 3 + (1 << 10) + (15 << 12) + (1 << 20) + (1 << 25));
});

test('evolution code: element + 4 [element right] + 8 [Radiant], for every nature and guess', () => {
  for (let element = 0; element < 4; element++) for (let affinity = 0; affinity < 4; affinity++) {
    for (let ge = 0; ge < 4; ge++) for (let ga = 0; ga < 4; ga++) {
      const code = evolutionCode({ element, affinity }, ge, ga);
      const d = decodeEvolutionCode(code);
      assert.equal(d.element, element);
      assert.equal(d.elementRight, ge === element);
      assert.equal(d.radiant, ge === element && ga === affinity);
      assert.equal(d.class, ge !== element ? 'scarred' : ga === affinity ? 'radiant' : 'plain');
      assert.ok(d.class === 'scarred' ? code < 4 : d.class === 'plain' ? code >= 4 && code < 8 : code >= 12);
    }
  }
});

test('engine packedView = packView(privateView); unpackView and viewFor read the packed cleartexts', () => {
  const CLASSES = ['none', 'radiant', 'plain', 'scarred'];
  for (let t = 0; t < 500; t++) {
    const side = () => {
      const affinity = int(4);
      return { setup: [...VALID_SETUPS[int(VALID_SETUPS.length)]], focus: int(4), element: int(4), affinity, evolution: CLASSES[int(4)] };
    };
    const invalid = t % 10 === 0;
    const challenger = invalid ? { ...side(), setup: [200, 72, int(9), 0] } : side();
    const r = battle({
      challenger,
      defender: side(),
      arena: int(4),
      dice: { hits: Array.from({ length: 6 }, () => int(4)), crits: Array.from({ length: 3 }, () => int(16)), coins: [int(2), int(2)] },
    });
    assert.deepEqual(r.packedView, packView(r.privateView));
    assert.deepEqual(unpackView(r.packedView), r.privateView);
    const challengerHandles = { shared: r.packedView.shared, ownChallenger: r.packedView.ownChallenger };
    const defenderHandles = { shared: r.packedView.shared, ownDefender: r.packedView.ownDefender };
    assert.deepEqual(viewFor(challengerHandles, 'challenger'), viewFor(r.privateView, 'challenger'));
    assert.deepEqual(viewFor(defenderHandles, 'defender'), viewFor(r.privateView, 'defender'));
  }
});

test('minted-rival table: 8 valid, distinct setups; side has no weakening; seed kind 4 publishes without weakening', () => {
  assert.equal(MINTED_RIVAL_SETUPS.length, 8);
  assert.equal(new Set(MINTED_RIVAL_SETUPS.map((s) => s.join('-'))).size, 8);
  const valid = new Set(VALID_SETUPS.map((s) => s.join('-')));
  for (const s of MINTED_RIVAL_SETUPS) {
    assert.ok(valid.has(s.join('-')), `${s} valid`);
    for (let focus = 0; focus < 4; focus++) assert.ok(isValidSetup(s, focus));
  }
  assert.deepEqual(MINTED_RIVAL_SETUPS.map((s) => s.join('-')), ['1-6-1-8', '2-6-0-8', '4-4-4-4', '5-3-4-4', '6-0-6-4', '3-5-2-6', '2-4-2-8', '4-6-2-4']);
  const side = mintedRivalSide({ index: 5, element: 2, affinity: 3, focus: 1 });
  assert.deepEqual(side, { setup: [3, 5, 2, 6], focus: 1, element: 2, affinity: 3, evolution: 'none' });
  assert.throws(() => mintedRivalSide({ index: 8, element: 0, affinity: 0, focus: 0 }));
  const input = publishedBattleInput({
    arena: 1,
    challenger: { nature: { element: 0, affinity: 1 }, setup: [4, 4, 4, 4, 1], evolution: 'none' },
    defender: { nature: { element: 2, affinity: 3 }, setup: [3, 5, 2, 6, 1], evolution: 'none', seedKind: SEED_KINDS.minted },
    dice: [0, 1, 2, 3, 0, 1, 5, 6, 7, 1, 0],
  });
  assert.deepEqual(input.defender, side);
});
