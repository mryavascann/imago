# Measurements

## Battle cost (local mock, HCULimit v0.5.0 prices)

Date: 2026-12-09. Source: `contracts/test/Battle.hcu.ts` (contracts `contracts/contracts/BattleLib.sol`, `contracts/contracts/test/BattleHarness.sol`).

Command (from the repository root):

```sh
cd contracts
npx hardhat test mocha test/Battle.hcu.ts
```

Tool versions: Hardhat 3.24.0 · `@fhevm/hardhat-plugin-v3` 0.14.0 · `@fhevm/host-contracts-cleartext` 0.14.0 (HCULimit v0.5.0) · `@fhevm/solidity` 0.14.9-2 · `@fhevm/sdk` 0.14.8 · solc 0.8.27 (optimizer 800 runs, EVM cancun) · Node 24.19.0.

Limits per transaction: 20,000,000 HCU total and 5,000,000 HCU sequential depth (protocol); 15,000,000 / 4,500,000 (project budget); 16,777,216 gas (EIP-7825 cap, `osaka`).

| function | HCU total | HCU depth | gas (production executor path) | gas (mock, incl. cleartext mirror) | % of 20M HCU | % of 5M depth | % of 16.78M gas |
|---|---|---|---|---|---|---|---|
| `hatch` | 601,000 | 138,000 | 835,312 | 1,316,957 | 3.0% | 2.8% | 5.0% |
| `seal` | 1,922,980 | 349,964 | 1,858,502 | 4,411,400 | 9.6% | 7.0% | 11.1% |
| `seal` (evolved creature) | 1,983,176 | 373,964 | 1,992,259 | 4,677,549 | 9.9% | 7.5% | 11.9% |
| `battleOneTx` (plan A) | 8,520,694 | 2,310,860 | 6,522,186 | 16,251,555 | 42.6% | 46.2% | 38.9% |
| `battleOneTx` + evolve (plan A) | 8,630,892 | 2,334,860 | 6,831,454 | 16,800,934 | 43.2% | 46.7% | 40.7% |
| `battleSealed` (plan B, 2nd tx) | 6,597,714 | 1,960,896 | 4,762,221 | 11,972,214 | 33.0% | 39.2% | 28.4% |

Plan B total over its two transactions: `seal` + `battleSealed` = 8,520,694 HCU (depth per transaction 349,964 and 1,960,896).

Measurement setup:

- HCU total and depth: `fhevm.computeTransactionHCU(txHash)` on the executor events of each receipt.
- Gas (production executor path): the same scenario on an `osaka` chain with the cleartext mirror contract (`CleartextArithmetic`, mock only) replaced by empty code, so every FHE call runs the executor, `HCULimit` and `ACL` contracts only. Cross-check: mock gas minus the gas of the mirror calls taken from a `callTracer` trace agrees within 0.02 M gas on every row.
- Gas (mock): `prague` chain (no per-transaction cap), cleartext mirror active. The mock gas varies by about ±0.3 M between runs.
- Inputs: setup 8-0-8-0 with Speed focus; defender evolved; `battleOneTx` + evolve evolves the challenger in the same transaction. FHE operations are data-oblivious: only the public branches (evolved creature, evolve flag) change the HCU. Fresh creature ids: storage writes are cold.

### `battleOneTx` per step

Operation counts per step, priced with the plugin's HCULimit v0.5.0 table; the sums equal the measured totals (asserted in the test).

| part | step | ops | HCU |
|---|---|---|---|
| dice | 11 dice: 6 × `randEuint8(4)`, 3 × `randEuint8(16)`, 2 × `randEuint8(2)` | 11 | 253,000 |
| prepare | validity (sum, `== 16`, 5 × `lt`, and-tree) | 12 | 530,900 |
| prepare | attunement bit + 4 per-stat bonus bits | 9 | 155,128 |
| prepare | effective Power (+7) and Speed | 3 | 181,832 |
| prepare | armor table T (8 threshold bits, one `sum`) | 19 | 634,188 |
| prepare | HP (diminishing returns, attunement) | 3 | 174,932 |
| prepare | bar thresholds (hp − hp/2, hp − hp/4) | 4 | 246,000 |
| fight | element relation + per-hit flat part, both sides (`euint16` mul) | 20 | 800,124 |
| fight | speed: order, difference, surge, +1 bits | 6 | 364,000 |
| fight | first/second striker frame (flat, HP) | 4 | 220,000 |
| fight | 6 raw hits (dice into frame, bonuses, crit) | 26 | 1,568,764 |
| fight | strike chain: faint checks, zeroing, cumulative damage | 20 | 1,081,032 |
| fight | winner (tie to defender) + validity | 10 | 308,938 |
| fight | shared view: 6 hit buckets + packed flags (incl. strike count, bits 5-7) | 21 | 492,252 |
| fight | own HP bars, both sides | 38 | 1,356,576 |
| fight | "Attuned!" + challenger effectiveness | 7 | 153,028 |
| **total** | | **213** | **8,520,694** |

