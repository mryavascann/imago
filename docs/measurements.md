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
| `hatch` | 46,000 | 23,000 | 214,909 | 319,307 | 0.2% | 0.5% | 1.3% |
| `seal` | 2,098,012 | 434,964 | 1,847,982 | 4,442,244 | 10.5% | 8.7% | 11.0% |
| `seal` (evolved creature) | 2,262,210 | 458,964 | 2,026,849 | 4,919,637 | 11.3% | 9.2% | 12.1% |
| `battleOneTx` (plan A) | 9,272,014 | 2,470,792 | 6,045,794 | 16,786,790 | 46.4% | 49.4% | 36.0% |
| `battleOneTx` + evolve (plan A) | 9,698,276 | 2,698,826 | 6,413,211 | 17,475,452 | 48.5% | 54.0% | 38.2% |
| `battleSealed` (plan B, 2nd tx) | 7,174,002 | 2,035,828 | 4,292,387 | 12,293,576 | 35.9% | 40.7% | 25.6% |

M2 values of the same rows (before packing, 2026-12-09): `hatch` 601,000 HCU / 835,312 gas; `seal` 1,922,980 / 1,858,502; `battleOneTx` 8,520,694 / 6,522,186; `battleOneTx` + evolve 8,630,892 / 6,831,454; `battleSealed` 6,597,714 / 4,762,221.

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
| prepare | attunement bit + boosted stat index (`select`) + 4 per-stat bonus bits | 11 | 330,160 |
| prepare | effective Power (+7) and Speed | 3 | 181,832 |
| prepare | armor table T (8 threshold bits, one `sum`) | 19 | 634,188 |
| prepare | HP (diminishing returns, attunement) | 3 | 174,932 |
| prepare | bar thresholds (hp − hp/2, hp − hp/4) | 4 | 246,000 |
| fight | element relation (one `sub`) + arena bits + per-hit flat part, both sides (`euint16` mul) | 25 | 1,032,156 |
| fight | speed: order, difference, surge, +1 bits | 6 | 364,000 |
| fight | first/second striker frame (flat, HP) | 4 | 220,000 |
| fight | 6 raw hits (dice into frame, bonuses, crit) | 26 | 1,568,764 |
| fight | strike chain: faint checks, zeroing, cumulative damage | 19 | 1,081,000 |
| fight | winner (tie to defender) + validity | 10 | 308,938 |
| fight | flags byte (first striker, surge, crits, strike count) | 15 | 300,252 |
| fight | shared view handle: 6 hits + flags into one `euint64`, one `>> 1`, one mask | 16 | 411,224 |
| fight | own HP bars, both sides | 38 | 1,356,576 |
| fight | "Attuned!" + effectiveness; own view handles (`euint16`, `euint8`) | 13 | 278,092 |
| **total** | | **235** | **9,272,014** |

Evolution in the battle transaction adds 426,262 HCU (evolution code: 2 `eq`, `and`, 13-term `sum`; Radiant / element-right / not-Radiant terms derived from the code in prepare).

### ACL grants and contract size

| | handles granted | ACL calls |
|---|---|---|
| `hatch` | 2 (`allowThis`) | 2 |
| `seal` | 8 (9 when evolved) | 8 (9) |
| `battleOneTx` | 12: winner 1, shared view 1, own views 2, challenger sealed record 8 | 17 |
| `battleOneTx` + evolve | 14 (+ hit bonus, evolution code) | 19 |
| `battleSealed` | 4: winner 1, shared view 1, own views 2 | 9 |

Winner: `allowThis` + `makePubliclyDecryptable`. Shared view: `allowThis` + both owners. Own view: `allowThis` + own owner.

| contract | deployed bytecode | limit |
|---|---|---|
| `BattleLib` (linked library) | 16,271 bytes (M2: 13,967) | 24,576 bytes |
| `BattleHarness` | 11,325 bytes | 24,576 bytes |

M3 deployable units (assert: each < 90% of 24,576 bytes, `Game.hcu.ts`):

| unit | deployed bytecode | % of 24,576 | M2 | linked to |
|---|---|---|---|---|
| `ImagoGame` | 12,352 bytes | 50.3% | 12,727 | `CareerLib`, `ExitLib` |
| `CareerLib` (linked library) | 18,148 bytes | 73.8% | 18,013 | `BattleLib`, `ExitLib` |
| `ExitLib` (linked library) | 8,313 bytes | 33.8% | 8,161 | — |
| `BattleLib` (linked library) | 16,271 bytes | 66.2% | 13,967 | — |

Packing alternatives priced with the plugin's HCULimit v0.5.0 table (the chosen ones are also the measured rows above) (cast 32 HCU, scalar `shl` 32,000–34,000, `sum` by input count): dice cast + `shl` + one `euint32` `sum` = 484,352 HCU and 22 operations (one random `euint32` split by `shr`/`and`: about 654,000 HCU and 32 operations); setup as five bytes in one `euint64` = 275,160 HCU (4-bit fields in an `euint32`: 244,160); shared view with the single `>> 1` and mask = 411,224 HCU (6 × `>> 1` per hit, then pack: 535,224); minted-rival setup table lookup = 7 `select` on trivially encrypted `euint64` entries (385,256 HCU) + 3 `randEbool` (57,000; `randEuint8(8)` + 3 bit extractions: 281,000).

