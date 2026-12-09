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
| `seal` | 1,922,980 | 349,964 | 1,858,442 | 4,411,400 | 9.6% | 7.0% | 11.1% |
| `seal` (evolved creature) | 1,983,176 | 373,964 | 1,992,247 | 4,677,525 | 9.9% | 7.5% | 11.9% |
| `battleOneTx` (plan A) | 8,418,602 | 2,310,860 | 6,308,743 | 15,727,084 | 42.1% | 46.2% | 37.6% |
| `battleOneTx` + evolve (plan A) | 8,528,800 | 2,334,860 | 6,617,998 | 16,236,683 | 42.6% | 46.7% | 39.4% |
| `battleSealed` (plan B, 2nd tx) | 6,495,622 | 1,960,896 | 4,548,777 | 11,388,048 | 32.5% | 39.2% | 27.1% |

Plan B total over its two transactions: `seal` + `battleSealed` = 8,418,602 HCU (depth per transaction 349,964 and 1,960,896).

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
| fight | shared view: 6 hit buckets + packed flags | 14 | 390,160 |
| fight | own HP bars, both sides | 38 | 1,356,576 |
| fight | "Attuned!" + challenger effectiveness | 7 | 153,028 |
| **total** | | **206** | **8,418,602** |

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
| `BattleLib` (linked library) | 12,295 bytes | 24,576 bytes |
| `BattleHarness` | 11,511 bytes | 24,576 bytes |