Evolution in the battle transaction adds 110,198 HCU (class bits + Radiant/Plain/Scarred terms in prepare).

### ACL grants and contract size

| | handles granted | ACL calls |
|---|---|---|
| `hatch` | 11 (`allowThis`) | 11 |
| `seal` | 8 (9 when evolved) | 8 (9) |
| `battleOneTx` | 20: winner 1, shared view 7, private view 4, challenger sealed record 8 | 39 |
| `battleOneTx` + evolve | 23 (+ hit bonus, Radiant, Plain bits) | 42 |
| `battleSealed` | 12: winner 1, shared view 7, private view 4 | 31 |

Winner: `allowThis` + `makePubliclyDecryptable`. Shared view: `allowThis` + both owners. Private view: `allowThis` + own owner.

| contract | deployed bytecode | limit |
|---|---|---|
| `BattleLib` (linked library) | 12,733 bytes | 24,576 bytes |
| `BattleHarness` | 11,511 bytes | 24,576 bytes |
| `ImagoGame` | 22,163 bytes | 24,576 bytes |

Strike count in `flags` (bits 5-7, strikes that happened, 1..6): 5 bool casts, one 5-term `sum`, one trivial encrypt; the flags `sum` grows from 31 to 64 terms (next price bucket). +102,092 HCU on every battle, depth unchanged.

## Game contract cost (local mock, HCULimit v0.5.0 prices)

Date: 2026-12-09. Source: `contracts/test/Game.hcu.ts` (contracts `contracts/contracts/ImagoGame.sol`, `contracts/contracts/BattleLib.sol`).

```sh
cd contracts
npx hardhat test mocha test/Game.hcu.ts
```

| function | HCU total | HCU depth | gas (mock) | gas (mock − mirror) | new slots: game / ACL | % of 20M HCU | % of 5M depth | % of 16.78M gas |
|---|---|---|---|---|---|---|---|---|
| `hatchSeed` | 2,523,980 | 372,964 | 5,666,642 | 2,951,180 | 27 / 25 | 12.6% | 7.5% | 17.6% |
| `hatch` | 601,000 | 138,000 | 1,369,555 | 885,110 | 13 / 11 | 3.0% | 2.8% | 5.3% |
| `battle` (first battle) | 8,520,694 | 2,310,860 | 17,815,548 | 7,453,513 | 41 / 56 | 42.6% | 46.2% | 44.4% |
| `battle` + settle previous | 8,520,694 | 2,310,860 | 17,817,293 | 7,475,158 | 29 / 56 | 42.6% | 46.2% | 44.6% |
| `battle` + evolve + settle previous | 8,630,892 | 2,334,860 | 18,451,797 | 7,968,955 | 37 / 62 | 43.2% | 46.7% | 47.5% |
| `battle` (evolved) + settle previous evolution | 8,580,890 | 2,334,860 | 18,093,752 | 7,623,297 | 30 / 57 | 42.9% | 46.7% | 45.4% |
| `settle` (6th battle) + retirement | 0 | 0 | 1,362,285 | 1,362,285 | 0 / 31 | 0.0% | 0.0% | 8.1% |
| `popSeed` | 0 | 0 | 553,579 | 553,579 | 0 / 7 | 0.0% | 0.0% | 3.3% |
| `revealDice` | 0 | 0 | 423,965 | 423,965 | 0 / 11 | 0.0% | 0.0% | 2.5% |
| `retire` (timeout, 1 battle) | 0 | 0 | 313,418 | 313,418 | 0 / 7 | 0.0% | 0.0% | 1.9% |
| `rematch` | 0 | 0 | 49,772 | 49,772 | 0 / 0 | 0.0% | 0.0% | 0.3% |

Measurement setup:

- HCU: `fhevm.computeTransactionHCU(txHash)`; the test asserts these exact numbers.
- Gas (mock − mirror): mock gas minus the gas of the calls to the cleartext mirror (`callTracer`). `Battle.hcu.ts` shows this equals the gas with the mirror stubbed out within 0.02 M.
- New slots: storage slots that go from zero to non-zero (`prestateTracer`, diff mode), in the game contract and in the ACL contract. The mock's cleartext store is not counted.
- Scenario: seeds sealed with an invalid setup, so the challenger wins every battle and evolves at battle 3; `settle` of battle 6 retires the creature (2 nature handles + 30 setup handles made public; the element was already public since the evolution).