## Game contract cost (local mock, HCULimit v0.5.0 prices)

Date: 2026-12-09 (M3: packed handles, contract-minted first-game rivals). Source: `contracts/test/Game.hcu.ts` (contracts `contracts/contracts/ImagoGame.sol`, `CareerLib.sol`, `ExitLib.sol`, `BattleLib.sol`).

```sh
cd contracts
npx hardhat test mocha test/Game.hcu.ts
```

Sepolia total estimate = execution gas (mock − mirror) + 105,000 × (new game slots + new ACL slots). Asserted in the test: every player-facing row ≤ 14,000,000; every row < 75% of 20M HCU, 5M depth and 2^24 execution gas. Target 12,000,000: met by every row.

| function | HCU total | HCU depth | gas (mock) | exec gas (mock − mirror) | new slots: game / ACL | Sepolia total est. | % of 20M HCU | % of 5M depth | % of 2^24 exec |
|---|---|---|---|---|---|---|---|---|---|
| `hatchSeed` | 2,419,172 | 457,964 | 5,220,134 | 2,331,772 | 14 / 12 | 5,061,772 | 12.1% | 9.2% | 13.9% |
| `hatch` (free) | 46,000 | 23,000 | 432,974 | 365,576 | 8 / 2 | 1,415,576 | 0.2% | 0.5% | 2.2% |
| `battle` (first battle) | 10,031,526 | 2,470,792 | 19,585,205 | 6,767,017 | 16 / 20 | 10,547,017 | 50.2% | 49.4% | 40.3% |
| `battle` + settle previous | 10,031,526 | 2,470,792 | 19,689,071 | 6,791,301 | 4 / 20 | 9,311,301 | 50.2% | 49.4% | 40.5% |
| `battle` + evolve + settle previous | 10,457,788 | 2,698,826 | 20,362,032 | 7,282,233 | 10 / 23 | 10,747,233 | 52.3% | 54.0% | 43.4% |
| `battle` (evolved) + settle previous evolution | 10,195,724 | 2,494,792 | 19,878,585 | 6,958,795 | 4 / 21 | 9,583,795 | 51.0% | 49.9% | 41.5% |
| `settle` (6th battle) + retirement | 0 | 0 | 586,233 | 586,233 | 0 / 8 | 1,426,233 | 0.0% | 0.0% | 3.5% |
| `popSeed` | 0 | 0 | 426,291 | 426,291 | 0 / 3 | 741,291 | 0.0% | 0.0% | 2.5% |
| `revealDice` | 0 | 0 | 91,488 | 91,488 | 0 / 1 | 196,488 | 0.0% | 0.0% | 0.5% |
| `retire` (timeout, 1 battle) | 0 | 0 | 176,777 | 176,777 | 0 / 3 | 491,777 | 0.0% | 0.0% | 1.1% |
| `rematch` | 0 | 0 | 70,230 | 70,230 | 0 / 0 | 70,230 | 0.0% | 0.0% | 0.4% |
| `hatchSeedKind` (first-game stock) | 2,419,172 | 457,964 | 5,268,334 | 2,379,990 | 17 / 12 | 5,424,990 | 12.1% | 9.2% | 14.2% |
| `hatch` (first game, + 2 tutorial seeds) | 320,064 | 91,032 | 1,594,593 | 989,027 | 21 / 8 | 4,034,027 | 1.6% | 1.8% | 5.9% |
| `battle` vs tutorial seed 1 (first battle) | 13,347,802 | 2,820,824 | 23,476,134 | 7,855,343 | 15 / 17 | 11,215,343 | 66.7% | 56.4% | 46.8% |
| `battle` vs tutorial seed 2 + settle previous | 13,347,802 | 2,820,824 | 23,182,614 | 7,939,894 | 5 / 17 | 10,249,894 | 66.7% | 56.4% | 47.3% |
| `battle` vs stock seed + settle previous | 10,031,526 | 2,470,792 | 19,677,129 | 6,819,132 | 5 / 20 | 9,444,132 | 50.2% | 49.4% | 40.6% |
| `battle` 6 + end-of-life guesses + settle previous | 10,293,590 | 2,470,792 | 20,100,868 | 7,001,298 | 6 / 22 | 9,941,298 | 51.5% | 49.4% | 41.7% |
| `settle` (6th, first game): auto-evolution + retirement + 6 rivals + 6 dice | 0 | 0 | 1,530,173 | 1,530,173 | 0 / 32 | 4,890,173 | 0.0% | 0.0% | 9.1% |
| `publish` (first game: 7 creatures + 6 battles, 32 handles, one request) | 0 | 0 | 529,897 | 529,897 | 0 / 0 | 529,897 | 0.0% | 0.0% | 3.2% |
| stock empty: `battle` vs tutorial seed 2 + settle previous + mint next rival | 13,347,802 | 2,820,824 | 23,384,612 | 7,982,705 | 7 / 17 | 10,502,705 | 66.7% | 56.4% | 47.6% |
| stock empty: `battle` vs minted rival (drawn in this tx) + mint next rival + settle previous | 12,810,954 | 2,523,792 | 24,951,541 | 8,274,297 | 10 / 20 | 11,424,297 | 64.1% | 50.5% | 49.3% |
| stock empty: `battle` 6 vs minted rival + end-of-life guesses + settle previous | 13,073,018 | 2,523,792 | 25,213,048 | 8,413,604 | 9 / 22 | 11,668,604 | 65.4% | 50.5% | 50.1% |
| stock empty: `settle` (6th, first game): retirement + 6 rivals + 6 dice | 0 | 0 | 1,530,173 | 1,530,173 | 0 / 32 | 4,890,173 | 0.0% | 0.0% | 9.1% |
| stock empty: `publish` (7 creatures + 6 battles, 32 handles, one request) | 0 | 0 | 529,945 | 529,945 | 0 / 0 | 529,945 | 0.0% | 0.0% | 3.2% |

