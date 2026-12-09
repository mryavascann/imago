# Sepolia measurements

## Sepolia round trip (Probe)

Measured on 2026-12-09 (UTC), Node v24.19.0, Windows 11, from `tools/e2e/`. Sepolia runs FHEVM v0.14.
RPC: `https://ethereum-sepolia-rpc.publicnode.com`. Relayer: `https://relayer.testnet.zama.org` (no API key).
Raw data: `docs/measurements/*.json`.

### Contract

| | |
|---|---|
| Probe | [`0x4Ec34729606399012eD057Ccee29C1Ad03761245`](https://sepolia.etherscan.io/address/0x4Ec34729606399012eD057Ccee29C1Ad03761245) |
| Deploy tx | [`0xe238cf8552bd8696d620bda4369d970c89a33721c2d4ebdb31fc22901e555939`](https://sepolia.etherscan.io/tx/0xe238cf8552bd8696d620bda4369d970c89a33721c2d4ebdb31fc22901e555939) (block 12302341) |
| Example `play` | [`0x05cac491caea70b415a937195541a8ae161b6b04410de5a1217f96ce0ce7a176`](https://sepolia.etherscan.io/tx/0x05cac491caea70b415a937195541a8ae161b6b04410de5a1217f96ce0ce7a176) (round 4, alpha SDK) |
| Its `settle` | [`0xfca9dc5a87c48c38c0d2838907d2c6bed12941260b42b32cd28699198dbc6d9b`](https://sepolia.etherscan.io/tx/0xfca9dc5a87c48c38c0d2838907d2c6bed12941260b42b32cd28699198dbc6d9b) |
| Deployer / player | `0x34F7AfcF693e0F28F244fD2F145D2EAB78f74484` |

### SDK versions

| Line | Package | `@fhevm/sdk` | Rounds run | Rounds ok |
|---|---|---|---|---|
| stable | `@zama-fhe/sdk@3.9.2` | 0.13.9 | 4 | 3 |
| alpha | `@zama-fhe/sdk@4.0.0-alpha.15` | 0.14.8 | 14 | 13 |

Both failed rounds were caused by a lagging node behind the load-balanced public RPC (see "Observations"), not by the SDK or the relayer.

### No-funds checks (both lines)

| Check | stable 3.9.2 | alpha 4.0.0-alpha.15 |
|---|---|---|
| Encrypt 4 × euint8 under one proof (cold / warm) | 10.79 s / 4.35 s | 15.52 s / 4.18 s |
| Handles, input proof size | 4, 326 bytes | 4, 326 bytes |
| `play` simulated with `eth_call` + state override (real InputVerifier) | ok, estimateGas 1,608,011 | ok, estimateGas 1,608,027 |
| Public decrypt of a third-party public handle | 3.38 s, proof 489 bytes | 2.95 s, proof 521 bytes |
| `KMSVerifier.verifyDecryptionEIP712KMSSignatures` (`eth_call`) on that proof | `true` | `true` |
| User decrypt of a handle without ACL grant | `NotEntitledError [NOT_ENTITLED]`, 0.74 s | `NotEntitledError [NOT_ENTITLED]`, 0.65 s |

### Timings, all successful rounds (seconds)

"From receipt" means from `play` receipt (1 confirmation) to the first successful decryption. Public decryption of `hit` and user decryption of `mine` run in parallel.

| Step | alpha (n=13) min / median / max | stable (n=3) min / median / max |
|---|---|---|
| Encrypt (4 values, 1 proof) | 4.14 / 4.44 / 13.61 | 4.12 / 9.61 / 11.66 |
| `play` submit → receipt | 4.62 / 8.63 / 17.10 | 4.52 / 8.78 / 16.89 |
| Public decrypt `hit` (from receipt) | 2.62 / 2.78 / 5.72 | 2.71 / 2.98 / 3.00 |
| User decrypt `mine` (from receipt) | 2.71 / 3.63 / 7.14 | 3.39 / 3.40 / 5.93 |
| `settle` submit → receipt | 4.57 / 8.66 / 20.95 | 4.61 / 8.67 / 8.70 |

Attempts until the first successful decryption: public decryption 1 attempt in 11 of 13 alpha rounds and 3 of 3 stable rounds (max 3); user decryption 1 attempt in 8 of 13 alpha rounds and 2 of 3 stable rounds (max 3).

10-round alpha run alone (`probe-sepolia-alpha-2026-12-09T13-14-27-271Z.json`, 9/10 ok): confirm 4.56 / 8.63 / 17.10, public 2.62 / 2.76 / 5.19, user 2.71 / 3.78 / 7.14, settle 4.57 / 8.66 / 16.84.

### Gas

| Transaction | Estimate | gasUsed |
|---|---|---|
| Deploy Probe | 8,066,522 | 8,001,848 |
| `play` (first round, `roundCount` 0 → 1) | n/a | 1,594,143 |
| `play` (later rounds) | ~1,509,326 | 1,496,227 – 1,496,287 |
| `settle` with stable proof (489 bytes) | n/a | 484,108 – 484,132 |
| `settle` with alpha proof (521 bytes) | n/a | 492,150 – 492,210 |

ETH spent for the deploy and all 18 rounds: 0.0000357 ETH (base fee around 0.0005 gwei). Balance went from 1.38 to 1.3799643 ETH.

### Behaviour checks (every successful round, both lines)

- `Played.inputAllowedToContract` = `true` in all 18 rounds: on v0.14, `FHE.fromExternal` still gives the calling contract access to the input before the explicit `allowTransient`.
- `settled == true` after `settle`. A second `settle` reverts with `AlreadySettled(id)` (checked with `staticCall`).
- `mine` decrypted to the expected value (sum 0+2+3+0 or 1+2+3+0 if hit, else 2) in 16 of 16 successful rounds.
- User decryption of `sealed_` fails with `NotEntitledError [NOT_ENTITLED]`, caused by `AclUserDecryptionError User 0x34F7…4484 is not authorized to decrypt handle …`.

### Observations

- On 2026-12-09, 12:00–12:58 UTC, the relayer returned HTTP 503 (`failure to get a peer from the ring-balancer`) on `/v2/keyurl` because of planned testnet relayer maintenance (status.zama.org). Both SDK lines failed init with `RelayerRequestFailedError [RELAYER_REQUEST_FAILED]` during that window.
- Right after a receipt, `NOT_ENTITLED` (user decryption) and `AclPublicDecryptionError … is not allowed for public decryption` can appear for 1–4 s. The SDK reports them as `isRetryable == false`, but they cleared on retry in every case. This is consistent with the ACL check being read from an RPC node that is a block behind.
- The load-balanced public RPC sometimes answered from a lagging node. Effects seen: `getRound` returned zero handles, `getRound` returned `settled == false` after the settle receipt, a replay `staticCall` passed, and `settle.estimateGas` reverted once (`unknown custom error`; the same call passed when repeated later). `probe-run.mjs` now re-reads until the round exists, reads at the receipt block, and retries the estimate.
- Round id 7 (`play` `0x10393c11…`) was never settled because of that estimate failure.

### Commands

```bash
cd tools/e2e
pnpm install --ignore-workspace
node balance.mjs
node encrypt-check.mjs                 # no funds: encrypt 4 values with both SDK lines
node simulate-play.mjs                 # no funds: eth_call play() with state override
node public-decrypt-check.mjs          # no funds: public decrypt + KMSVerifier eth_call
node deploy-probe.mjs                  # once; writes deployments/sepolia.json
node probe-run.mjs --sdk stable --rounds 2
node probe-run.mjs --sdk alpha --rounds 2
node probe-run.mjs --sdk alpha --rounds 10
```

## Battle on Sepolia (BattleHarness)

Measured on 2026-12-09 (UTC), 13:20–13:45, Node v24.19.0, Windows 11, from `tools/e2e/`, alpha SDK `@zama-fhe/sdk@4.0.0-alpha.15` (`@fhevm/sdk` 0.14.8). RPC: `https://ethereum-sepolia-rpc.publicnode.com`. Contracts: solc 0.8.27, optimizer 800 runs, EVM cancun (unchanged; no split, no optimizer change). Raw data: `docs/measurements/gas-cap-check-sepolia-2026-12-09T13-20-29-161Z.json`, `state-gas-check-sepolia-2026-12-09T13-21-03-031Z.json`, `battle-sepolia-alpha-2026-12-09T13-26-14-785Z.json` (main run), `battle-sepolia-alpha-2026-12-09T13-24-14-328Z.json` (1-battle smoke run).

### Per-transaction gas cap and state gas

| Test | Gas limit | Result | gasUsed |
|---|---|---|---|
| 0-value self-transfer | 16,777,216 | accepted, [`0x4ed441ef…`](https://sepolia.etherscan.io/tx/0x4ed441efd88d31703c024b689305ef93627938ff5d5431b5be6da6405810fa99) | 12,000 |
| 0-value self-transfer | 16,777,217 | accepted, [`0x6fcc8368…`](https://sepolia.etherscan.io/tx/0x6fcc8368fe43d493acf5ec150fc8ddd8b86b3fda134f98e9878823e65a5df0b4) | 12,000 |
| `BattleLib` creation (12,295 runtime bytes) | 19,375,292 | accepted, [`0xd1bc04f0…`](https://sepolia.etherscan.io/tx/0xd1bc04f0c9bac7b89aa2dbc044ed4286a2e2e53df280dd09eef70d7713e76cbb) | 19,221,573 |
| Creation whose init code loops on `GAS` until < 100,000 left, stores nothing | 18,000,000 | accepted, [`0x6c30ed9b…`](https://sepolia.etherscan.io/tx/0x6c30ed9bf2c3367eff4bd0aee784e5131f491fcadadb2b744afdd014913ccfab), loop stopped early | 16,860,852 |

Gas limits above 2^24 are accepted, and a transaction can use more than 2^24 gas in total when the excess is spent on state creation. Pure execution stopped at about 2^24 (16,860,852 = about 16.68 M execution + 183,600 for the new account): the 2^24 cap binds execution gas only. This matches EIP-8037 as published (state gas separate from execution gas; `TX_MAX_GAS_LIMIT` = 2^24 applies to execution gas; 1,530 gas per state byte; new slot 64 bytes = 97,920; new account 120 bytes = 183,600).

State prices measured with `eth_estimateGas` on raw init code (block 12302441):

| Item | Gas |
|---|---|
| Code deposit, per runtime byte (0 → 20,000 bytes) | 1,542.5 |
| New storage slot (0 → nonzero, cold, in a creation; 0 → 40 slots) | 110,980 |
| Empty contract creation | 210,483 |
| 0-value transfer | 12,000 |

### Contracts

No structural change was needed: both deploy transactions were accepted above 2^24.

| Contract | Address | Runtime bytes | Deploy estimate | Deploy gasUsed | % of 2^24 | Tx |
|---|---|---|---|---|---|---|
| `BattleLib` (linked library) | [`0x386a0039e2154dc684bF8077cC735045eEea286B`](https://sepolia.etherscan.io/address/0x386a0039e2154dc684bF8077cC735045eEea286B) | 12,295 | 19,375,292 | 19,221,573 | 114.6% | [`0xd1bc04f0…`](https://sepolia.etherscan.io/tx/0xd1bc04f0c9bac7b89aa2dbc044ed4286a2e2e53df280dd09eef70d7713e76cbb) (block 12302438) |
| `BattleHarness` | [`0x61eD06fAC2c93d23B9bEF20C68adeb07A731B810`](https://sepolia.etherscan.io/address/0x61eD06fAC2c93d23B9bEF20C68adeb07A731B810) | 11,511 | 18,496,017 | 18,349,221 | 109.4% | [`0x89f84196…`](https://sepolia.etherscan.io/tx/0x89f841968115da97e04984b5a951a62be2cbc61da0d5a983ca993b15840047c9) (block 12302449) |

The `BattleLib` instance is the one created by the cap test; `deploy-battle.mjs --battlelib` checked that its code equals the artifact (own-address prefix masked) and linked the harness to it.

### Gas per entry point (estimate before sending vs. gasUsed)

| Transaction | `eth_estimateGas` | gasUsed | % of 2^24 (used) | Local mock, production executor path |
|---|---|---|---|---|
| `hatch` | 2,889,808 | 2,865,892 | 17.1% | 835,312 |
| `seal` (first seal of a creature) | 3,168,612 | 3,142,504 | 18.7% | 1,858,442 |
| `seal` (re-seal) | 2,582,191 – 2,582,215 | 2,560,701 – 2,560,721 | 15.3% | — |
| `battleOneTx`, first battle of the challenger | 10,827,765 | 10,741,353 | 64.0% | 6,308,743 |
| `battleOneTx`, later battles (n = 8) | 10,028,113 – 10,136,913 | 9,947,993 – 10,055,937 | 59.3 – 59.9% | — |
| `battleOneTx` + evolve, first battle of the challenger | 11,865,185 | (not sent) | 70.7% (estimate) | 6,617,998 |
| `battleOneTx` + evolve, later battle | 11,172,305 | 11,083,172 | 66.1% | — |
| `battleSealed` (plan B, 2nd tx) | 7,887,254 | 7,823,992 – 7,823,996 | 46.6% | 4,548,777 |

No estimate reverted (`HCUTransactionLimitExceeded`, `HCUTransactionDepthLimitExceeded`, out of gas: none).

Where the battle gas goes (estimate from the code, not traced: the public RPCs do not serve `debug_traceTransaction`). New storage slots per later `battleOneTx`: 15 `BattleView` slots + 39 ACL grants (8 sealed-record `allowThis`, winner `allowThis` + `makePubliclyDecryptable`, 7 shared values × 3, 4 own values × 2) = 54 slots ≈ 5.29 M state gas at 97,920; the rest, about 4.8 M, is execution gas (about 28% of 2^24). First battle of a challenger: + 8 new sealed-record slots (first − later battle = 685,428 gas). `battleSealed`: 15 + 31 = 46 new slots ≈ 4.50 M state gas, about 3.3 M execution gas. Subtracting the old 22,100 per new slot from the local numbers gives the same execution gas within 7% (battleOneTx 4.94 M local vs. ~4.7 M here; battleSealed 3.53 M vs. ~3.3 M).

### Timings (seconds)

Plan A: 10 `battleOneTx` (run 10 with evolve). Plan B: 3 × (`seal` of the challenger, then `battleSealed`). Winner: public decryption with KMS proof (proof checked with `KMSVerifier.verifyDecryptionEIP712KMSSignatures` `eth_call`: `true` in 13 of 13). Private view: user decryption of the challenger's 9 handles (6 hit buckets, flags, own bars, effectiveness/"Attuned!") in one request. Both requested in parallel from the battle receipt (1 confirmation), retried with 1, 2, 3, 5, 8, 13 s pauses. Click-to-result: plan A = encrypt + submit → receipt + receipt → both decrypted; plan B = encrypt + `seal` submit → receipt + `battleSealed` estimate and submit → receipt + receipt → both decrypted.

| Step | Plan A (n = 10) min / median / max | Plan B (n = 3) min / median / max |
|---|---|---|
| Encrypt (5 values, 1 proof) | 4.02 / 4.16 / 4.29 | 3.90 / 4.03 / 4.12 |
| `seal` submit → receipt | — | 8.62 / 8.67 / 12.80 |
| Battle submit → receipt | 8.63 / 8.97 / 37.59 | 12.72 / 12.72 / 12.88 |
| Winner public decrypt (from receipt) | 2.95 / 8.55 / 12.30 | 6.95 / 6.97 / 8.01 |
| Private view user decrypt (from receipt) | 8.46 / 10.73 / 45.98 | 8.38 / 10.05 / 22.31 |
| Receipt → both decrypted | 8.46 / 10.73 / 45.98 | 8.38 / 10.05 / 22.31 |
| **Click → result** | **21.15 / 27.32 / 73.24** | **33.95 / 39.59 / 48.02** |

Attempts: public decryption 1 attempt in 7 of 10 plan-A and 2 of 3 plan-B battles (max 2); user decryption 1 attempt in 2 of 10 plan-A and 0 of 3 plan-B battles (max 7). Worst click-to-result: plan A 73.24 (run 1: 37.59 s to the receipt, 31.47 s / 6 attempts for the user decryption); plan B 48.02 (run 1: 22.31 s / 5 attempts for the user decryption). Smoke run (one extra `battleOneTx`, 10,839,285 gas): click-to-result 34.87, user decryption 21.91 s / 5 attempts, public 9.33 s / 1 attempt.

Errors seen before success, all cleared on retry although the SDK marks them non-retryable: `NotEntitledError [NOT_ENTITLED] … AclUserDecryptionError User … is not authorized`, `DecryptionFailedError [DECRYPTION_FAILED] … AclUserDecryptionError Dapp contract … is not authorized to user decrypt handle`, `DecryptionFailedError … AclPublicDecryptionError Handle … is not allowed for public decryption`. The user decryption of 9 handles needed more attempts and time than the 1-handle Probe decryption (median 10.73 s vs. 3.63 s).

### Consistency of decrypted values (13 of 13 battles pass)

- Winner bit decrypted to a boolean in every battle (12 × `true`, 1 × `false` in the main run; smoke run `false`).
- Hit buckets in 0..24, flags < 32, own bars packed 2 bits per round and non-increasing over rounds, effectiveness field ≤ 2. Where the challenger's bar reached 0 (fainted), the winner bit was `false` and the later hit buckets were 0 (e.g. smoke run: buckets 12, 11, 10, 0, 0, 0; bars 2, 0, 0).
- Same setup on both sides (8-0-8-0, Speed focus; main runs 1 and 6, smoke run): the challenger struck first (flags bit 0) in main runs 1 and 6, where its "Attuned!" bit was shown (`extraA` bit 2, so the challenger was attuned and +3 faster); in the smoke run neither was shown and the defender struck first (equal speed goes to the defender). Consistent with the rule; the defender's attunement is not visible to the challenger.
- Evolve run: `Evolved` event emitted; `getEvolution` returns `evolved = true` with three non-zero handles (Radiant, Plain, element right). The class is not granted to anyone by the harness, so it was not decrypted.

### Cost

Effective gas price during the runs: 0.000031 – 0.000142 gwei. Per battle: plan A 0.00000050 – 0.00000117 ETH; plan B (`seal` + `battleSealed`) 0.00000033 – 0.00000042 ETH. At 0.0005 gwei a 10.06 M-gas `battleOneTx` would cost 0.0000050 ETH. Spent in total (cap tests, state checks, harness deploy, smoke run, main run): 0.0000314 ETH; balance 1.37996429 → 1.37993290 ETH.

### Commands

```bash
cd tools/e2e
node gas-cap-check.mjs --battlelib ../../contracts/artifacts/contracts/BattleLib.sol/BattleLib.json
node state-gas-check.mjs --burn
node deploy-battle.mjs --battlelib 0x386a0039e2154dc684bF8077cC735045eEea286B --battlelib-tx 0xd1bc04f0c9bac7b89aa2dbc044ed4286a2e2e53df280dd09eef70d7713e76cbb
node battle-run.mjs --plan-a 1 --plan-b 0 --evolve-at 0     # smoke run
node battle-run.mjs --plan-a 10 --plan-b 3 --evolve-at 10   # main run
```

Example transactions (main run): `battleOneTx` [`0x276c0044…`](https://sepolia.etherscan.io/tx/0x276c0044de4d0fa3a96563381356f931ba85b3ceadee9530a6044055d2094718), `battleOneTx` + evolve [`0x22665d4b…`](https://sepolia.etherscan.io/tx/0x22665d4beeb3fd2e044c73f5184197342382069c939b10d6d274e1fb9b4e4f8e), `seal` [`0x5de7cd3c…`](https://sepolia.etherscan.io/tx/0x5de7cd3c6ed1d03fbf94f81d73034a54150789fe34acdfef8dc907ec755f337e) + `battleSealed` [`0x3a8ed407…`](https://sepolia.etherscan.io/tx/0x3a8ed407fc0627bd1ce5a7ed4d28c811eff5be617896b7d660e0c75b3ebed915), `hatch` [`0x0c0aa4c7…`](https://sepolia.etherscan.io/tx/0x0c0aa4c75d95879eab367ba1d5c45c3c04acc3b59eb839ec4090d4d1ae0e09eb), defender `seal` [`0x150de4bb…`](https://sepolia.etherscan.io/tx/0x150de4bbbfd28644eb4d2ae3a42dc05f37332d00de492e4f61a181c741188792).