M2 → M3, Sepolia total estimate (same formula; M2 numbers from the M2 table of this file, 2026-12-09):

| transaction | M2 HCU | M2 exec gas | M2 slots game / ACL | M2 total est. | M3 total est. |
|---|---|---|---|---|---|
| `hatch` (free) | 601,000 | 985,750 | 17 / 11 | 3,925,750 | 1,415,576 |
| `battle` (first battle) | 8,520,694 | 7,490,519 | 42 / 56 | 17,780,519 | 10,547,017 |
| `battle` + settle previous | 8,520,694 | 7,514,769 | 30 / 56 | 16,544,769 | 9,311,301 |
| `battle` + evolve + settle previous | 8,630,892 | 8,006,916 | 38 / 62 | 18,506,916 | 10,747,233 |
| `battle` (evolved) + settle previous evolution | 8,580,890 | 7,639,727 | 30 / 57 | 16,774,727 | 9,583,795 |
| `settle` (6th battle) + retirement | 0 | 1,371,027 | 0 / 31 | 4,626,027 | 1,426,233 |
| `hatch` (first game) | 6,354,992 | 5,813,792 | 72 / 54 | 19,043,792 | 4,034,027 |
| `battle` vs tutorial seed 1 | 9,374,894 | 7,386,632 | 41 / 47 | 16,626,632 | 11,215,343 |
| `battle` vs tutorial seed 2 + settle previous | 9,374,894 | 7,471,147 | 31 / 47 | 15,661,147 | 10,249,894 |
| `battle` vs stock seed + settle previous | 8,520,694 | 7,541,430 | 31 / 56 | 16,676,430 | 9,444,132 |
| `battle` 6 + end-of-life guesses + settle previous | 8,570,696 | 7,774,101 | 34 / 61 | 17,749,101 | 9,941,298 |
| `settle` (6th, first game) | 0 | 4,966,404 | 0 / 132 | 18,826,404 | 4,890,173 |
| `publish` (one first game) | 0 | 483,101 + 714,138 (2 calls; 3 on Sepolia at ≤ 50 handles) | 0 / 0 | 1,197,239 | 529,897 (1 call, 32 handles) |
| `hatchSeed` | 2,523,980 | 2,963,432 | 27 / 25 | 8,423,432 | 5,061,772 |

Handles made public by the final first-game `settle`: M2 140 (132 new ACL slots), M3 32 (element + affinity of 7 creatures, 6 setups, 6 rival setups, 6 dice; 32 new ACL slots).

Tutorial-seed and minted-rival battles: +3,316,276 HCU (tutorial) / +2,779,428 (minted, incl. the draws) over a stock battle; their sealed record is prepared in the battle (no stored record), the tutorial one weakened.

Measurement setup:

- HCU: `fhevm.computeTransactionHCU(txHash)`; the test asserts these exact numbers.
- Gas (mock − mirror): mock gas minus the gas of the calls to the cleartext mirror (`callTracer`). `Battle.hcu.ts` shows this equals the gas with the mirror stubbed out within 0.02 M.
- New slots: storage slots that go from zero to non-zero (`prestateTracer`, diff mode), in the game contract and in the ACL contract. The mock's cleartext store is not counted.
- Scenario: seeds sealed with an invalid setup, so the challenger wins every battle and evolves at battle 3; `settle` of battle 6 retires the creature (2 nature handles + 6 setup handles made public).
- First-game scenario (production contract): four stock seeds sealed invalid (battles 3-6 won, no flee), no evolution; battle 6 carries the end-of-life guesses; `settle` of battle 6 applies the automatic evolution, retires the creature and its 6 rivals and opens the dice of the 6 battles.
- Stock-empty scenario (production contract, on-chain draws, random results): battles 3-6 against rivals minted by the contract.
