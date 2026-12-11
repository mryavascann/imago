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

## Game on Sepolia (ImagoGame)

Measured on 2026-12-09 (UTC), 14:37–15:10, Node v24.19.0, Windows 11, from `tools/e2e/`, alpha SDK `@zama-fhe/sdk@4.0.0-alpha.15` (`@fhevm/sdk` 0.14.8), `@fhevm/solidity` 0.14.9-2. RPC: `https://ethereum-sepolia-rpc.publicnode.com` (reth v2.11.0). Contracts at commit `083a9c9` (clean), solc 0.8.27, optimizer 800 runs, EVM cancun. No contract change was needed. Raw data: `docs/measurements/seed-pool-sepolia-2026-12-09T14-42-24-663Z.json`, `career-sepolia-alpha-2026-12-09T14-47-04-594Z.json` (all career transactions and battles), `verify-career-sepolia-2026-12-09T15-09-50-316Z.json`, and the `*.gas-split.json` next to the first two. Frontend-facing deployment info: `deployments/sepolia.json`, ABIs in `deployments/abi/`.

### Contracts

| Contract | Address | Runtime bytes | Deploy estimate | Deploy gasUsed | Tx | Source |
|---|---|---|---|---|---|---|
| `BattleLib` | [`0xbaE4CDB702224074aA952267108225A26Ea59Eb5`](https://sepolia.etherscan.io/address/0xbaE4CDB702224074aA952267108225A26Ea59Eb5) | 12,733 | 20,057,988 | 19,898,893 | [`0x2d8024a4…`](https://sepolia.etherscan.io/tx/0x2d8024a4512a79d077376cf83ff5198588fd9b65cc2c114525743c61e2b8579d) (block 12302802) | Sourcify [exact match](https://sourcify.dev/server/repo-ui/11155111/0xbaE4CDB702224074aA952267108225A26Ea59Eb5) |
| `ImagoGame` (linked to the `BattleLib` above) | [`0xa77D112054f92Ef3B27bdbF0d8c90229814A4637`](https://sepolia.etherscan.io/address/0xa77D112054f92Ef3B27bdbF0d8c90229814A4637) | 22,163 | 35,096,165 | 34,818,659 | [`0xccd7d50b…`](https://sepolia.etherscan.io/tx/0xccd7d50b2ed50128c715744c01db3fcb479fc754c6a3cdf8968dae1cca1e38c8) (block 12302804) | Sourcify [match](https://sourcify.dev/server/repo-ui/11155111/0xa77D112054f92Ef3B27bdbF0d8c90229814A4637) (partial: verified with the full solc input of the build, so the metadata hash differs) |

The `BattleLib` deployed earlier today (`0x386a0039…`) differs from the current artifact, so a fresh one was deployed. Both creations are far above 2^24 in total (code deposit is state gas) and were accepted. Etherscan source verification was not attempted: it needs an Etherscan API key.

### Wallets and seeds

All Sepolia-only test wallets, keys in the repo-root `.env`. Each new wallet got 0.05 Sepolia ETH from the deployer.

| Role | Address |
|---|---|
| Player 1 (deployer) | `0x34F7AfcF693e0F28F244fD2F145D2EAB78f74484` |
| Player 2 (`PLAYER2`) | `0xBEE462bf16f85c1A283Fd53993B998EEcD58C505` |
| Seed owner 1 (`SEED1`) | `0x6E9e36E05Ad61b2BDd3626189e19550757fe03F7` |
| Seed owner 2 (`SEED2`) | `0x5B2Be4DE13e08662dc4153F811489772820A8ccd` |
| Seed owner 3 (`SEED3`) | `0x078Ff2fDb58fb8F63Dc6d374735Ce71FFc26f561` |
| Stranger (negative check) | `0xC20C11e4BA92C8B588415cc1dAA709Fb286423f0` (ephemeral, created in memory, never funded or stored) |

Seeds (`tools/e2e/seeds/test-seeds.json`, validated before encryption by `seed-pool.mjs`): creature 1 = 1-6-1-8 focus Armor, 2 = 4-4-4-4 Power (both SEED1); 3 = 2-6-0-8 Vitality, 4 = 5-3-4-4 Speed (SEED2); 5 = 6-0-6-4 Power, 6 = 3-5-2-6 Armor (SEED3). `hatchSeed` txs: [`0x9e02e457…`](https://sepolia.etherscan.io/tx/0x9e02e457a0fa27ccb5c96060128d4b70c79b969acca8412177594de840819232), [`0xebdfcd48…`](https://sepolia.etherscan.io/tx/0xebdfcd4872d260b6ebad98745d1670a1da3433cd2e6c57752ec599d8f76fffea), [`0x04977450…`](https://sepolia.etherscan.io/tx/0x0497745063cb55568cbf636a548d42d83bfae527b7c178ec2fec71a3ff117e78), [`0x1b015340…`](https://sepolia.etherscan.io/tx/0x1b015340118bdcce0bff1d5ca4104d1f58c22b055987a0e5676026cd531dfec1), [`0x2a772cff…`](https://sepolia.etherscan.io/tx/0x2a772cff13e250b2d460305dc1a44e2caa109ec33242d6828767ea7fa6b69a3e), [`0x075e3a8f…`](https://sepolia.etherscan.io/tx/0x075e3a8fe8c0751ecb0a13b984fcfcbb418200b67a2464156c1e6662dff818d8).

### The run

1. Player 2 hatched creature 7 and played battle 1 (vs seed 1).
2. Player 1 hatched creature 8 and played its free-play career: 6 battles against the pre-selected opponents (all six happened to be seeds: 5, 4, 3, 2, 4, 4; player 2's creature was in the pool but was never drawn; no `NoOpponent`, no `rematch` needed). Every `battle` after the first carried the previous battle's settlement (public decryption + KMS proof). The gate opened after 2 wins (before battle 3); the evolution was attached to battle 3 with the sign reader's guesses (element Fire, affinity Power, posterior 0.15 from 2 battles): result Plain (element right, affinity wrong; the revealed affinity is Speed). A final `settle` of battle 6 retired the creature (Finished).
3. Player 2 finished creature 7's career (6 battles, Finished, not evolved: the gate never opened before the deadline).
4. Drain (`--drain-max 30`): seeds retire after 4 defences, so player 2 hatched creatures 9 and 10 and played 9 more battles until every seed that player 1 fought was retired. Creature 9 evolved Radiant at battle 5 (reader posterior 0.999 from 4 battles) and finished; creature 10 stopped after 3 battles (still active, battle 21 unsettled; seed 6 still active).
5. `revealDice` for every battle whose two creatures were retired: battles 1–18 (battles 19–21 stay pending: creature 10 is active).

Player 1's career: 4 wins, 1 heart left, Plain at battle 3, element Fire, form `embermoth` (Fire × attack path of the guessed Power), card x2 = 2, **career score x2 = 10 (5 points)**.

Battles (P1 = player 1; result is the challenger's; times from the battle receipt; click→result = encrypt + submit→receipt + receipt→both decryptions):

| Battle id | Who | No. | Opponent | Arena | Setup / focus | Evolve | Result | Public s / tries | View s / tries | Click→result s |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | P2#7 | 1 | seed #1 | 1 | 8-0-8-0 f2 | – | loss | 8.696 / 2 | 7.933 / 2 | 35.267 |
| 2 | P1#8 | 1 | seed #5 | 2 | 4-4-4-4 f0 | – | win | 9.674 / 1 | 8.991 / 1 | 32.378 |
| 3 | P1#8 | 2 | seed #4 | 2 | 3-3-6-4 f1 | – | win | 10.265 / 3 | 12.676 / 4 | 21.406 |
| 4 | P1#8 | 3 | seed #3 | 2 | 5-2-5-4 f2 | guess 0/0 → Plain (element 0) | loss | 9.648 / 1 | 10.757 / 1 | 23.36 |
| 5 | P1#8 | 4 | seed #2 | 3 | 4-3-4-5 f3 | (evolved) | win | 9.349 / 1 | 9.08 / 2 | 22.221 |
| 6 | P1#8 | 5 | seed #4 | 1 | 6-2-4-4 f0 | (evolved) | loss | 9.547 / 1 | 10.452 / 1 | 23.251 |
| 7 | P1#8 | 6 | seed #4 | 3 | 5-3-4-4 f1 | (evolved) | win | 9.934 / 3 | 9.008 / 2 | 22.551 |
| 8 | P2#7 | 2 | seed #3 | 1 | 2-6-2-6 f1 | – | loss | 11.583 / 1 | 12.707 / 1 | 25.584 |
| 9 | P2#7 | 3 | seed #1 | 2 | 6-2-6-2 f0 | – | loss | 7.199 / 1 | 6.665 / 1 | 20.107 |
| 10 | P2#7 | 4 | seed #2 | 3 | 4-4-4-4 f3 | – | win | 11.757 / 1 | 12.975 / 1 | 50.404 |
| 11 | P2#7 | 5 | seed #3 | 0 | 7-1-7-1 f2 | – | loss | 8.526 / 2 | 9.001 / 2 | 21.787 |
| 12 | P2#7 | 6 | seed #5 | 1 | 3-5-3-5 f1 | – | win | 10.736 / 2 | 11.63 / 3 | 36.733 |
| 13 | P2#9 | 1 | seed #1 | 2 | 8-0-8-0 f2 | – | loss | 9.544 / 1 | 8.922 / 1 | 33.169 |
| 14 | P2#9 | 2 | seed #1 | 2 | 2-6-2-6 f1 | – | loss | 11.524 / 1 | 13.255 / 2 | 26.05 |
| 15 | P2#9 | 3 | seed #2 | 0 | 6-2-6-2 f0 | – | win | 11.618 / 1 | 11.479 / 2 | 20.374 |
| 16 | P2#9 | 4 | seed #2 | 0 | 4-4-4-4 f3 | – | win | 11.496 / 1 | 10.644 / 1 | 24.21 |
| 17 | P2#9 | 5 | seed #3 | 0 | 7-1-7-1 f2 | guess 0/3 → Radiant (element 0) | win | 12.966 / 3 | 11.745 / 3 | 59.259 |
| 18 | P2#9 | 6 | seed #5 | 0 | 3-5-3-5 f1 | (evolved) | win | 7.204 / 1 | 9.194 / 2 | 22.27 |
| 19 | P2#10 | 1 | seed #4 | 1 | 8-0-8-0 f2 | – | loss | 10.815 / 1 | 9.698 / 3 | 24.167 |
| 20 | P2#10 | 2 | seed #6 | 2 | 2-6-2-6 f1 | – | win | 9.326 / 1 | 8.543 / 1 | 34.557 |
| 21 | P2#10 | 3 | seed #5 | 2 | 6-2-6-2 f0 | – | win | 8.736 / 2 | 12.014 / 4 | 25.242 |

### Verification as the browser will do it (`verify-career.mjs`)

Only chain data (views and events) and public decryption of what retirement and `revealDice` opened: both setups (the defender's from its seed setup or from the battle named in `defenderSetup`), both natures, the 11 dice and the winner bit; each battle recomputed with `battle()` from `@imago/rules`.

| Creature | Battles | Result | Career fields vs. `@imago/rules` state machine |
|---|---|---|---|
| 8 (player 1) | 2, 3, 4, 5, 6, 7 | **6/6 verified** | wins 4, hearts 1, Plain at battle 3, element 0, form 0, card x2 2, score x2 10: all equal; `evolve()` on the revealed nature (Fire, Speed) and the public guesses (Fire, Power) gives Plain |
| 7 (player 2) | 1, 8–12 | 6/6 verified | wins 2, hearts 1, not evolved, score x2 4: equal |
| 9 (player 2) | 13–18 | 6/6 verified | wins 4, hearts 3, Radiant at battle 5, form 1, card x2 8, score x2 16: equal |
| 10 (player 2) | 19, 20, 21 | 0/3, pending | creature 10 still active (seed 6 also active); fields so far equal |

Verified = engine winner equals the settled `challengerWins` and the publicly decrypted winner bit. In addition (not chain-only), the engine's private view equals the view the challenger's owner user-decrypted during the run in all 18 battles (hit buckets, flags, own bars, effectiveness / "Attuned!").

### Negative checks (player 1, on Sepolia)

| Check | How | Result |
|---|---|---|
| Player 1 user-decrypts its own nature (element, affinity) before evolution | SDK user decryption, retried 13.5 s (8 attempts) | refused: `NotEntitledError [NOT_ENTITLED] … <- AclUserDecryptionError User 0x34F7…4484 is not authorized to decrypt handle 0x42d3f744…` |
| Anyone public-decrypts that nature before evolution | SDK public decryption, 12 s (8 attempts) | refused: `DecryptionFailedError [DECRYPTION_FAILED] Public decryption failed <- AclPublicDecryptionError 2 handles are not allowed for public decryption` |
| A stranger user-decrypts player 1's private view of battle 2 (9 handles) | SDK user decryption with an ephemeral wallet, 14 s (5 attempts) | refused: `NotEntitledError [NOT_ENTITLED] Account 0xC20C…23f0 is not entitled … AclUserDecryptionError User … is not authorized` |
| `settle(2)` with the winner bit flipped, real proof | `staticCall` + `estimateGas` | reverts `KMSInvalidSigner(0xFC374EAF942de9c83214068E50adc66f84991970)` (signature recovered over the wrong cleartext) |
| `battle` (battle 2) with empty settlement of battle 2 | `staticCall` + `estimateGas` | reverts `EmptyDecryptionProof()` |
| `battle` (battle 2) with a tampered settlement of battle 2 | `staticCall` + `estimateGas` | reverts `KMSInvalidSigner(0xFC374EAF…)` |
| `settle(2)` again after battle 3's tx settled it | `staticCall` + `estimateGas` | reverts `AlreadySettled(2)` |

### Gas per function

Estimate before sending vs. gasUsed (all txs of this run). State vs. execution: no tracer is served by the keyless RPCs, so `gas-split.mjs` counts new storage slots exactly: ACL slots from the receipt's `Allowed` / `AllowedForDecryption` events (ERC-7201 slot of each pair, read before/after with `eth_getStorageAt`), other contracts from `eth_createAccessList` at the parent block (game slots are positional). State gas = new slots × 97,920 (EIP-8037 price measured above); execution = gasUsed − state gas. The ACL counts equal the local mock (`docs/measurements.md`: battle 56 ACL slots, evolve 62, hatchSeed 25, hatch 11, retirement 31).

| Function | n | eth_estimateGas | gasUsed | new slots | state gas (est.) | execution gas (est.) | execution % of 2^24 |
|---|---|---|---|---|---|---|---|
| `hatchSeed` | 6 | 7,505,577 – 8,097,710 | 7,445,320 – 8,032,794 | 52 – 58 | 5,091,840 – 5,679,360 | 2,353,434 – 2,353,496 | 14% |
| `hatch` | 4 | 3,035,727 – 3,035,917 | 3,010,650 – 3,010,866 | 24 | 2,350,080 | 660,570 – 660,786 | 3.9% |
| `battle (no previous battle)` | 4 | 15,897,563 – 16,791,537 | 15,770,443 – 16,641,515 | 96 – 103 | 9,400,320 – 10,085,760 | 6,370,123 – 6,555,755 | 38 – 39.1% |
| `battle + settle prev` | 15 | 15,123,796 – 16,076,705 | 15,003,553 – 15,943,429 | 85 – 92 | 8,323,200 – 9,008,640 | 6,680,353 – 6,934,789 | 39.8 – 41.3% |
| `battle + evolve + settle prev` | 2 | 16,908,156 – 17,830,056 | 16,768,013 – 17,671,661 | 99 – 106 | 9,694,080 – 10,379,520 | 7,073,933 – 7,292,141 | 42.2 – 43.5% |
| `settle (final; retires)` | 3 | 4,288,695 – 4,409,138 | 4,230,353 – 4,361,555 | 31 – 32 | 3,035,520 – 3,133,440 | 1,194,833 – 1,228,115 | 7.1 – 7.3% |
| `revealDice` | 18 | 1,410,084 | 1,397,823 | 11 | 1,077,120 | 320,703 | 1.9% |

- Execution gas of every battle is 38–43.5% of 2^24 (max 7.29 M, evolution battle); total gas reaches 15.0–17.67 M per battle; creature 9's evolution battle (17,671,661) went above 2^24 in total and was accepted because the excess is state gas. On a chain that caps total gas per tx at 2^24, that battle would not fit.
- Battle gas varies by battle: in 4 of 21 battles the receipt shows 63 instead of 56 ACL grants (+7 slots, about +0.92 M gas; cause not traced); a creature's first battle creates 11 more game slots (its sealed record).
- `settle` (final) includes the retirement: 31–32 handles made publicly decryptable.

### Timings (seconds; all 21 battles, and player 1's 6)

| Step | min / median / max | player 1 (n = 6) |
|---|---|---|
| Encrypt setup (5 values, 1 proof) | 4.02 / 4.23 / 10.27 | |
| `battle` submit → receipt (1 confirmation) | 4.50 / 8.67 / 41.54 | 4.50 / 8.63 / 16.84 |
| Receipt → settlement values public-decrypted with proof | 7.20 / 9.67 / 12.97 | 9.35 / 9.66 / 10.27 |
| Receipt → own private view user-decrypted (9 handles) | 6.67 / 10.45 / 13.26 | 8.99 / 9.77 / 12.68 |
| Receipt → both (in parallel) | 7.20 / 10.76 / 13.26 | |
| **Click → result** | **20.11 / 24.21 / 59.26** | **21.41 / 22.90 / 32.38** |
| Any tx (46) submit → receipt | 4.42 / 12.60 / 41.54 | |

Click → result for player 1's battles 1–6: 32.38, 21.41, 23.36, 22.22, 23.25, 22.55. Attempts: public decryption 1 attempt in 14 of 21 battles (max 3); user decryption 1 attempt in 9 of 21 (max 4); polling every 1.2 s. Errors seen before success (all cleared on retry, SDK marks them non-retryable): `AclPublicDecryptionError Handle … is not allowed for public decryption`, `AclUserDecryptionError Dapp contract … is not authorized to user decrypt handle`, `NotEntitledError [NOT_ENTITLED]`. The slow outliers are confirmations (41.5 s, 37.2 s), not decryption.

### Cost

- Player 1's whole career (hatch, 6 × `battle`, final `settle`: 8 txs) = 100,497,029 gas = **0.0000097 ETH** at today's Sepolia gas prices (0.00007–0.0005 gwei). The same gas at 0.001 / 1 / 10 gwei: 0.0001 / 0.1005 / 1.005 ETH. Revealing the dice of its 6 battles adds 6 × 1,397,823 gas (anyone may pay).
- Everything in this section (deploys 54.7 M gas, 6 seeds, 46 career/drain/reveal txs): 0.0000697 ETH. Deployer balance 1.32993289 → 1.12991076 ETH (0.2 ETH of that went to the four new test wallets).

### Ordered transactions of the run

| # | From | Function | Tx | estimate | gasUsed | confirm s |
|---|---|---|---|---|---|---|
| 1 | P2 | hatch | [`0x2fd580e5…`](https://sepolia.etherscan.io/tx/0x2fd580e520c7478d61658582db96c57bd2f258b0982a15f05851cdbaec82937d) | 3,035,917 | 3,010,650 | 8.948 |
| 2 | P2 | battle 1 | [`0x080ca359…`](https://sepolia.etherscan.io/tx/0x080ca3593b90868bb7627e09ba55ff00cae767458142e66611e40d6154dc9b93) | 15,997,582 | 15,870,463 | 17.375 |
| 3 | P1 | hatch | [`0xfd4218c0…`](https://sepolia.etherscan.io/tx/0xfd4218c048d2cbe590647370adc8b9726dfdad8d8c85184c3cbcf4967371737f) | 3,035,913 | 3,010,850 | 12.673 |
| 4 | P1 | battle 1 | [`0x6641de0e…`](https://sepolia.etherscan.io/tx/0x6641de0e72bca5740276dc70197b4fd50824f35ad78efe6b36dcc766574aea26) | 15,899,619 | 15,772,579 | 16.84 |
| 5 | P1 | battle 2 (settles 2) | [`0x44cddf7c…`](https://sepolia.etherscan.io/tx/0x44cddf7cf3ea5f98b54bbe66c6ac781277e8ff11e975d3552d0255f8eecaaf39) | 15,138,974 | 15,020,611 | 4.496 |
| 6 | P1 | battle 3 + evolve (settles 3) | [`0x82d14ae7…`](https://sepolia.etherscan.io/tx/0x82d14ae7b985042b8272085ff431b833c3d0c05584a81a415c9cb2f3f7a908c6) | 16,908,156 | 16,768,013 | 8.583 |
| 7 | P1 | battle 4 (settles 4) | [`0xa48f76c7…`](https://sepolia.etherscan.io/tx/0xa48f76c7fbcb3098eb0e4c02adc226c1066dabef2d6b531336cf242be9e544b5) | 15,365,482 | 15,243,336 | 8.737 |
| 8 | P1 | battle 5 (settles 5) | [`0x91d5121a…`](https://sepolia.etherscan.io/tx/0x91d5121a0b950ddff4e224e9e5666b4d8e3165f464c91fc0ff9be7aea706f476) | 15,357,261 | 15,233,176 | 8.673 |
| 9 | P1 | battle 6 (settles 6) | [`0x10d7fef2…`](https://sepolia.etherscan.io/tx/0x10d7fef232f9b1a1cd3a9245053ab3be712952aacec3a5fe075144d0d8510db8) | 15,340,057 | 15,218,111 | 8.564 |
| 10 | P1 | settle battle 7 (final) | [`0x4fd55001…`](https://sepolia.etherscan.io/tx/0x4fd550018bfbda6976c5d87b8998d7e4fee22680b3af3400440b8f75e6eafc1c) | 4,288,695 | 4,230,353 | 12.637 |
| 11 | P2 | battle 2 (settles 1) | [`0xfcb93914…`](https://sepolia.etherscan.io/tx/0xfcb93914cb5c01d1744da92100555804118c4eb2a9fce75a5763976830d7a201) | 15,140,580 | 15,020,105 | 8.582 |
| 12 | P2 | battle 3 (settles 8) | [`0x350df5e3…`](https://sepolia.etherscan.io/tx/0x350df5e3ef08b4b7f7b0e89501e0b8a3337f7d6c6cb39c6816e5f5168e71d406) | 15,140,604 | 15,020,229 | 8.756 |
| 13 | P2 | battle 4 (settles 9) | [`0x98d24980…`](https://sepolia.etherscan.io/tx/0x98d249801a7963519b778b3aa618a96f1c9a79e61a5c24574573d320c271711d) | 15,139,212 | 15,020,848 | 33.336 |
| 14 | P2 | battle 5 (settles 10) | [`0xdb02ff21…`](https://sepolia.etherscan.io/tx/0xdb02ff21e33809fd725eb70cf1e45362b9084fa10d11e2db96d451cf58834eac) | 15,138,889 | 15,020,527 | 8.596 |
| 15 | P2 | battle 6 (settles 11) | [`0x97aa0d95…`](https://sepolia.etherscan.io/tx/0x97aa0d95e78e40bba109af232d90e5a8fa09c9298e1a795365582203b38368de) | 15,123,796 | 15,003,553 | 20.87 |
| 16 | P2 | settle battle 12 (final) | [`0xdcef1c0f…`](https://sepolia.etherscan.io/tx/0xdcef1c0f0ed3bb8316f0ab7acab01005c858122290d066dba5d15ba57c01a237) | 4,409,138 | 4,361,555 | 37.216 |
| 17 | P2 | hatch | [`0x3935beb3…`](https://sepolia.etherscan.io/tx/0x3935beb310e1dcaa556517c52ab644f1a2117d581681dc5281363ae83484630f) | 3,035,917 | 3,010,654 | 8.572 |
| 18 | P2 | battle 1 | [`0x0ecf3711…`](https://sepolia.etherscan.io/tx/0x0ecf371148203622703eb760fdcc98563db9781c92728a2a7c9401ff34092fed) | 15,897,563 | 15,770,443 | 13.353 |
| 19 | P2 | battle 2 (settles 13) | [`0xad3d5a1d…`](https://sepolia.etherscan.io/tx/0xad3d5a1d872bd671b05ab0391d718aff32ff4630532586da77081e2d46f42c86) | 16,076,288 | 15,943,429 | 8.624 |
| 20 | P2 | battle 3 (settles 14) | [`0xd7768269…`](https://sepolia.etherscan.io/tx/0xd7768269804423aa10e26b353c2b8dd781d7a16db1307a7839e03968934df908) | 15,140,584 | 15,018,205 | 4.532 |
| 21 | P2 | battle 4 (settles 15) | [`0x09231fb4…`](https://sepolia.etherscan.io/tx/0x09231fb4e4cc88bc37943b7b0683db36398aaa75bfb222a910051b832841ee98) | 16,070,887 | 15,931,479 | 8.611 |
| 22 | P2 | battle 5 + evolve (settles 16) | [`0x362e2ef2…`](https://sepolia.etherscan.io/tx/0x362e2ef2fb2c9327b48f67ed077453f1d1f9deeca9fcef96785f59d636344083) | 17,830,056 | 17,671,661 | 41.537 |
| 23 | P2 | battle 6 (settles 17) | [`0x49f6a0bf…`](https://sepolia.etherscan.io/tx/0x49f6a0bf42b7ac91e9b8521ec342343ac89a4d8c76b3621354e386ddf22b452b) | 15,457,117 | 15,334,249 | 8.636 |
| 24 | P2 | settle battle 18 (final) | [`0x6c8e50a2…`](https://sepolia.etherscan.io/tx/0x6c8e50a2fc5a72cc6a1e87002b4fbbc3c2c2d5e462c586dca935a141cc5ea4c8) | 4,288,707 | 4,230,365 | 24.933 |
| 25 | P2 | hatch | [`0xa2b0af35…`](https://sepolia.etherscan.io/tx/0xa2b0af3518d08ac45a1e6c7aef0d665d4b1a771edd92ab43523b612f1033c524) | 3,035,727 | 3,010,866 | 8.552 |
| 26 | P2 | battle 1 | [`0x5fbe170f…`](https://sepolia.etherscan.io/tx/0x5fbe170f90bee6d8392bb203febaf5fa4548bed7aef02867fd293d3d32ea78c0) | 16,791,537 | 16,641,515 | 8.6 |
| 27 | P2 | battle 2 (settles 19) | [`0x2eadc6a4…`](https://sepolia.etherscan.io/tx/0x2eadc6a43e44cd75180713926111fcc5a9af6cdece174c891c7c4080914e0955) | 15,141,282 | 15,020,905 | 20.818 |
| 28 | P2 | battle 3 (settles 20) | [`0xcf19d054…`](https://sepolia.etherscan.io/tx/0xcf19d054dfe71accf20874f5f2e6f20dc3d533bb47dc53b1865b7d2f49cb7f0d) | 16,076,705 | 15,943,109 | 8.858 |
| 29 | P1 | revealDice 1 | [`0xd54f409a…`](https://sepolia.etherscan.io/tx/0xd54f409a472f4e8d7ae17cfa2b87e13502c633985a50e56a7bd8c63deee5f38c) | 1,410,084 | 1,397,823 | 8.532 |
| 30 | P1 | revealDice 2 | [`0x985966ca…`](https://sepolia.etherscan.io/tx/0x985966cad37af36bfcd0a4c5a91c79d6c66ac1f33fd906dc276a80ed2da46ab2) | 1,410,084 | 1,397,823 | 37.429 |
| 31 | P1 | revealDice 3 | [`0xc1f77057…`](https://sepolia.etherscan.io/tx/0xc1f770575d0ba82c1b1671c433b718fab6ad26e768e1c0e545a8e7ee964de27c) | 1,410,084 | 1,397,823 | 33.119 |
| 32 | P1 | revealDice 4 | [`0xbb1bb615…`](https://sepolia.etherscan.io/tx/0xbb1bb615ac33d7d77d17a40df6eced498163d910354156af9c7cec35bf8e7375) | 1,410,084 | 1,397,823 | 12.654 |
| 33 | P1 | revealDice 5 | [`0xcb1ec78f…`](https://sepolia.etherscan.io/tx/0xcb1ec78f1e0bb671ba0b8060fa1fc9c65257e509a8eecbd2126121ad23dedd74) | 1,410,084 | 1,397,823 | 12.589 |
| 34 | P1 | revealDice 6 | [`0x306caecd…`](https://sepolia.etherscan.io/tx/0x306caecd536f0bb4e95b3fc6d3232cedea0acf14f7420f9d75000e807e3ffbdf) | 1,410,084 | 1,397,823 | 12.663 |
| 35 | P1 | revealDice 7 | [`0x593279df…`](https://sepolia.etherscan.io/tx/0x593279dfe173601f715c4367682aa03967c04ddf799729b3bc84c1dbe3a5ede6) | 1,410,084 | 1,397,823 | 8.519 |
| 36 | P1 | revealDice 8 | [`0x31ed83ee…`](https://sepolia.etherscan.io/tx/0x31ed83eeb240ad24b857b3e0c57015d4e04758be73a27f6950eb28e8d823aa20) | 1,410,084 | 1,397,823 | 24.934 |
| 37 | P1 | revealDice 9 | [`0x21469921…`](https://sepolia.etherscan.io/tx/0x214699213dce46e14065af215a9c5288f04a8dc22e8e1a3791e679d4ba8b8bd3) | 1,410,084 | 1,397,823 | 12.617 |
| 38 | P1 | revealDice 10 | [`0x8bd4caf0…`](https://sepolia.etherscan.io/tx/0x8bd4caf019852609c85247e0532c1263c8afa7b193779fb8730e356862104b11) | 1,410,084 | 1,397,823 | 16.67 |
| 39 | P1 | revealDice 11 | [`0xe534e4e6…`](https://sepolia.etherscan.io/tx/0xe534e4e6f9df657e3c9d77db67300d08d52b52223633d7346ef78aac56d1b29f) | 1,410,084 | 1,397,823 | 4.42 |
| 40 | P1 | revealDice 12 | [`0x858fa8bf…`](https://sepolia.etherscan.io/tx/0x858fa8bfe2e4e9604f637a836c633d3be3111e48fd3167c1df1463503cc5d509) | 1,410,084 | 1,397,823 | 12.645 |
| 41 | P1 | revealDice 13 | [`0x48114c21…`](https://sepolia.etherscan.io/tx/0x48114c2169c6489dfe1eee5a0d03d2be2ebdf3cbae00c02a893f6f4ea6db08f8) | 1,410,084 | 1,397,823 | 12.613 |
| 42 | P1 | revealDice 14 | [`0x87a936a1…`](https://sepolia.etherscan.io/tx/0x87a936a125062f16c0fc06ff0a1cef4fda53e3508cb24905f071b6b1729dc883) | 1,410,084 | 1,397,823 | 8.546 |
| 43 | P1 | revealDice 15 | [`0x77b17da8…`](https://sepolia.etherscan.io/tx/0x77b17da8748dcd71ab710add8e1bfa9d3706ed109243ccc85a993900f91bd654) | 1,410,084 | 1,397,823 | 12.619 |
| 44 | P1 | revealDice 16 | [`0x2a32c8cf…`](https://sepolia.etherscan.io/tx/0x2a32c8cfccca6c1a1065fd961024624b6bd5113b0c8a9d06fd0957e0dc164e9b) | 1,410,084 | 1,397,823 | 12.628 |
| 45 | P1 | revealDice 17 | [`0x88f472cf…`](https://sepolia.etherscan.io/tx/0x88f472cfcb678b792b757c50cdbbf94d9cd2946c1e3cdaceaddb73a43510e058) | 1,410,084 | 1,397,823 | 12.602 |
| 46 | P1 | revealDice 18 | [`0xb3e0306b…`](https://sepolia.etherscan.io/tx/0xb3e0306b215d56bfb2ec4c407fdc91e60a087a183f8655bdea33d1b473534d3b) | 1,410,084 | 1,397,823 | 8.503 |

### Commands

```bash
cd contracts
node scripts/new-wallet.mjs PLAYER2_PRIVATE_KEY   # and SEED1_, SEED2_, SEED3_PRIVATE_KEY
cd ../tools/e2e
node send-test-eth.mjs <address> 0.05            # once per new wallet
node deploy-game.mjs --dry-run
node deploy-game.mjs                             # stopped after BattleLib on a lagging block read; second run:
node deploy-game.mjs --battlelib 0xbaE4CDB702224074aA952267108225A26Ea59Eb5 --battlelib-tx 0x2d8024a4512a79d077376cf83ff5198588fd9b65cc2c114525743c61e2b8579d --battlelib-estimate 20057988
cd ../../contracts
npx hardhat verify sourcify --network sepolia --contract contracts/BattleLib.sol:BattleLib --creation-tx-hash 0x2d8024a4… 0xbaE4CDB702224074aA952267108225A26Ea59Eb5
npx hardhat verify sourcify --network sepolia --contract contracts/ImagoGame.sol:ImagoGame --libraries-path <file exporting {"project/contracts/BattleLib.sol:BattleLib": "0xbaE4…9Eb5"}> --creation-tx-hash 0xccd7d50b… 0xa77D112054f92Ef3B27bdbF0d8c90229814A4637
cd ../tools/e2e
node seed-pool.mjs --check && node seed-pool.mjs
node career-run.mjs
node career-run.mjs --resume ../../docs/measurements/career-sepolia-alpha-2026-12-09T14-47-04-594Z.json --drain-max 30
node verify-career.mjs --record ../../docs/measurements/career-sepolia-alpha-2026-12-09T14-47-04-594Z.json
node gas-split.mjs --fresh --record ../../docs/measurements/seed-pool-sepolia-2026-12-09T14-42-24-663Z.json
node gas-split.mjs --fresh --record ../../docs/measurements/career-sepolia-alpha-2026-12-09T14-47-04-594Z.json
node career-report.mjs --career ../../docs/measurements/career-sepolia-alpha-2026-12-09T14-47-04-594Z.json --seeds ../../docs/measurements/seed-pool-sepolia-2026-12-09T14-42-24-663Z.json --split ../../docs/measurements/seed-pool-sepolia-2026-12-09T14-42-24-663Z.gas-split.json --split ../../docs/measurements/career-sepolia-alpha-2026-12-09T14-47-04-594Z.gas-split.json
```

These commands are for the m1 deployment as it was made. Since then the tools select the deployment explicitly with `--deployment m1|m2` (default `m1`; address and ABI always come as a pair: m1 = `tools/e2e/deployments/sepolia-game.json` + `deployments/abi-m1/ImagoGame.json`, moved there from `deployments/abi/` when the release candidate took over `deployments/sepolia.json` and `deployments/abi/`; the m1 summary is now `deployments/sepolia-m1.json`), and `deploy-game.mjs` only deploys new deployments (`--deployment m2`); it refuses m1.

## First game on Sepolia (ImagoGame M2)

Measured on 2026-12-09 (UTC), 16:11–17:07, Node v24.19.0, Windows 11, from `tools/e2e/`, alpha SDK `@zama-fhe/sdk@4.0.0-alpha.15` (`@fhevm/sdk` 0.14.8), `@fhevm/solidity` 0.14.9-2, ethers 6.17.0. RPC: `https://ethereum-sepolia-rpc.publicnode.com`. Contracts at commit `62e16cd` (clean), solc 0.8.27, optimizer 800 runs, EVM cancun. No contract change was needed. Frontend-facing deployment info under new names: `deployments/sepolia-m2.json`, ABIs in `deployments/abi-m2/` (`ImagoGame.json` is the contract ABI with the library events and errors; `BattleLib`, `ExitLib`, `CareerLib` alongside). `deployments/sepolia.json` and `deployments/abi/` are unchanged (m1).

Raw data in `docs/measurements/`: `seed-pool-sepolia-m2-2026-12-09T16-16-36-186Z.json` (pool seeds), `seed-pool-sepolia-m2-stock-2026-12-09T16-18-06-026Z.json` (stock seeds), `first-game-sepolia-m2-2026-12-09T16-24-57-418Z.json` (run 1), `first-game-sepolia-m2-2026-12-09T16-46-52-600Z.json` (run 2, with the negative checks), `backups-sepolia-m2-2026-12-09T16-48-34-077Z.json`, `dup-handles-check-sepolia-2026-12-09T16-11-49-843Z.json`, `verify-first-game-sepolia-m2-2026-12-09T17-07-11-637Z.json` (re-verification of run 1 by a separate process), and a `*.gas-split.json` next to each record with transactions.

### Contracts

Deployed once, in link order (`deploy-game.mjs --deployment m2`), each verified on Sourcify with `npx hardhat verify sourcify` (Hardhat 3.24.0). Every creation is above 2^24 in total (code deposit is state gas) and was accepted.

| Unit | Address | Links | Runtime bytes | Deploy estimate | Deploy gasUsed | Tx | Sourcify |
|---|---|---|---|---|---|---|---|
| `BattleLib` | [`0x4292c15a3a39c12540a6C9344fe8219c6D9632fA`](https://sepolia.etherscan.io/address/0x4292c15a3a39c12540a6C9344fe8219c6D9632fA) | – | 13,967 | 21,981,454 | 21,807,214 | [`0xd99d3b66…`](https://sepolia.etherscan.io/tx/0xd99d3b661765798e42973c5fb1bad234e725a1c1ca6529ba48be189227eb90d3) (block 12303247) | [exact match](https://sourcify.dev/server/repo-ui/11155111/0x4292c15a3a39c12540a6C9344fe8219c6D9632fA) |
| `ExitLib` | [`0x1320F69B5A6571f0BBC2D783c41Af8c3f3b114b7`](https://sepolia.etherscan.io/address/0x1320F69B5A6571f0BBC2D783c41Af8c3f3b114b7) | – | 8,161 | 12,928,786 | 12,825,826 | [`0xac0bb417…`](https://sepolia.etherscan.io/tx/0xac0bb4172564a023fba401da8b0c1d0bf7e7913bacfd7b977e668f7f2ed86054) (block 12303248) | [exact match](https://sourcify.dev/server/repo-ui/11155111/0x1320F69B5A6571f0BBC2D783c41Af8c3f3b114b7) |
| `CareerLib` | [`0x87C6B6fdBf3BeFc5329c5f06CD46C5530D389A35`](https://sepolia.etherscan.io/address/0x87C6B6fdBf3BeFc5329c5f06CD46C5530D389A35) | BattleLib, ExitLib | 18,013 | 28,284,412 | 28,060,542 | [`0x841752e7…`](https://sepolia.etherscan.io/tx/0x841752e7d4386be836a8e2e1438c7aaf07ed2eb077a067c846203ec5f362cf76) (block 12303249) | [match](https://sourcify.dev/server/repo-ui/11155111/0x87C6B6fdBf3BeFc5329c5f06CD46C5530D389A35) (partial: metadata hash differs) |
| `ImagoGame` | [`0x60aB2a416886EBAC33B56867edd25EFc433f2ffA`](https://sepolia.etherscan.io/address/0x60aB2a416886EBAC33B56867edd25EFc433f2ffA) | CareerLib, ExitLib | 12,727 | 20,388,394 | 20,226,697 | [`0xd4d2dba9…`](https://sepolia.etherscan.io/tx/0xd4d2dba9f3b5269f2868241aab9d19886aeb8919e7312f12758520b428e70a75) (block 12303250) | [match](https://sourcify.dev/server/repo-ui/11155111/0x60aB2a416886EBAC33B56867edd25EFc433f2ffA) (partial: metadata hash differs) |

Deploy total 82,920,279 gas = 0.0000049 ETH. Sanity at the game's block: `LIFESPAN` 6, `creatureCount` 0, `modeRules(0)` = (4, 2, 2, 3, 0), stock empty. Etherscan source verification not attempted (needs an API key).

### Wallets and seeds

| Role | Address |
|---|---|
| Deployer; free play for the backup demonstration | `0x34F7AfcF693e0F28F244fD2F145D2EAB78f74484` |
| Run 1 player (`PLAYER2`; never hatched on M2) | `0xBEE462bf16f85c1A283Fd53993B998EEcD58C505` |
| Run 2 player (`PLAYER3`, new; 0.05 ETH from the deployer, [`0x4ee004a5…`](https://sepolia.etherscan.io/tx/0x4ee004a5aa26b41a8680e85693652de999d6c23e88bd20dd45f69c99a9faef07)) | `0x83Cb0DC3c1731B6f47c03a7A29374bF6E3c84C53` |
| Seed owners `SEED1`, `SEED2`, `SEED3` | as in the m1 section |

- Pool seeds (`hatchSeed`, `seeds/test-seeds.json`, unchanged): creatures 1–6, same setups as on m1.
- First-game stock (`hatchSeedKind(1, …)`, new `seeds/test-stock.json`, 12 hand-listed setups, all validated before any encryption: sum 16, each ≤ 8, focus 0..3, present in `VALID_SETUPS`): creatures 7–18 = 6-2-6-2 Power, 5-3-5-3 Speed, 4-6-2-4 Armor, 4-4-2-6 Vitality (SEED1); 7-1-4-4 Power, 2-4-4-6 Vitality, 3-3-7-3 Speed, 5-5-1-5 Armor (SEED2); 8-2-2-4 Power, 2-7-3-4 Armor, 4-2-8-2 Speed, 3-4-3-6 Vitality (SEED3). `getStock()` after seeding: 7…18. 8 of them were reserved by the two first games; 4 are left.

### The first game, as a lone evaluator plays it

`first-game-run.mjs`: a wallet with `firstGameOpen == true` and no creatures; `hatch(0)`; six `battle`s, each carrying the previous battle's settlement (public decryption + KMS proof); the owner's private view user-decrypted after each battle (as the app shows it, and as input to the sign reader); final `settle` of battle 6; then `publish` with KMS proofs and the chain-only verification. Fixed setups per battle (listed below).

Run 1 (`PLAYER2`, creature 19; evolve as soon as the gate opens, guesses from `sign-reader.mjs`):

| Battle id | No. | Rival (id, kind) | Rival nature el./aff., setup | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|---|
| 1 | 1 | #20 tutorial 1 (−7 hit / −26 HP) | 1/2, 4-4-4-4 f1 | 1 | 5-3-4-4 f2 | – | win | 4 |
| 2 | 2 | #21 tutorial 2 (−5 / −18) | 1/3, 4-4-4-4 f2 | 2 | 4-4-4-4 f0 | – | win | 4 |
| 3 | 3 | #14 stock | 0/0, 5-5-1-5 f1 | 3 | 6-2-5-3 f1 | evolve (gate open after 2 wins), guess Fire/Power (reader p = 0.4997, tied with Water/Power) → **Radiant** | win | 4 |
| 4 | 4 | #7 stock | 2/2, 6-2-6-2 f0 | 3 | 4-3-4-5 f3 | (evolved) | win | 4 |
| 5 | 5 | #10 stock | 2/1, 4-4-2-6 f3 | 1 | 5-4-4-3 f0 | (evolved) | win | 4 |
| 6 | 6 | #18 stock | 3/0, 3-4-3-6 f3 | 2 | 6-3-4-3 f2 | (evolved) | win | 4 |

Final: 6 wins, 4 hearts, Radiant at battle 3 (element Fire, affinity Power), form 0, card x2 = 10, **career score x2 = 22 (11 points)**, Finished.

Run 2 (`PLAYER3`, creature 22; never evolves; battle 6 carries the sign reader's end-of-life guesses):

| Battle id | No. | Rival (id, kind) | Rival nature el./aff., setup | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|---|
| 7 | 1 | #23 tutorial 1 | 0/2, 4-4-4-4 f3 | 2 | 4-4-4-4 f1 | – | win | 4 |
| 8 | 2 | #24 tutorial 2 | 3/2, 4-4-4-4 f3 | 0 | 3-5-3-5 f3 | – | win | 4 |
| 9 | 3 | #17 stock | 0/2, 4-2-8-2 f2 | 3 | 5-3-6-2 f2 | – | loss | 3 |
| 10 | 4 | #12 stock | 2/0, 2-4-4-6 f3 | 1 | 6-2-4-4 f0 | – | loss | 2 |
| 11 | 5 | #9 stock | 0/0, 4-6-2-4 f1 | 2 | 4-5-3-4 f1 | – | win | 2 |
| 12 | 6 | #11 stock | 3/0, 7-1-4-4 f0 | 1 | 5-2-5-4 f2 | end-of-life guesses Earth/Armor (`EndOfLifeGuesses`; reader p = 1.0 from 5 battles) | win | 2 |

The final `settle` applied the automatic evolution: **Radiant** (`evolvedAt` 7, remaining 0), element Earth, form 5, card x2 = 6; 4 wins, **career score x2 = 14 (7 points)**, Finished. (Run 2 was paused after battle 1 for the backup demonstration and resumed.)

In both runs the final `settle` emitted `Retired` for the player (Finished) and its six rivals (`WithPlayer`: the two tutorial seeds and the four stock seeds) and `DiceRevealed` for its six battles, in one transaction.

### "6/6 verified" from chain events only

After the final `settle`, nothing from the run is used (no user decryption, no record): `publishHandles` of the creature, its six rivals and its six battles is public-decrypted with KMS proof and sent to `publish`; then every battle is recomputed from events alone — arena (`BattleFought`), seed kind (`SeedKind`), natures and seed setups (`CreaturePublished`), challenger setup and dice (`BattlePublished`), evolution (`Evolved` / `EndOfLifeGuesses` + `EvolutionSettled`) — with `battle(publishedBattleInput(…))` from `@imago/rules`, and compared with `BattleSettled.challengerWins`. The career fields (wins, hearts, class, card, score, `Retired.scoreX2`, element, form, and `evolve()` on the published nature and the public guesses) are compared with the `@imago/rules` career state machine (`newCareer("firstGame")`, `applyBattle`, `autoEvolve`).

| Run | Battles | Result | Career fields |
|---|---|---|---|
| 1 (creature 19) | 1–6 | **6/6 verified** immediately after `publish` | all equal |
| 2 (creature 22) | 7–12 | **6/6 verified** immediately after `publish` | all equal (automatic Radiant from the battle-6 guesses) |

In addition (not chain-only), the engine's private view equals the view the owner user-decrypted during the run in 12 of 12 battles.

Tutorial seeds on real FHE (battles 1, 2, 7, 8: 4 wins of 4): the engine with the tutorial `seedWeakening` reproduces every settled result. Without the weakening the engine gives the same winner in 3 of the 4; in battle 1 (run 1) it gives a loss, so that settled win is reproduced only with the weakening applied.

Publication: a first game publishes 140 values (creature 2 + six rivals × 7 + six battles × 16). The relayer did not answer any public-decryption request of more than 50 handles (51, 52, 56, 60, 63, 64, 96, 140 handles: no answer within 40–100 s; 44, 48, 49, 50: answered in 3–11 s), far below 2,048 bits (50 × 8 = 400 bits). `first-lib.mjs` therefore splits at 50 handles: 3 `publish` calls per first game (7 creatures = 44 handles; 3 battles = 48; 3 battles = 48). Duplicate handles: the tutorial seeds' 4-4-4-4 is one trivially encrypted handle, listed four times per seed; chunk 1 has 44 handles of which 37 are distinct. The request was sent with the duplicates, exactly as `publishHandles` lists them; the real KMS signed it and `publish` accepted the proof (both runs). `dup-handles-check.mjs` (on m1 handles) shows why de-duplicating the request would not work: a proof for `[e, a]` is rejected by `KMSVerifier.verifyDecryptionEIP712KMSSignatures` for the list `[e, a, e, e]` and vice versa; each proof verifies only for its own list.

### Transactions and signatures of one first game

Player's transactions: `hatch(0)` 1 + `battle` 6 + final `settle` 1 + `publish` 3 = **11 transactions** (11 wallet signatures) plus **1 EIP-712 signature** (the SDK's user-decryption permit, once per session; run 2 shows 2 because it ran in two processes). Gas: run 1 128,604,366, run 2 126,881,314. Cost at the gas prices of the runs (0.000024–0.000144 gwei): **0.0000038 ETH** (run 1) and 0.0000133 ETH (run 2). The same 128.6 M gas at 0.001 / 1 / 10 gwei: 0.000129 / 0.129 / 1.29 ETH. Without `publish` (8 txs): 126,805,365 gas (run 1).

Ordered transactions of run 1 (`PLAYER2`, creature 19):

| # | Function | Tx | Block | estimate | gasUsed | submit → receipt s |
|---|---|---|---|---|---|---|
| 1 | `hatch(0)` | [`0x024073e4…`](https://sepolia.etherscan.io/tx/0x024073e42d70c2dea5b83d68ea60567688e805e2651e90cf52440130fa94af19) | 12303303 | 17,152,432 | 16,882,126 | 4.55 |
| 2 | `battle` 1 vs tutorial #20 | [`0xe01d8f64…`](https://sepolia.etherscan.io/tx/0xe01d8f64a88b17273cbeeef18fb97ca0e5c4ebc452185b561abeee0cb34c829e) | 12303305 | 15,353,219 | 15,111,025 | 8.76 |
| 3 | `battle` 2 vs tutorial #21 (settles 1) | [`0x4ad1346f…`](https://sepolia.etherscan.io/tx/0x4ad1346f43e5a2904cb6bbb7e580b0c30bbe8ada697b247047023053bc7f0a3d) | 12303306 | 14,686,632 | 14,443,242 | 8.68 |
| 4 | `battle` 3 + evolve vs stock #14 (settles 2) | [`0x814bd7ae…`](https://sepolia.etherscan.io/tx/0x814bd7aeddc1a39663019cf72059fdfd2bbec97a1e58ba28e6a0da3486321bd1) | 12303309 | 17,364,345 | 17,067,392 | 20.85 |
| 5 | `battle` 4 vs stock #7 (settles 3) | [`0xaee1be00…`](https://sepolia.etherscan.io/tx/0xaee1be004b4b2700bcd758eb5eac87899f520ff55a628aca5054105f8b7264bd) | 12303311 | 15,894,743 | 15,644,572 | 4.54 |
| 6 | `battle` 5 vs stock #10 (settles 4) | [`0xcb5da4fb…`](https://sepolia.etherscan.io/tx/0xcb5da4fb3ac190fb5b64d4c6fb4798791da787636d4759383e30520a147d09d1) | 12303313 | 15,666,745 | 15,514,345 | 8.58 |
| 7 | `battle` 6 vs stock #18 (settles 5) | [`0x9b4a5993…`](https://sepolia.etherscan.io/tx/0x9b4a59930e395a7389b5c25bbd69888f55dae3ab1d1ffc8d1de63dc5cb942505) | 12303315 | 15,581,016 | 15,335,263 | 8.57 |
| 8 | `settle(6)` final: retires 19, 20, 21, 14, 7, 10, 18; dice of 1–6 | [`0xb922f60d…`](https://sepolia.etherscan.io/tx/0xb922f60d3330044d29d53f986d5d539a47b38fa02dd8c9a0955920cdae4d82d9) | 12303318 | 17,428,516 | 16,807,400 | 25.23 |
| 9 | `publish` 1/3 (creatures 19, 20, 21, 14, 7, 10, 18) | [`0x00ca43a3…`](https://sepolia.etherscan.io/tx/0x00ca43a3eaa1bba84ab6b848296e1b19af189448f487f6a89d9a535d82105757) | 12303400 | 609,388 | 597,567 | 8.62 |
| 10 | `publish` 2/3 (battles 1, 2, 3) | [`0xcf6250ba…`](https://sepolia.etherscan.io/tx/0xcf6250ba10bfd997e1e1a508d02b92ab7b2a06e0926813469116faf7f04de645) | 12303402 | 612,631 | 600,759 | 16.76 |
| 11 | `publish` 3/3 (battles 4, 5, 6) | [`0x49d889fa…`](https://sepolia.etherscan.io/tx/0x49d889fab00b6053ecd21ba65b01edb7ed52e6830e6d2010528c48c18afae2cc) | 12303403 | 612,546 | 600,675 | 4.45 |

Run 2 (`PLAYER3`): `hatch(0)` [`0x0785a813…`](https://sepolia.etherscan.io/tx/0x0785a8135451449106449118c9088fcf7e72747e4b3153752a97aa138fde38b2), battles [`0x26da862d…`](https://sepolia.etherscan.io/tx/0x26da862d535b8ea0d9e6937b325bf021bbce4d3beb30d6334c78208f68a6e968), [`0x316fb980…`](https://sepolia.etherscan.io/tx/0x316fb9808038715293b76fba9204d32d1b183a9606f842f56106a7a3a6ac3927), [`0x06ec638b…`](https://sepolia.etherscan.io/tx/0x06ec638b4d2ad423f2d1c19e17381b704dc797eb1edf52a23107282f19e5b461), [`0xbda25639…`](https://sepolia.etherscan.io/tx/0xbda2563940bd7c7e0da5d484696c09906621a63890d187cbc0530d3ac6f744d7), [`0xfe117d4d…`](https://sepolia.etherscan.io/tx/0xfe117d4da212040e4318cca4df64d6566461b800ab072ca94f5bed55829f78d4), battle 6 + end-of-life guesses [`0xf6c9021f…`](https://sepolia.etherscan.io/tx/0xf6c9021f17545ad894c6b717f18385c52384b1ab3488676068a62f57a0eaf131), final `settle` [`0x9ee2fe5c…`](https://sepolia.etherscan.io/tx/0x9ee2fe5c13ab2e58bdb3a41dff88839bf925d71aef111488c8964f275de5cfd1), `publish` [`0xa550170c…`](https://sepolia.etherscan.io/tx/0xa550170c5af99d7adde64f9b31b27635b62d78a6817e938d70246425b9ad526a), [`0x13b8df17…`](https://sepolia.etherscan.io/tx/0x13b8df179959cc48012ed65707f2da8a862d39d5d187a68e593ca820551e110d), [`0x4160af55…`](https://sepolia.etherscan.io/tx/0x4160af5593db2b99c31fc613e4dcf13d5c5aa930af3fd19148bb82043830c544).

### Gas

Estimate before sending vs. gasUsed; state vs. execution split with `gas-split.mjs` (method as in the m1 section: new storage slots × 97,920 = state gas; execution = gasUsed − state gas). For `publish`, reth's `eth_createAccessList` reports "execution reverted" although `eth_call` of the same call at the same block succeeds; the returned access list was used (`gas-split.mjs` now records this as `simulationNote`). `publish` creates no storage slot (events only).

| Transaction | n | eth_estimateGas | gasUsed | total % of 2^24 | new slots | state gas (est.) | execution gas (est.) | execution % of 2^24 |
|---|---|---|---|---|---|---|---|---|
| `hatchSeed` (pool seed) | 6 | 7,593,335 – 8,389,057 | 7,472,390 – 8,255,678 | 44.5 – 49.2% | 52 – 60 | 5,091,840 – 5,875,200 | 2,380,452 – 2,380,566 | 14.2% |
| `hatchSeedKind(1, …)` (stock seed) | 12 | 7,582,903 – 7,881,340 | 7,462,121 – 7,755,895 | 44.5 – 46.2% | 52 – 55 | 5,091,840 – 5,385,600 | 2,370,281 – 2,370,357 | 14.1% |
| `hatch(0)` (creature + 2 tutorial seeds) | 2 | 16,953,534 – 17,152,432 | 16,686,336 – 16,882,126 | 99.5 – 100.6% | 124 – 126 | 12,142,080 – 12,337,920 | 4,544,206 – 4,544,256 | 27.1% |
| `battle` 1 vs tutorial seed (no previous battle) | 2 | 15,253,756 – 15,353,219 | 15,013,117 – 15,111,025 | 89.5 – 90.1% | 88 – 89 | 8,616,960 – 8,714,880 | 6,396,145 – 6,396,157 | 38.1% |
| `battle` 2 vs tutorial seed + settle 1 | 2 | 14,674,434 – 14,686,632 | 14,431,130 – 14,443,242 | 86.0 – 86.1% | 77 – 78 | 7,539,840 – 7,637,760 | 6,805,482 – 6,891,290 | 40.6 – 41.1% |
| `battle` 3–6 vs stock seed + settle prev | 6 | 15,543,257 – 15,894,743 | 15,286,498 – 15,644,572 | 91.1 – 93.2% | 86 – 88 | 8,421,120 – 8,616,960 | 6,816,223 – 7,027,612 | 40.6 – 41.9% |
| `battle` 3 vs stock seed + evolve + settle 2 | 1 | 17,364,345 | 17,067,392 | 101.7% | 100 | 9,792,000 | 7,275,392 | 43.4% |
| `battle` 6 vs stock seed + end-of-life guesses + settle 5 | 1 | 16,459,556 | 16,200,076 | 96.6% | 95 | 9,302,400 | 6,897,676 | 41.1% |
| `settle` final (retires 7 creatures, opens 6 battles' dice) | 2 | 17,428,516 – 17,522,498 | 16,807,400 – 16,866,133 | 100.2 – 100.5% | 132 | 12,925,440 | 3,881,960 – 3,940,693 | 23.1 – 23.5% |
| `publish` (one chunk, ≤ 50 handles) | 6 | 609,352 – 612,631 | 597,531 – 600,759 | 3.6% | 0 | 0 | 597,531 – 600,759 | 3.6% |
| `hatch(1)` (free play) | 14 | 3,212,759 – 3,521,294 | 3,160,260 – 3,464,070 | 18.8 – 20.6% | 25 – 28 | 2,448,000 – 2,741,760 | 712,260 – 722,310 | 4.2 – 4.3% |
| `battle` (free play, first battle, vs backup) | 1 | 16,162,392 | 15,906,645 | 94.8% | 97 | 9,498,240 | 6,408,405 | 38.2% |

- Highest execution share: the evolution battle, 7.28 M = 43.4% of 2^24. `hatch(0)`, the evolution battle and the final `settle` exceed 2^24 in total gas (state gas) and were accepted.
- The final `settle` makes 132 handles publicly decryptable in one transaction (132 new ACL slots; one more `AllowedForDecryption` entry was already set).

### Timings (seconds; 12 first-game battles of both runs)

| Step | n | min / median / max |
|---|---|---|
| Encrypt setup (5 values, 1 proof) | 12 | 3.74 / 3.97 / 13.39 |
| `battle` submit → receipt (1 confirmation) | 12 | 4.54 / 8.72 / 29.14 |
| Receipt → settlement values public-decrypted with proof | 12 | 6.40 / 10.08 / 13.10 |
| Receipt → own private view user-decrypted (9 handles) | 12 | 8.29 / 10.63 / 13.57 |
| **Click → result** (encrypt + submit→receipt + receipt→both) | 12 | **20.85 / 25.13 / 51.77** |
| Click → result, wall clock incl. `eth_estimateGas` (run 2) | 6 | 21.20 / 30.18 / 52.09 |
| `eth_estimateGas` before `battle` (run 2) | 6 | 0.11 / 0.14 / 0.24 |
| Final `settle` submit → receipt | 2 | 16.67 / 20.95 / 25.23 |
| `publish`: public decryption with proof (per chunk of 44–48 handles) | 6 | 6.63 / 8.76 / 10.68 |
| `publish` submit → receipt | 6 | 4.45 / 12.64 / 25.01 |
| Chain-only verification (logs + engine, 6 battles) | 2 | 0.89 / 2.44 / 3.98 |

Click → result per battle: run 1 35.35, 23.85, 36.81, 20.85, 23.68, 23.56; run 2 34.85, 51.77, 21.60, 26.42, 33.42, 20.97. Public decryption needed 1 attempt in 8 of 12 battles (max 2), user decryption 1 attempt in 7 of 12 (max 3); the errors before success were the known post-receipt ones (`AclPublicDecryptionError … not allowed for public decryption`, `AclUserDecryptionError Dapp contract … is not authorized`, `NotEntitledError`), all cleared on retry.

**Wall clock of a complete first game without pauses** (run 1, no negative checks): `hatch(0)` click → final `settle` receipt 198.2 s; publish (3 × public decryption + 3 txs) 55.7 s; verification 4.0 s; total **257.9 s (4 min 18 s)**. (Publish and verification ran in a resumed process after the first attempt waited on a 140-handle request that the relayer never answered; the total adds the measured parts.)

### Backup opponents (free play, deployer)

While creature 22 (run 2, after battle 1) was in the pool (pool 1–6 seeds + 22), the deployer hatched free-play creatures (`hatch(1)`, 14 txs, creatures 25–38) until one drew 22 as its primary: creature 38. None of the 42 drawn candidates of the 14 hatches was a first-game rival (tutorial or stock seed, or reserved).

| | `getCreature(38).candidates` | `.opponent` | Candidate status |
|---|---|---|---|
| After hatch ([`0x43f58dac…`](https://sepolia.etherscan.io/tx/0x43f58dacf7895a6d17d4934b07304a669db8dca9a76ee40f9082dcab6b4b8224)) | [22, 1, 2] | 22 | 22 active (player creature of `PLAYER3`), 1 and 2 active pool seeds |
| After run 2's final `settle` retired 22 | [22, 1, 2] | **1** | 22 Retired (Finished) |
| After battle 13 | [1, 2, 3] (new selection) | 1 | all active |

`rematch(38)` before the battle: reverts `OpponentStillAvailable(38)`. The battle ([`0x533d3651…`](https://sepolia.etherscan.io/tx/0x533d3651eed897f65f465badcca5cf86c7694ed7606283f036f17ac4cb1a5134), battle 13, 15,906,645 gas) fought **seed 1 = backup 1**, without `rematch`; result: loss (valid).

### Negative checks (run 2, on Sepolia; staticCall pinned to the newest receipt block + estimateGas)

| Check | Result |
|---|---|
| Second `hatch(0)` from the same wallet | reverts `FirstGameUsed()` |
| `popSeed(23)` (active reserved tutorial seed) | reverts `SeedReserved(23)` |
| `popSeed(17)` (stock seed reserved for battle 3) | reverts `SeedReserved(17)` |
| Reserved rivals offered to anyone else | tutorial seeds 23, 24 in no pool and not in the stock; stock seed 17 left `getStock()` at reservation (`reservedFor` 22); 14 free-play hatches drew 42 candidates, none reserved |
| `revealDice(7)` mid-career | reverts `NotBothRetired(7)` |
| `publish([], [7])` mid-career | reverts `NotRetired(22)` |
| `publish([23], [])` mid-career | reverts `NotRetired(23)` |
| Public decryption of battle 7's dice mid-career | refused: `AclPublicDecryptionError 3 handles are not allowed for public decryption` |
| Public decryption of tutorial seed 23's nature and focus | refused: `AclPublicDecryptionError 2 handles are not allowed …` |
| Owner user-decrypts its own nature after hatch, and again before battle 6 (unevolved, 5 battles) | refused both times: `NotEntitledError [NOT_ENTITLED] Account 0x83Cb…4C53 is not entitled …` |
| Public decryption of that nature after hatch | refused: `AclPublicDecryptionError 2 handles are not allowed …` |
| `publish` of chunk 1 with one cleartext word changed (element 2 → 3), real proof | reverts `KMSInvalidSigner(0xF9440734bFE03899383883255b14EcCf9D855C2D)` |
| `revealDice(7)` after the career | reverts `DiceAlreadyRevealed(7)` (opened by the final `settle`) |

Right after the hatch, `estimateGas` of the second `hatch(0)` and of `popSeed(23)` ran on a node that did not have the hatch block yet (estimate 16,953,539; `UnknownCreature(23)`); repeated at block 12303427 both revert (`FirstGameUsed()`, `SeedReserved(23)`).

### Cost

Run 1 first game (11 txs): 0.0000038 ETH; run 2: 0.0000133 ETH; deploy 0.0000049 ETH; seeds (18 txs, paid by the seed wallets) and backup demonstration (15 txs) at the same order of magnitude. Deployer balance 1.12991076 ETH before the deploy, 0.77989963 ETH at the end; of the difference, 0.05 ETH went to `PLAYER3` and 0.3 ETH to `0xb5a51A330BeFB2365ce70Ba7f393fEC6F9957744` (block 12303333, [`0xa7408101…`](https://sepolia.etherscan.io/tx/0xa7408101fdefb93ebeab749123fb290866e228e30d516a75407edebb68fa7e31); not sent by these scripts).

### Commands

```bash
cd contracts
node scripts/new-wallet.mjs PLAYER3_PRIVATE_KEY
cd ../tools/e2e
node send-test-eth.mjs 0x83Cb0DC3c1731B6f47c03a7A29374bF6E3c84C53 0.05
node dup-handles-check.mjs --deployment m1 --creature 8
node deploy-game.mjs --deployment m2 --dry-run
node deploy-game.mjs --deployment m2                       # deploys, links, verifies on Sourcify, writes m2 files
node seed-pool.mjs --deployment m2 --check && node seed-pool.mjs --deployment m2
node seed-pool.mjs --deployment m2 --file seeds/test-stock.json --check
node seed-pool.mjs --deployment m2 --file seeds/test-stock.json
node first-game-run.mjs --deployment m2 --player PLAYER2_PRIVATE_KEY            # run 1
node first-game-run.mjs --deployment m2 --player PLAYER2_PRIVATE_KEY --resume ../../docs/measurements/first-game-sepolia-m2-2026-12-09T16-24-57-418Z.json
node first-game-run.mjs --deployment m2 --player PLAYER3_PRIVATE_KEY --no-evolve --negative --pause-after 1   # run 2
node backups-run.mjs --deployment m2 --phase select --target 22
node first-game-run.mjs --deployment m2 --player PLAYER3_PRIVATE_KEY --no-evolve --negative --resume ../../docs/measurements/first-game-sepolia-m2-2026-12-09T16-46-52-600Z.json
node backups-run.mjs --deployment m2 --phase fight --record ../../docs/measurements/backups-sepolia-m2-2026-12-09T16-48-34-077Z.json
node verify-first-game.mjs --deployment m2 --creature 19                         # re-verification from events, anyone
node gas-split.mjs --record ../../docs/measurements/<record>.json                 # for each record above
node first-game-report.mjs --run <run 1> --run <run 2> --seeds <pool> --seeds <stock> --backups <backups> --split <each gas-split>
```

## Release candidate on Sepolia

Measured on 2026-12-09 (UTC), 17:55–18:24, Node v24.19.0, Windows 11, from `tools/e2e/`, alpha SDK `@zama-fhe/sdk@4.0.0-alpha.15`, ethers 6.17.0. RPC: `https://ethereum-sepolia-rpc.publicnode.com`. Contracts at commit `9388add` (clean: packed handles, contract-minted first-game rivals), solc 0.8.27, optimizer 800 runs, EVM cancun. No contract change was needed.

This deployment was what the web app read until the final deployment (next section) replaced it; its files are now `deployments/sepolia-rc.json` and `deployments/abi-rc/` (at the time: `deployments/sepolia.json` and `deployments/abi/`; `ImagoGame.json` = the artifact ABI, which includes the library events and errors; `BattleLib.json` (empty ABI, as in the artifact), `ExitLib.json`, `CareerLib.json` alongside). The previous m1 files moved to `deployments/sepolia-m1.json` and `deployments/abi-m1/`; `deployments/sepolia-m2.json` and `deployments/abi-m2/` are unchanged. Tool record: `tools/e2e/deployments/sepolia-game-rc.json`. The tools select it with `--deployment rc`.

Raw data in `docs/measurements/` (each with a `*.gas-split.json` next to it): `seed-pool-sepolia-rc-2026-12-09T17-58-51-573Z.json` (pool seeds), `seed-pool-sepolia-rc-stock-2026-12-09T18-01-12-035Z.json` (stock seeds), `first-game-sepolia-rc-2026-12-09T18-04-13-369Z.json` (game a), `first-game-sepolia-rc-2026-12-09T18-08-07-755Z.json` (game b, with the negative checks), `first-game-sepolia-rc-2026-12-09T18-18-56-772Z.json` (game c), `first-game-sepolia-rc-2026-12-09T18-11-02-499Z.json` (game d, see below), `free-play-sepolia-rc-2026-12-09T18-23-05-310Z.json`, `verify-first-game-sepolia-rc-2026-12-09T18-27-58-662Z.json` (re-verification of game c by a separate process: 6/6). The m2 deployment stays readable with its own ABI (`verify-first-game.mjs --deployment m2 --creature 19`: 6/6).

### Contracts

Deployed once, in link order (`deploy-game.mjs --deployment rc`), each verified on Sourcify with `npx hardhat verify sourcify` (Hardhat 3.24.0). Creations above 2^24 in total gas were accepted (code deposit is state gas), as before.

| Unit | Address | Links | Runtime bytes | Deploy estimate | Deploy gasUsed | Tx | Sourcify |
|---|---|---|---|---|---|---|---|
| `BattleLib` | [`0x8CCd2Ee9AAdf4959507b9b1C0A6845812db1AeEe`](https://sepolia.etherscan.io/address/0x8CCd2Ee9AAdf4959507b9b1C0A6845812db1AeEe) | – | 16,271 | 25,572,835 | 25,370,316 | [`0xec03bd4a…`](https://sepolia.etherscan.io/tx/0xec03bd4a83ca5903e61e8a5665d9231f520e66ee81d69c874df89c0c644ce202) (block 12303729) | [exact match](https://sourcify.dev/server/repo-ui/11155111/0x8CCd2Ee9AAdf4959507b9b1C0A6845812db1AeEe) |
| `ExitLib` | [`0xE49A83854F36117cd18c54F83B50428Da89229d0`](https://sepolia.etherscan.io/address/0xE49A83854F36117cd18c54F83B50428Da89229d0) | – | 8,313 | 13,165,709 | 13,060,884 | [`0xc030242b…`](https://sepolia.etherscan.io/tx/0xc030242b4e6f5273acbc6a6cf9e682da858f4af9458455a3a5d65417eb0e3170) (block 12303730) | [exact match](https://sourcify.dev/server/repo-ui/11155111/0xE49A83854F36117cd18c54F83B50428Da89229d0) |
| `CareerLib` | [`0xDE93337338846689035717eF52aD72b2A785BE02`](https://sepolia.etherscan.io/address/0xDE93337338846689035717eF52aD72b2A785BE02) | BattleLib, ExitLib | 18,148 | 28,494,067 | 28,268,546 | [`0x12113138…`](https://sepolia.etherscan.io/tx/0x12113138f2dcccc393a77586c40e9395acebe1c185740b136e82204e52baa9ac) (block 12303732) | [match](https://sourcify.dev/server/repo-ui/11155111/0xDE93337338846689035717eF52aD72b2A785BE02) (partial: metadata hash differs) |
| `ImagoGame` | [`0xb43690A9e317E6E34d903D776563e5281769856f`](https://sepolia.etherscan.io/address/0xb43690A9e317E6E34d903D776563e5281769856f) | CareerLib, ExitLib | 12,352 | 19,803,930 | 19,646,835 | [`0xe85e0695…`](https://sepolia.etherscan.io/tx/0xe85e06957d53d1d874bffd298e097167f70309e3dfcfddaf27afa1c117c3fd5a) (block 12303733) | [match](https://sourcify.dev/server/repo-ui/11155111/0xb43690A9e317E6E34d903D776563e5281769856f) (partial: metadata hash differs) |

Deploy total 86,346,581 gas = 0.0000233 ETH. Sanity at the game's block: `LIFESPAN` 6, `creatureCount` 0, `modeRules(0)` = (4, 2, 2, 3, 0), `stockCount` 0, `SEED_MINTED` 4. Etherscan source verification not attempted (needs an API key).

### Wallets and seeds

| Role | Address |
|---|---|
| Deployer; first game (d); free play | `0x34F7AfcF693e0F28F244fD2F145D2EAB78f74484` |
| Game (a) player `PLAYER2` | `0xBEE462bf16f85c1A283Fd53993B998EEcD58C505` |
| Game (b) player `PLAYER3` | `0x83Cb0DC3c1731B6f47c03a7A29374bF6E3c84C53` |
| Game (c) player `PLAYER4` (new; 0.02 ETH from the deployer, [`0xd39615ad…`](https://sepolia.etherscan.io/tx/0xd39615add393a2b634765bbb4cf5996a7c9d650d272d1d2e73583d6aa74bd8a9)) | `0x51f867B129AcFa90cB7AfC9627b72cC27b027393` |
| Seed owners `SEED1`, `SEED2`, `SEED3` | `0x6E9e36E05Ad61b2BDd3626189e19550757fe03F7`, `0x5B2Be4DE13e08662dc4153F811489772820A8ccd`, `0x078Ff2fDb58fb8F63Dc6d374735Ce71FFc26f561` |

No player wallet had hatched on this contract before its game (`firstGameOpen` true, `creaturesOf` empty, checked by the script).

- Pool seeds (`hatchSeed`, `seeds/test-seeds.json`): creatures 1–6, same setups as on m1/m2.
- First-game stock (`hatchSeedKind(1, …)`, the first 8 entries of `seeds/test-stock.json` via `--count 8`, all validated before any encryption): creatures 7–14 = 6-2-6-2, 5-3-5-3, 4-6-2-4, 4-4-2-6 (SEED1); 7-1-4-4, 2-4-4-6, 3-3-7-3, 5-5-1-5 (SEED2).

Order of play, chosen so that the 8 stock seeds run out in the middle of game (b): (a) used 4 stock seeds (8 → 4); (b) played battles 1–3 and paused (rivals of battles 3 and 4 reserved: 4 → 2); (d), an extra full first game by the deployer, took the last 2 (2 → 0) and then met two minted rivals; (b) resumed and met two minted rivals; (c) started with the stock empty. A first game reserves one stock seed per battle 3–6, so with 8 seeds (a) + (b) alone could not empty the stock before (c); hence (d).

### The three first games (and game d)

Same procedure as in the M2 section (`first-game-run.mjs --deployment rc`): `hatch(0)`, six `battle`s each carrying the previous battle's settlement (public decryption + KMS proof of `[winner, valid]`, or `[winner, valid, evolution code]` after an evolution battle), the owner's view user-decrypted after each battle (2 handles: shared `euint64` + own `euint16`, decoded with `unpackView` / `viewFor`), final `settle` of battle 6, then one `publish` and the chain-only verification.

Game (a), `PLAYER2`, creature 15; stock available; evolve when the gate opens (guesses from `sign-reader.mjs`):

| Battle id | No. | Rival (kind) | Rival nature el./aff., setup-focus | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|---|
| 1 | 1 | #16 tutorial 1 | 1/0, 4-4-4-4-0 | 0 | 5-3-4-4 f2 | – | win | 4 |
| 2 | 2 | #17 tutorial 2 | 2/2, 4-4-4-4-3 | 2 | 4-4-4-4 f0 | – | win | 4 |
| 3 | 3 | #9 stock | 2/1, 4-6-2-4-1 | 2 | 6-2-5-3 f1 | evolve (gate open after 2 wins), guess Grass/Armor (reader p = 0.173 from 2 battles) → **Plain** | loss | 3 |
| 4 | 4 | #8 stock | 0/0, 5-3-5-3-2 | 0 | 4-3-4-5 f3 | (evolved) | loss | 2 |
| 5 | 5 | #14 stock | 3/3, 5-5-1-5-1 | 1 | 5-4-4-3 f0 | (evolved) | win | 2 |
| 6 | 6 | #12 stock | 1/1, 2-4-4-6-3 | 3 | 6-3-4-3 f2 | (evolved) | loss | 1 |

Final: nature Grass/Vitality; 3 wins, 1 heart, Plain at battle 3, card x2 = 2, **score x2 = 8 (4 points)**, Finished.

Game (b), `PLAYER3`, creature 18; stock for battles 3–4, then empty: battles 5–6 against minted rivals; never evolves, battle 6 carries the end-of-life guesses; negative checks on the way (paused after battle 3 while game d drained the stock):

| Battle id | No. | Rival (kind) | Rival nature el./aff., setup-focus | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|---|
| 7 | 1 | #19 tutorial 1 | 3/0, 4-4-4-4-1 | 1 | 4-4-4-4 f1 | – | win | 4 |
| 8 | 2 | #20 tutorial 2 | 0/2, 4-4-4-4-1 | 3 | 3-5-3-5 f3 | – | win | 4 |
| 9 | 3 | #7 stock | 2/1, 6-2-6-2-0 | 1 | 5-3-6-2 f2 | – | loss | 3 |
| 16 | 4 | #11 stock (this tx minted #26) | 2/2, 7-1-4-4-0 | 3 | 6-2-4-4 f0 | – | win | 3 |
| 17 | 5 | #26 **minted** (drawn in this tx; minted #27) | 2/3, 6-0-6-4-2 | 2 | 4-5-3-4 f1 | – | loss | 2 |
| 18 | 6 | #27 **minted** (drawn in this tx) | 1/0, 6-0-6-4-2 | 0 | 5-2-5-4 f2 | end-of-life guesses Water/Speed (`EndOfLifeGuesses`; reader p = 0.977 from 5 battles) | win | 2 |

Final: nature Water/Speed; the final `settle` applied the automatic evolution: **Radiant** (`evolvedAt` 7), element Water, form 6, card x2 = 6; 4 wins, **score x2 = 14 (7 points)**, Finished.

Game (c), `PLAYER4`, creature 28; stock empty from the start (battles 3–6 against minted rivals); evolve at the last possible moment (battle 6):

| Battle id | No. | Rival (kind) | Rival nature el./aff., setup-focus | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|---|
| 19 | 1 | #29 tutorial 1 | 3/1, 4-4-4-4-3 | 0 | 3-4-4-5 f3 | – | win | 4 |
| 20 | 2 | #30 tutorial 2 (this tx minted #31) | 1/1, 4-4-4-4-0 | 3 | 5-4-3-4 f0 | – | win | 4 |
| 21 | 3 | #31 **minted** (drawn in this tx; minted #32) | 3/0, 3-5-2-6-0 | 2 | 4-2-6-4 f2 | – | loss | 3 |
| 22 | 4 | #32 **minted** (drawn in this tx; minted #33) | 2/3, 4-4-4-4-0 | 1 | 6-3-3-4 f0 | – | loss | 2 |
| 23 | 5 | #33 **minted** (drawn in this tx; minted #34) | 1/3, 1-6-1-8-3 | 3 | 4-4-5-3 f1 | – | loss | 1 |
| 24 | 6 | #34 **minted** (drawn in this tx) | 0/0, 2-4-2-8-0 | 2 | 5-3-3-5 f3 | evolve in battle 6, guess Fire/Armor (reader p = 0.305 from 5 battles) → **Radiant** | win | 1 |

Final: nature Fire/Armor; 3 wins, 1 heart, Radiant at battle 6 (remaining 0), form 1, card x2 = 7, **score x2 = 13 (6.5 points)**, Finished.

Game (d), deployer, creature 21 (extra game to empty the stock; evolve when the gate opens): battles 10–15 vs tutorial #22 (win), tutorial #23 (win), stock #13 + evolve guess Grass/Armor → **Scarred** (win), stock #10 (loss; this tx minted #24), **minted** #24 (6-0-6-4-1, drawn in that tx; minted #25; win), **minted** #25 (3-5-2-6-3, drawn in that tx; loss). Final: nature Water/Vitality, 4 wins, 2 hearts, card x2 = −10, score x2 = −2, Finished.

In every game the final `settle` emitted `Retired` for the player (Finished) and its six rivals (`WithPlayer`: tutorial, stock and minted alike) and `DiceRevealed` for its six battles, in one transaction.

### "6/6 verified" from chain events only

After the final `settle`, one `publishHandles` request of 32 handles (7 creatures × element + affinity, 6 rival packed setups, 6 battle packed setups, 6 packed dice; 1,072 bits; no duplicates) was public-decrypted with KMS proof and sent in **one** `publish`; then every battle was recomputed from events alone (`BattleFought`, `SeedKind`, `CreaturePublished`, `BattlePublished`, `Evolved` / `EndOfLifeGuesses` + `EvolutionSettled`) with `battle(publishedBattleInput(…))` from `@imago/rules` and compared with `BattleSettled.challengerWins`; the career fields with the `@imago/rules` career state machine.

| Game | Battles | Rivals | Result | Career fields |
|---|---|---|---|---|
| (a) creature 15 | 1–6 | 2 tutorial, 4 stock | **6/6 verified** immediately after `publish` | all equal |
| (b) creature 18 | 7, 8, 9, 16, 17, 18 | 2 tutorial, 2 stock, 2 minted | **6/6 verified** immediately after `publish` | all equal (automatic Radiant) |
| (c) creature 28 | 19–24 | 2 tutorial, 4 minted | **6/6 verified** immediately after `publish` | all equal |
| (d) creature 21 | 10–15 | 2 tutorial, 2 stock, 2 minted | **6/6 verified** immediately after `publish` | all equal |

In addition (not chain-only), the engine's private view equals the view the owner user-decrypted from the two packed handles during the run in 24 of 24 battles. Publication needed 1 decryption attempt in 3 of 4 games (game c: 2, the first answered "10 handles are not allowed for public decryption" right after the settle receipt).

### Minted rivals

8 rivals were minted by the contract (`SeedKind` kind 4): #24, #25 (game d), #26, #27 (game b), #31–#34 (game c). Each was created (`SeedKind`) in the transaction of the previous battle, and drawn (`SeedSealed` with its packed setup handle) in the transaction of the battle that fought it (same block as its `BattleFought` in all 8). After `publish`, each published setup is an entry of `MINTED_RIVAL_SETUPS`, and the engine reproduced each of those battles:

| Rival | Game, battle id | Published nature el./aff. | Published setup-focus | `MINTED_RIVAL_SETUPS` index | Engine = settled |
|---|---|---|---|---|---|
| #24 | (d) 14 | 1/3 | 6-0-6-4-1 | 4 | yes |
| #25 | (d) 15 | 3/3 | 3-5-2-6-3 | 5 | yes |
| #26 | (b) 17 | 2/3 | 6-0-6-4-2 | 4 | yes |
| #27 | (b) 18 | 1/0 | 6-0-6-4-2 | 4 | yes |
| #31 | (c) 21 | 3/0 | 3-5-2-6-0 | 5 | yes |
| #32 | (c) 22 | 2/3 | 4-4-4-4-0 | 2 | yes |
| #33 | (c) 23 | 1/3 | 1-6-1-8-3 | 0 | yes |
| #34 | (c) 24 | 0/0 | 2-4-2-8-0 | 6 | yes |

Entries that appeared: 0, 2, 4 (3 times), 5 (twice), 6. Not seen in 8 draws: 1, 3, 7.

### Free play (deployer, creature 35)

`free-play-run.mjs --deployment rc --player DEPLOYER_PRIVATE_KEY`: `hatch(1)`, battle 25 vs pool seed #5 (SEED3), battle 26 vs pool seed #5 carrying the settlement of 25, then `settle(26)` on its own. Both wins (valid).

| Battle | Arena | Challenger view (from `shared` + `ownChallenger`) | Defender view (SEED3, from `shared` + `ownDefender`) | Consistent with the public winner |
|---|---|---|---|---|
| 25 | 2 | rival strikes first, 6 strikes, own hits 14–15 / 14–15 / 16–17, received 10–11 / 10–11 / 14–15 crit, own bars 3/3/2, neutral, no "Attuned!" | `shared` equal to the challenger's decryption; bars 3/2/1 | yes |
| 26 | 0 | rival strikes first, 6 strikes, own hits 16–17 / 18–19 / 18–19, received 14–15 ×3, own bars 3/2/1, neutral | `shared` equal; bars 3/2/0 (fainted by the 6th strike) | yes |

The engine comparison was not possible: the free-play creature and seed #5 are still active (natures not public).

### Gas: real vs. local estimate

Real eth_estimateGas and gasUsed on Sepolia, state/execution split with `gas-split.mjs` (new storage slots × 97,920 = state gas, as measured on Sepolia; execution = gasUsed − state gas). "Local estimate" is the "Sepolia total est." column of `docs/measurements.md` (execution gas on the mock + 105,000 × new slots).

| Transaction | n | Local estimate | eth_estimateGas | **gasUsed** | new slots (game + ACL) | execution gas | execution % of 2^24 |
|---|---|---|---|---|---|---|---|
| `hatch(0)` (creature + 2 tutorial seeds) | 4 | 4,034,027 | 3,421,851 – 3,620,753 | 3,366,085 – 3,561,879 | 27 – 29 | 722,199 – 722,249 | 4.3% |
| `hatch(1)` (free play) | 1 | 1,415,576 | 975,386 | 957,742 | 7 | 272,302 | 1.6% |
| `battle` 1 vs tutorial seed 1 | 4 | 11,215,343 | 10,681,657 – 10,781,152 | 10,512,457 – 10,610,401 | 32 – 33 | 7,379,017 – 7,379,041 | 44.0% |
| `battle` 2 vs tutorial seed 2 + settle 1 | 3 | 10,249,894 | 10,088,961 – 10,102,374 | 9,905,789 – 9,930,597 | 21 – 22 | 7,751,549 – 7,874,277 | 46.2 – 46.9% |
| `battle` 2 vs tutorial seed 2 + settle 1 + mint next rival (stock empty) | 1 | 10,502,705 | 10,305,288 | 10,141,968 | 24 | 7,791,888 | 46.4% |
| `battle` vs stock seed + settle prev | 4 | 9,444,132 | 9,257,523 – 9,525,976 | 9,085,747 – 9,363,221 | 24 – 26 | 6,730,766 – 6,817,301 | 40.1 – 40.6% |
| `battle` vs stock seed + settle prev + mint next rival | 2 | – | 9,560,219 – 9,728,527 | 9,408,541 – 9,574,219 | 28 | 6,666,781 – 6,832,459 | 39.7 – 40.7% |
| `battle` vs stock seed + evolve + settle prev | 2 | 10,747,233 (free-play evolve row) | 10,589,142 – 10,602,669 | 10,363,303 – 10,411,475 | 34 | 7,034,023 – 7,082,195 | 41.9 – 42.2% |
| **`battle` vs minted rival drawn in this tx + mint next rival + settle prev** (worst case of the table) | 5 | 11,424,297 | 11,136,801 – 11,279,969 | 10,960,489 – 11,219,344 | 30 – 31 | 8,022,889 – 8,183,824 | 47.8 – 48.8% |
| `battle` 6 vs minted rival drawn in this tx + settle prev | 1 | – | 11,003,103 | 10,828,880 | 28 | 8,087,120 | 48.2% |
| `battle` 6 vs minted rival drawn in this tx + end-of-life guesses + settle prev | 1 | 11,668,604 | 11,337,658 | 11,158,212 | 31 | 8,122,692 | 48.4% |
| **`battle` 6 vs minted rival drawn in this tx + evolve + settle prev** | 1 | – | 12,085,723 | **11,882,968** | 36 | 8,357,848 | 49.8% |
| final `settle` (first game: retires 7, opens 6 dice; game b: + automatic evolution) | 4 | 4,890,173 | 4,745,512 – 4,881,142 | 4,546,190 – 4,697,940 | 32 – 33 | 1,412,750 – 1,466,580 | 8.4 – 8.7% |
| `publish` (one first game, 32 handles) | 4 | 529,897 | 656,837 – 656,885 | 644,274 – 644,322 | 0 | 644,274 – 644,322 | 3.8% |
| `battle` free play, first battle | 1 | 10,547,017 | 9,858,883 | 9,693,402 | 35 | 6,266,202 | 37.3% |
| `battle` free play + settle prev | 1 | 9,311,301 | 9,095,649 | 8,953,230 | 24 | 6,603,150 | 39.4% |
| `settle` free play (not final) | 1 | – | 414,471 | 405,695 | 0 | 405,695 | 2.4% |
| `hatchSeed` (pool seed) | 6 | 5,061,772 | 4,625,536 – 5,421,293 | 4,550,962 – 5,334,286 | 26 – 34 | 2,005,006 – 2,005,106 | 12.0% |
| `hatchSeedKind(1, …)` (stock seed) | 8 | 5,424,990 | 4,615,141 – 4,913,542 | 4,540,734 – 4,834,468 | 26 – 29 | 1,994,788 – 1,994,862 | 11.9% |

- **Highest total gasUsed of any player-facing transaction: 11,882,968** (game c, battle 6 + evolve vs a minted rival drawn in the same transaction + settlement of battle 5) = 70.8% of 2^24. Every player transaction is below 2^24 = 16,777,216 in total, below the 12,000,000 target and below the 14,000,000 limit. Highest execution share: the same transaction, 8,357,848 = 49.8% of 2^24.
- Every row with a local estimate came in at or below it, except `publish` (+114k: the 32-handle proof as calldata) and the first pool seed (5,334,286 vs 5,061,772: it creates the pool's storage).
- No transaction in these runs fought a minted rival that had been drawn earlier: each minted rival defends once, in the battle that draws it.

### Timings (seconds; 24 first-game battles of the four games)

| Step | n | min / median / max |
|---|---|---|
| Encrypt setup (5 values, 1 proof) | 24 | 3.68 / 3.97 / 17.43 |
| `battle` submit → receipt (1 confirmation) | 24 | 4.46 / 8.65 / 29.06 |
| Receipt → settlement values public-decrypted with proof | 24 | 9.20 / 11.65 / 15.69 |
| Receipt → own view user-decrypted (2 handles) | 24 | 8.72 / 11.65 / 15.05 |
| **Click → result** (encrypt + submit→receipt + receipt→both) | 24 | **20.12 / 24.34 / 47.38** |
| Click → result, wall clock incl. `eth_estimateGas` | 24 | 20.36 / 24.59 / 47.71 |
| `eth_estimateGas` before `battle` | 24 | 0.10 / 0.12 / 0.24 |
| Final `settle` submit → receipt | 4 | 8.54 / 12.68 / 12.76 |
| `publish`: public decryption with proof (32 handles) | 4 | 6.15 / 6.20 / 9.73 |
| `publish` submit → receipt | 4 | 12.66 / 14.75 / 24.96 |
| Chain-only verification (logs + engine) | 4 | 0.81 / 0.83 / 2.42 |

Click → result per battle: (a) 36.05, 33.76, 26.38, 20.12, 24.06, 24.15; (b) 29.64, 21.32, 21.07, 43.22, 45.43, 42.91 (battles 4–6 after the resume: submit → receipt 12.8, 29.1, 25.0 s); (c) 36.81, 24.41, 22.27, 24.28, 21.40, 36.54; (d) 47.38, 23.02, 24.11, 21.85, 24.49, 22.51. Public decryption needed 1 attempt in 22 of 24 battles (max 2; the errors before success were the known post-receipt ones and one `RelayerRequestFailedError … internal_server_error`), user decryption 1 attempt in 23 of 24 (max 2).

**Wall clock of a complete first game without pauses** (`hatch(0)` click → final `settle` receipt + publish + verification, one process, no negative checks): (a) 195.1 + 20.8 + 2.4 = **218.2 s**; (c) 184.2 + 36.5 + 0.8 = **221.5 s**; (d) 193.6 + 24.6 + 0.9 = **219.0 s** (about 3 min 40 s). Game (b) was paused and had negative checks; not counted.

### Transactions, signatures, cost of one first game

Player's transactions: `hatch(0)` 1 + `battle` 6 + final `settle` 1 + `publish` 1 = **9 transactions** (9 wallet signatures) plus **1 EIP-712 signature** (the SDK's user-decryption permit, once per session; game b shows 2 because it ran in two processes). M2 needed 11 (3 `publish`).

Gas per first game: (a) 67,604,677, (b) 69,764,310, (c) 74,005,773, (d) 70,960,553. Cost at the gas prices of the runs (0.00044–0.00073 gwei): **0.000036 – 0.000044 ETH**. The same gas at 0.001 / 1 / 10 gwei: 0.000068 – 0.000074 / 0.068 – 0.074 / 0.68 – 0.74 ETH.

Ordered transactions of game (a) (`PLAYER2`, creature 15):

| # | Function | Tx | Block | estimate | gasUsed | submit → receipt s |
|---|---|---|---|---|---|---|
| 1 | `hatch(0)` | [`0xa549e1a8…`](https://sepolia.etherscan.io/tx/0xa549e1a8fdd50e8f1c434c3cf3ef06c023d85e51bd365bb3898777e943798a1a) | 12303770 | 3,620,753 | 3,561,879 | 12.65 |
| 2 | `battle` 1 vs tutorial #16 | [`0x546d4d8c…`](https://sepolia.etherscan.io/tx/0x546d4d8cb1638d5628d1dd5a25a863a95e3e665a4342368208bf1688e3aaf754) | 12303772 | 10,781,152 | 10,610,401 | 12.63 |
| 3 | `battle` 2 vs tutorial #17 (settles 1) | [`0x2354b730…`](https://sepolia.etherscan.io/tx/0x2354b7301336662919cbc06d37f91f603a7c24a3d09d447260bee9ce6fb75fd6) | 12303774 | 10,102,362 | 9,930,597 | 16.89 |
| 4 | `battle` 3 + evolve vs stock #9 (settles 2) | [`0x5df786f7…`](https://sepolia.etherscan.io/tx/0x5df786f729179af640d7c12a95efe0fcbfc0fb168926c231ada8bd2f599441c9) | 12303776 | 10,602,669 | 10,411,475 | 8.64 |
| 5 | `battle` 4 vs stock #8 (settles 3) | [`0x41c13027…`](https://sepolia.etherscan.io/tx/0x41c130279f3e40fee58e9b273e17e840f85cef7e67caccdda1a5e7ef862ec6ec) | 12303778 | 9,525,976 | 9,363,221 | 4.57 |
| 6 | `battle` 5 vs stock #14 (settles 4) | [`0xc189f61b…`](https://sepolia.etherscan.io/tx/0xc189f61bac6a224acc792c4f174c83f763f70721c321e2eaea330ed5e8a135d9) | 12303779 | 9,400,691 | 9,357,814 | 8.57 |
| 7 | `battle` 6 vs stock #12 (settles 5) | [`0xe5e17e2b…`](https://sepolia.etherscan.io/tx/0xe5e17e2b89d0f8d1d0c599140f1efbcc5e354ebdca6fd065d2bc695e069a15d2) | 12303781 | 9,326,793 | 9,178,766 | 8.64 |
| 8 | `settle(6)` final: retires 15, 16, 17, 9, 8, 14, 12; dice of 1–6 | [`0xe7a5e759…`](https://sepolia.etherscan.io/tx/0xe7a5e759c345f121e0de33d9fbc665430dbe5232be963dda55249f17f3b5e0cd) | 12303783 | 4,745,548 | 4,546,202 | 12.71 |
| 9 | `publish` (7 creatures, 6 battles, 32 handles) | [`0x59d05960…`](https://sepolia.etherscan.io/tx/0x59d05960226cb9d556f399da1246df12589ce44d83824acebf1df2be5b81a856) | 12303785 | 656,885 | 644,322 | 12.66 |

Game (b): [`0xe2a177df…`](https://sepolia.etherscan.io/tx/0xe2a177df1a5d5e0c0d918f74bb2124c0d90dee5b7b1ec71ced1eff51ee585902), [`0xc3111c67…`](https://sepolia.etherscan.io/tx/0xc3111c67c26726433bfa334fe4e6c36a3ebaaf6a346a1b81d8d9273c3e5b431b), [`0x580190a8…`](https://sepolia.etherscan.io/tx/0x580190a8ff55393bd6ef27953d78eb80f6f19a8f85e5b0e5f92467a2c31b5a8c), [`0x174fba51…`](https://sepolia.etherscan.io/tx/0x174fba51d14c25ba07f02443d8ad1edd2963f871c1512c5181b3570d37fb5f28), [`0x2e025c66…`](https://sepolia.etherscan.io/tx/0x2e025c66696bc662f1ae431f27f43488459e86ceb995ebd5a994905c74bb00a9), [`0x1a3aee7e…`](https://sepolia.etherscan.io/tx/0x1a3aee7e327d4f13196a7a6fc93e38918ce104e61c324611ea022f763ddea77f), [`0x71276ada…`](https://sepolia.etherscan.io/tx/0x71276adaea392904282620f0b69005d269e86301c0ff6c4a7344e268a2afebe1), final `settle` [`0xb502a93c…`](https://sepolia.etherscan.io/tx/0xb502a93cc60bd1c187e2ee28875107a9fe95c4114f81fb8c831493eccfa9126a), `publish` [`0x51f33cc9…`](https://sepolia.etherscan.io/tx/0x51f33cc9b250eb1ecad7bad85a60485839fb8f28baef2ee2042a73e0c4722157). Game (c): [`0xae8e37e2…`](https://sepolia.etherscan.io/tx/0xae8e37e229022ab97a4aa833cf3c7aa43d8574688e7e083bcb323f1fd10fcc84), [`0x4e966ef2…`](https://sepolia.etherscan.io/tx/0x4e966ef2dca38d2d8fa83a2f7a8fcbc866b17e46fd3c6d9453bd70eea7254113), [`0x9e17c253…`](https://sepolia.etherscan.io/tx/0x9e17c2539cbc2e5c107ed5571ee8b921375b50963c6cd5455f098e88e6e4e19a), [`0xd4d5bbd0…`](https://sepolia.etherscan.io/tx/0xd4d5bbd0821e3409ce9a097b6b519c5b67683b1c9dc97d68d7228bdcb63cf706), [`0x9f1e7587…`](https://sepolia.etherscan.io/tx/0x9f1e75871964e8bd4a7877600ef968b21b0d77d9a6b2550b4c815709753a2e7c), [`0x9a7b271f…`](https://sepolia.etherscan.io/tx/0x9a7b271ff492cfb67415517ec0a832ca92915a4410cb2f48c0507a08bd56ba5a), [`0xd9be1b00…`](https://sepolia.etherscan.io/tx/0xd9be1b00f41b492fa5a939da4556db7bb556622d517e315c1d227e7925f3c109), final `settle` [`0x6f2658de…`](https://sepolia.etherscan.io/tx/0x6f2658de01b70f3d922112dc970348514bbc8cd7262c08926fb610804734d37c), `publish` [`0x796c44b8…`](https://sepolia.etherscan.io/tx/0x796c44b8d40c64c7c36aa028a1ffb14154360fd3fc6eab1a2e45fa6b7fd27517).

### Negative checks (game b; staticCall pinned to the newest receipt block + estimateGas, or a refused decryption)

| Check | Result |
|---|---|
| Second `hatch(0)` from the same wallet | reverts `FirstGameUsed()` |
| Owner user-decrypts its own nature right after hatch, and again before battle 6 (unevolved, 5 battles) | refused both times: `NotEntitledError [NOT_ENTITLED] Account 0x83Cb…4C53 is not entitled …` |
| Public decryption of that nature after hatch | refused: `AclPublicDecryptionError 2 handles are not allowed for public decryption` |
| `popSeed(19)` (active tutorial seed) | reverts `SeedReserved(19)` |
| Public decryption of tutorial seed 19's nature + packed setup | refused: `AclPublicDecryptionError 2 handles are not allowed …` |
| Stock seed 7 after reservation for battle 3 | not in `getStock()`, in no pool, `reservedFor` 18 |
| Stock rival 7, mid-career (after battle 3): `popSeed(7)` / `publish([7], [])` | reverts `SeedReserved(7)` / `NotRetired(7)` |
| Stock rival 7: public decryption / the player's user decryption of nature + packed setup | refused: `AclPublicDecryptionError 3 handles are not allowed …` / `NotEntitledError [NOT_ENTITLED]` |
| Next stock rival 11 (reserved, not fought): `popSeed` / `publish` | reverts `SeedReserved(11)` / `NotRetired(11)` |
| Minted rival 26, mid-career (after battle 5, drawn): `popSeed(26)` / `publish([26], [])` | reverts `SeedReserved(26)` / `NotRetired(26)` |
| Minted rival 26: public decryption / the player's user decryption of nature + packed setup | refused: `AclPublicDecryptionError 3 handles are not allowed …` / `NotEntitledError [NOT_ENTITLED]` |
| Next minted rival 27 (minted, not drawn yet): `popSeed` / `publish` | reverts `SeedReserved(27)` / `NotRetired(27)` |
| `revealDice(7)` mid-career (before both retired) | reverts `NotBothRetired(7)` |
| `publish([], [7])` / `publish([19], [])` mid-career | reverts `NotRetired(18)` / `NotRetired(19)` |
| Public decryption of battle 7's packed dice mid-career | refused: `AclPublicDecryptionError Handle 0x1755…0400 is not allowed …` |
| `settle(7)` again (already settled by battle 8's transaction) | reverts `AlreadySettled(7)` |
| `battle` 3 without the settlement of battle 8 (empty cleartexts and proof) | reverts `EmptyDecryptionProof()` |
| `publish` with one cleartext word changed (element +1), real proof | reverts `KMSInvalidSigner(0x4443e33Fc2bc63094dDbf7F57eAbB5C8C8E47bD4)` |
| `revealDice(7)` after the career | reverts `DiceAlreadyRevealed(7)` (opened by the final `settle`) |

### Stock sizing

- `hatchSeedKind(1, …)`: gasUsed 4,540,734 – 4,834,468 (8 seeds; execution 1.99 M = 11.9% of 2^24), cost 0.0000025 ETH each at ~0.0005 gwei (4.54 M gas = 0.0045 ETH at 1 gwei). Time per seed, encrypt + submit → receipt: 8.69 / 12.96 / 27.58 s (min / median / max; encrypt 3.96 / 4.39 / 14.80, confirm 4.50 / 8.57 / 16.74). Each first game that finds stock consumes one seed per battle 3–6 (4 per game).
- With the stock empty, a first game needs no seed at all: game (c) ran its battles 3–6 against rivals minted by the contract (`stockCount` 0 before every battle), verified 6/6, and its most expensive transaction (11,882,968) is still below the 12 M target. A battle against a minted rival costs 10.83 – 11.22 M gas vs 9.09 – 9.36 M against a stock seed (+1.6 – 1.9 M).

### Cost

Deploy 0.0000233 ETH; each first game 0.000036 – 0.000044 ETH; seeds (14 txs, paid by the seed wallets) 0.0000313 ETH. Deployer balance 0.77989963 ETH before the deploy, 0.75982883 ETH at the end (0.02 ETH of the difference went to `PLAYER4`).

### Commands

```bash
cd contracts
node scripts/new-wallet.mjs PLAYER4_PRIVATE_KEY
cd ../tools/e2e
node send-test-eth.mjs 0x51f867B129AcFa90cB7AfC9627b72cC27b027393 0.02
node deploy-game.mjs --deployment rc --dry-run
node deploy-game.mjs --deployment rc        # deploys, links, writes deployments/sepolia.json + deployments/abi/, verifies on Sourcify
node seed-pool.mjs --deployment rc --check && node seed-pool.mjs --deployment rc
node seed-pool.mjs --deployment rc --file seeds/test-stock.json --count 8 --check
node seed-pool.mjs --deployment rc --file seeds/test-stock.json --count 8
node first-game-run.mjs --deployment rc --player PLAYER2_PRIVATE_KEY --setups a                                  # game a
node first-game-run.mjs --deployment rc --player PLAYER3_PRIVATE_KEY --no-evolve --negative --pause-after 3 --setups b   # game b, part 1
node first-game-run.mjs --deployment rc --player DEPLOYER_PRIVATE_KEY --setups a                                 # game d (empties the stock)
node first-game-run.mjs --deployment rc --player PLAYER3_PRIVATE_KEY --no-evolve --negative --resume ../../docs/measurements/first-game-sepolia-rc-2026-12-09T18-08-07-755Z.json
node first-game-run.mjs --deployment rc --player PLAYER4_PRIVATE_KEY --evolve-at 6 --setups c                     # game c
node free-play-run.mjs --deployment rc --player DEPLOYER_PRIVATE_KEY
node verify-first-game.mjs --deployment rc --creature <id>                       # re-verification from events, anyone
node gas-split.mjs --record ../../docs/measurements/<record>.json                 # for each record above
node first-game-report.mjs --run <a> --run <b> --run <c> --run <d> --seeds <pool> --seeds <stock> --free <free play> --split <each gas-split>
```

## Final deployment on Sepolia

Measured on 2026-12-09 (UTC), 20:34–21:00, same environment as the release candidate (Node v24.19.0, Windows 11, `tools/e2e/`, `@zama-fhe/sdk@4.0.0-alpha.15`, ethers 6.17.0, RPC `https://ethereum-sepolia-rpc.publicnode.com`), solc 0.8.27, optimizer 800 runs, EVM cancun.

One contract change from the release candidate, aligning the contract with the frozen rule: **a first game never flees**. In the release candidate, a first-game hunchling that was still unevolved and lost battles 3, 4, 5 and 6 reached 0 hearts when battle 6 settled and fled, skipping its end-of-life evolution. Now the end-of-life evolution is applied when battle 6 settles even with 0 hearts (class from the two guesses battle 6 carried, "remaining" 0), and the career ends Finished. In `CareerLib._settle` the condition of the automatic evolution lost its `c.hearts > 0` term; `applyBattle` in `packages/rules/src/career.js` mirrors it. Free play and ranked are unchanged (an unevolved creature that runs out of hearts flees). Hearts cannot reach 0 before battle 6 in a first game (4 hearts, battles 1–2 protected), asserted in the tests. ABI unchanged (identical to `deployments/abi-rc/`); `CareerLib` runtime 18,148 → 18,126 bytes, the other units the same size.

This deployment is what the web app reads: `deployments/sepolia.json` and `deployments/abi/`. The release candidate's pair moved to `deployments/sepolia-rc.json` and `deployments/abi-rc/` (m1 and m2 files unchanged). Tool record: `tools/e2e/deployments/sepolia-game-final.json`; the tools select it with `--deployment final`. The deployment was made from a working tree with the contract change not yet committed: the tool record's `commit` field (`01de92a`) is the parent commit and the record notes `contractsDirty: true`; `deployments/sepolia.json` names the commit that contains the deployed contract code (`5a06b5e`).

Raw data in `docs/measurements/` (each with a `*.gas-split.json`): `seed-pool-sepolia-final-2026-12-09T20-37-21-269Z.json` (pool seeds), `seed-pool-sepolia-final-stock-2026-12-09T20-38-54-287Z.json` (stock seeds), `first-game-sepolia-final-2026-12-09T20-42-32-854Z.json` (game a), `first-game-sepolia-final-2026-12-09T20-48-52-136Z.json` (game b, attempt 1, with the negative checks), `first-game-sepolia-final-2026-12-09T20-54-57-793Z.json` (game b, attempt 2: 0 hearts), `free-play-sepolia-final-2026-12-09T20-59-05-804Z.json`.

### Contracts

| Unit | Address | Links | Runtime bytes | Deploy estimate | Deploy gasUsed | Tx | Sourcify |
|---|---|---|---|---|---|---|---|
| `BattleLib` | [`0x6f58B601F97B381003E923f57aF6Ad4e3B3B8899`](https://sepolia.etherscan.io/address/0x6f58B601F97B381003E923f57aF6Ad4e3B3B8899) | – | 16,271 | 25,572,835 | 25,370,316 | [`0x06e81eec…`](https://sepolia.etherscan.io/tx/0x06e81eec8b58d138a57bf5daa9551e8bf6ecad2f1789c12f8199f747724127d4) (block 12304472) | [exact match](https://sourcify.dev/server/repo-ui/11155111/0x6f58B601F97B381003E923f57aF6Ad4e3B3B8899) |
| `ExitLib` | [`0x21673Ef90b753a98A1b4c29b8CBd99615318d5d5`](https://sepolia.etherscan.io/address/0x21673Ef90b753a98A1b4c29b8CBd99615318d5d5) | – | 8,313 | 13,165,709 | 13,060,884 | [`0xfdd78582…`](https://sepolia.etherscan.io/tx/0xfdd785821e7e6969680d038697189b25533a697ba4bb8d757ddd30a3b6016fa9) (block 12304473) | [exact match](https://sourcify.dev/server/repo-ui/11155111/0x21673Ef90b753a98A1b4c29b8CBd99615318d5d5) |
| `CareerLib` | [`0xC64aE63f51f88c0d5ECD34290259b30e925942f6`](https://sepolia.etherscan.io/address/0xC64aE63f51f88c0d5ECD34290259b30e925942f6) | BattleLib, ExitLib | 18,126 | 28,459,758 | 28,234,507 | [`0x60545bd0…`](https://sepolia.etherscan.io/tx/0x60545bd018ba872c3d46fdf09317d412b1bff102e0f1730dbba59adb4b446ad9) (block 12304474) | [match](https://sourcify.dev/server/repo-ui/11155111/0xC64aE63f51f88c0d5ECD34290259b30e925942f6) (partial: metadata hash differs) |
| `ImagoGame` | [`0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db`](https://sepolia.etherscan.io/address/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db) | CareerLib, ExitLib | 12,352 | 19,803,930 | 19,646,835 | [`0x2c9bbb8f…`](https://sepolia.etherscan.io/tx/0x2c9bbb8fcdb97a3ce27f095e80d2b29eb8fe71e59ee8e6d65ad37ea234123d94) (block 12304475) | [match](https://sourcify.dev/server/repo-ui/11155111/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db) (partial: metadata hash differs) |

Deploy total 86,312,542 gas. Sanity at the game's block: `LIFESPAN` 6, `creatureCount` 0, `modeRules(0)` = (4, 2, 2, 3, 0), `stockCount` 0, `SEED_MINTED` 4. `BattleLib` has the same bytecode as the release candidate's; Sourcify reported it verified at once. Etherscan source verification not attempted (needs an API key).

### Wallets and seeds

Same wallets as the release candidate, all fresh on this contract (`firstGameOpen` true, `creaturesOf` empty, checked by the script). Game (a) `PLAYER2` `0xBEE462bf16f85c1A283Fd53993B998EEcD58C505`; game (b) attempt 1 `PLAYER3` `0x83Cb0DC3c1731B6f47c03a7A29374bF6E3c84C53`, attempt 2 `PLAYER4` `0x51f867B129AcFa90cB7AfC9627b72cC27b027393`; game (d) `PLAYER5` `0x1003b3D8D365d2955B458992C09d601F6B76247D` (new: `contracts/scripts/new-wallet.mjs`, 0.02 ETH from the deployer, [`0xbdf2d2be…`](https://sepolia.etherscan.io/tx/0xbdf2d2be50d60fb05c9809ee8db28a5b3dd0096c1349c95ed083b4c8fec8e85e)); free play: the deployer. Seed owners unchanged (`SEED1`–`SEED3`).

- Pool seeds (`seeds/test-seeds.json`): creatures 1–6; gasUsed 4,550,974 – 5,334,286.
- First-game stock (`hatchSeedKind(1, …)`, all 12 entries of `seeds/test-stock.json`, validated before any encryption): creatures 7–18; gasUsed 4,540,730 – 4,834,480. Games (a), (b1) and (b2) used all 12; game (d) met rivals minted by the contract in battles 3–6 (`stockCount` 0).

### Game (a): showcase career (evolve when the gate opens)

`PLAYER2`, creature 19; guesses from `sign-reader.mjs`.

| Battle id | No. | Rival | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|
| 1 | 1 | #20 tutorial 1 | 1 | 5-3-4-4 f2 | – | win | 4 |
| 2 | 2 | #21 tutorial 2 | 3 | 4-4-4-4 f0 | – | win | 4 |
| 3 | 3 | #13 stock | 3 | 6-2-5-3 f1 | evolve (gate open after 2 wins), guess Fire/Armor (reader p = 0.18 from 2 battles) → **Plain** | loss | 3 |
| 4 | 4 | #17 stock | 1 | 4-3-4-5 f3 | (evolved) | win | 3 |
| 5 | 5 | #9 stock | 0 | 5-4-4-3 f0 | (evolved) | loss | 2 |
| 6 | 6 | #8 stock | 1 | 6-3-4-3 f2 | (evolved) | win | 2 |

Final: nature Fire/Vitality (published); 4 wins, 2 hearts, Plain at battle 3, element Fire, form 1, card x2 = 2, **score x2 = 10 (5 points)**, Finished. **6/6 verified** from events after one `publish`; career fields equal the rules.

| # | Function | Tx | estimate | gasUsed | submit → receipt s |
|---|---|---|---|---|---|
| 1 | `hatch(0)` | [`0xd268d1c2…`](https://sepolia.etherscan.io/tx/0xd268d1c2dde7200dbbd77c1a9dc5dd55fa6daf5c4b94dc9df0d348454d26aae2) | 3,620,749 | 3,561,875 | 4.47 |
| 2 | `battle` 1 vs tutorial #20 | [`0x014ae7b4…`](https://sepolia.etherscan.io/tx/0x014ae7b48907d0f47571ab258c03dd27c74f7cba6cc1e71920ef6ef428667261) | 10,781,152 | 10,610,401 | 24.96 |
| 3 | `battle` 2 vs tutorial #21 (settles 1) | [`0x599174cd…`](https://sepolia.etherscan.io/tx/0x599174cdb70f459f01988478815719653b17a6d2cfd6911522aa2b916307b423) | 10,114,556 | 9,942,601 | 8.59 |
| 4 | `battle` 3 + evolve vs stock #13 (settles 2) | [`0xd4e8f35b…`](https://sepolia.etherscan.io/tx/0xd4e8f35bb5b5ca4da192428b688a0521c1924495ede9d8c6dad81fb951a2b3c2) | 10,589,219 | 10,398,231 | 8.65 |
| 5 | `battle` 4 vs stock #17 (settles 3) | [`0x11f9bdd9…`](https://sepolia.etherscan.io/tx/0x11f9bdd93ce7c7d66666ac5a1b674c9607b36b20a02a4cee504ede490788f5db) | 9,538,024 | 9,375,173 | 8.66 |
| 6 | `battle` 5 vs stock #9 (settles 4) | [`0x45c7be70…`](https://sepolia.etherscan.io/tx/0x45c7be7013c63e37ab952905cae765a59d6742cf2b06ceca40424d18c4bbe703) | 9,532,238 | 9,357,765 | 16.93 |
| 7 | `battle` 6 vs stock #8 (settles 5) | [`0x88c6c873…`](https://sepolia.etherscan.io/tx/0x88c6c873d1a72c7c4f05a40e24983aa5e70f3aa2799a8b16fee11d78d06b60d5) | 9,327,029 | 9,178,995 | 8.61 |
| 8 | `settle(6)` final: retires 19, 20, 21, 13, 17, 9, 8; dice of 1–6 | [`0x1d5cf7af…`](https://sepolia.etherscan.io/tx/0x1d5cf7afc3a25945057c3ca35fb191af0596e814f7524564c639b625b29df7b0) | 4,744,641 | 4,545,897 | 20.84 |
| 9 | `publish` (7 creatures, 6 battles, 32 handles) | [`0xd3d03cff…`](https://sepolia.etherscan.io/tx/0xd3d03cfffdaacccadd1f0078ad59abcea6258583672893efb17da93bc2726c28) | 656,910 | 644,346 | 8.49 |

### Game (b): an unevolved first game that loses battles 3–6

Goal: reach 0 hearts on-chain without evolving, with the end-of-life guesses in battle 6 (`--no-evolve`), and deliberately weak setups in battles 3–6. Real FHE randomness decides each battle.

Attempt 1 (`PLAYER3`, creature 22, `--setups weak`, with the negative checks): the weak setups were chosen by a sampling run whose random generator was degenerate (float overflow), so they were not actually weak; battles 3–6 went loss, win, win, win. Final: 5 wins, 3 hearts, battle 6 carried guesses Grass/Power (nature Grass/Power) → automatic **Radiant** (`evolvedAt` 7, card x2 6), score x2 16, Finished, **6/6 verified**. Hearts did not reach 0.

Attempt 2 (`PLAYER4`, creature 25, `--setups weak2`: the four setups with the lowest engine win rate against the 12 stock setups over 3,000 random battles, about 15–16% each): **battles 3–6 all lost, hearts 0**.

| Battle id | No. | Rival | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|
| 13 | 1 | #26 tutorial 1 | 0 | 4-4-4-4 f1 | – | win | 4 |
| 14 | 2 | #27 tutorial 2 | 1 | 3-5-3-5 f3 | – | win | 4 |
| 15 | 3 | #10 stock | 2 | 6-0-4-6 f3 | – | loss | 3 |
| 16 | 4 | #7 stock | 2 | 8-0-4-4 f3 | – | loss | 2 |
| 17 | 5 | #18 stock | 0 | 8-0-6-2 f3 | – | loss | 1 |
| 18 | 6 | #12 stock | 1 | 8-0-2-6 f3 | end-of-life guesses Fire/Armor (`EndOfLifeGuesses`; reader p = 0.999 from 5 battles) | loss | **0** |

The final `settle(18)` ([`0x460b64d1…`](https://sepolia.etherscan.io/tx/0x460b64d1a1a7109a655c7f54fbe7193b1320b18d08502241d12517dcbca63621), block 12304577) emitted, in order: `EvolutionSettled(25, Radiant, element 0, form 1, card x2 6)`, `BattleSettled(18, 25, false, wins 2, hearts 0)`, `Retired(25, Finished, score x2 10)` and `Retired(…, WithPlayer)` for rivals 26, 27, 10, 7, 18, 12. `getCreature(25)` afterwards: status Retired, end reason **Finished** (not Fled), hearts 0, `evolvedAt` 7, Radiant, element Fire, form 1, card x2 6, score x2 10. Nature Fire/Armor (published). `publish` [`0x61b688aa…`](https://sepolia.etherscan.io/tx/0x61b688aaf1c9a5666dc0a65250a2078c20f050cb5e74352deb9c4325cc7231f7); **6/6 verified** from events, career fields equal the rules (`applyBattle` → `awaitingAutoEvolution` with 0 hearts → `autoEvolve`). This is the on-chain case the fix is for: on the release candidate the same career would have ended Fled with card 0.

Transactions of attempt 2: `hatch(0)` [`0x095898ab…`](https://sepolia.etherscan.io/tx/0x095898ab029b95934c974bb887fb4d8e829d86cb4afc3fafa50fbde4377d60f2), battles [`0xbee57892…`](https://sepolia.etherscan.io/tx/0xbee57892ad9d5cd1b708c35c2d90b5bb33e9a66fb5881cc6e25e2b1226f4aa16), [`0xd3ada103…`](https://sepolia.etherscan.io/tx/0xd3ada103444534f3915d12abcfc9f55d199be6908eb229327c295620d8ec4252), [`0x8cdc56e6…`](https://sepolia.etherscan.io/tx/0x8cdc56e6b630b0b706623ded57211b589300aa8ef398d7396891990bbabf4199), [`0xc8fbefee…`](https://sepolia.etherscan.io/tx/0xc8fbefeee00dd3aa3c12be81b979212163a68c5f8a44df101e7a542dd01a414c), [`0x9256b85d…`](https://sepolia.etherscan.io/tx/0x9256b85d434f8a571cb1861d9967e5a460b29327bf2be89992d0973eebff5f8f), [`0xd45937c6…`](https://sepolia.etherscan.io/tx/0xd45937c6b220e143510242f619256028a6ea5fe3737af20d8d2339f10f9262f4) (battle 6, settles 5: hearts 1 → the last heart goes when 6 settles), final `settle` and `publish` above.

### Game (d): a Scarred career against minted rivals

`PLAYER5`, creature 29 (`--unlikely-element`: evolve as soon as the gate opens, with the element the sign reader rates least likely and its best affinity, so that the outcome is most probably Scarred). The stock was empty, so battles 3–6 were fought against rivals minted by the contract, each drawn in the transaction of the battle that fought it.

| Battle id | No. | Rival (kind) | Rival nature el./aff., setup-focus (published) | Arena | Own setup / focus | Evolution | Result | Hearts after |
|---|---|---|---|---|---|---|---|---|
| 21 | 1 | #30 tutorial 1 | 1/0, 4-4-4-4-1 | 1 | 5-3-4-4 f2 | – | win | 4 |
| 22 | 2 | #31 tutorial 2 (this tx minted #32) | 3/1, 4-4-4-4-1 | 0 | 4-4-4-4 f0 | – | win | 4 |
| 23 | 3 | #32 **minted** (drawn in this tx; minted #33) | 3/2, 4-6-2-4-1 (table index 7) | 0 | 6-2-5-3 f1 | evolve (gate open after 2 wins), guess Fire/Armor (element marginals 0 / 0 / 0.50 / 0.50: Fire least likely) → **Scarred** | loss | 3 |
| 24 | 4 | #33 **minted** (drawn; minted #34) | 3/0, 4-6-2-4-0 (index 7) | 1 | 4-3-4-5 f3 | (evolved) | loss | 2 |
| 25 | 5 | #34 **minted** (drawn; minted #35) | 0/2, 1-6-1-8-0 (index 0) | 1 | 5-4-4-3 f0 | (evolved) | loss | 1 |
| 26 | 6 | #35 **minted** (drawn) | 3/1, 3-5-2-6-3 (index 5) | 3 | 6-3-4-3 f2 | (evolved) | loss | 0 |

Final: nature Water/Vitality (published); **Scarred** at battle 3 (element Water, form 7), 2 wins, 0 hearts (evolved: no flee), card x2 = −10, **score x2 = −6 (−3 points)**, Finished. **6/6 verified** from events after one `publish`; career fields equal the rules (`evolve()` on the published nature and the public guesses gives Scarred).

| # | Function | Tx | estimate | gasUsed | submit → receipt s |
|---|---|---|---|---|---|
| 1 | `hatch(0)` | [`0x95c0a5c0…`](https://sepolia.etherscan.io/tx/0x95c0a5c0a4a88fcbb3cd90ad6203231abe79e7c3ea17b2865dcdc20154d8acd2) | 3,421,851 | 3,366,089 | 4.43 |
| 2 | `battle` 1 vs tutorial #30 | [`0x01260899…`](https://sepolia.etherscan.io/tx/0x01260899b4cfa37d037d4a689ea562ea6a5be223b6ed5b9394ecb77d14a30a85) | 10,681,653 | 10,512,457 | 12.74 |
| 3 | `battle` 2 vs tutorial #31 (settles 21; mints #32) | [`0x4e42717f…`](https://sepolia.etherscan.io/tx/0x4e42717ffdf15638fb6f5366d19ad9f7ac382b1ddb2407f4bd10fa5b2fc8ff07) | 10,404,679 | 10,239,806 | 8.58 |
| 4 | `battle` 3 + evolve vs minted #32 drawn here (settles 22; mints #33) | [`0x5f354a26…`](https://sepolia.etherscan.io/tx/0x5f354a2686c55763c4fc8546bd465e54bc0dd8134c90eb785e33ad918cef5eb0) | 12,481,852 | 12,272,908 | 8.58 |
| 5 | `battle` 4 vs minted #33 drawn here (settles 23; mints #34) | [`0x641bfcee…`](https://sepolia.etherscan.io/tx/0x641bfceea8b328ed7c0ae68904a05f55459e12ec888039e287993fbf61d7acac) | 11,405,205 | 11,224,699 | 4.45 |
| 6 | `battle` 5 vs minted #34 drawn here (settles 24; mints #35) | [`0x548558be…`](https://sepolia.etherscan.io/tx/0x548558bea2aac44180e6f21aef4841d697e1891d9558eff0cdae5104c42b9f77) | 11,399,781 | 11,219,360 | 16.71 |
| 7 | `battle` 6 vs minted #35 drawn here (settles 25) | [`0x487721d7…`](https://sepolia.etherscan.io/tx/0x487721d71b2513360480899cd4474d1350331b53b7c9782c8447c2295f98584d) | 11,003,380 | 10,829,157 | 4.44 |
| 8 | `settle(26)` final: retires 29, 30–35; dice of 21–26 | [`0x8bb1f25f…`](https://sepolia.etherscan.io/tx/0x8bb1f25f4dd78bc3895b12ae672b5e457dff2a19d769a2821261b7a7df40fe56) | 4,746,291 | 4,546,450 | 8.47 |
| 9 | `publish` (7 creatures, 6 battles, 32 handles) | [`0x4d982333…`](https://sepolia.etherscan.io/tx/0x4d982333cb9fc0d2f7a3c3300874369a938adfa1fa8780d2b336764fb2544858) | 656,910 | 644,346 | 4.49 |

Gas 74,855,272 for the game; click → result 22.25 / 25.48 / 34.78 s (min / median / max); hatch click → final receipt + publish + verification 197.1 s. Raw data: `docs/measurements/first-game-sepolia-final-2026-12-09T21-11-58-505Z.json` (+ `.gas-split.json`).

### "Attuned!" in the published battles

All 24 battles of the four published first games (creatures 19, 22, 25, 29) recomputed from `CreaturePublished` / `BattlePublished` events with `battle(publishedBattleInput(…))` and `viewFor` (engine winner = settled winner in 24 of 24). "Attuned!" is shown when the focus equals the hidden affinity and that side's coin is 1.

| Battle id | Challenger (creature, battle no.) | Shown to | Focus = affinity | Result |
|---|---|---|---|---|
| 9 | 22, battle 3 | challenger | Power | loss |
| 12 | 22, battle 6 | challenger and defender (stock #16) | Power | win |
| 13 | 25, battle 1 | challenger | Armor | win |
| 24 | 29, battle 4 | challenger | Vitality | loss |
| 4 | 19, battle 4 | defender only (stock #17) | – | win |

### Free play (deployer, creature 28)

`free-play-run.mjs --deployment final`: `hatch(1)`, battle 19 vs pool seed #6 (SEED3), battle 20 vs pool seed #1 (SEED1) carrying the settlement of 19, then `settle(20)`. Both losses (valid). In both battles the player's packed private view (shared `euint64` + own `euint16`) decoded with `unpackView` / `viewFor` and was consistent with the public winner; the seed owner's decryption of the shared handle was equal to the player's.

### Negative checks (game b, attempt 1; staticCall + estimateGas, or a refused decryption)

| Check | Result |
|---|---|
| Second `hatch(0)` from the same wallet | reverts `FirstGameUsed()` |
| Owner user-decrypts its own nature right after hatch, and before battle 6 (unevolved, 5 battles) | refused both times: `NotEntitledError [NOT_ENTITLED]` |
| Public decryption of that nature after hatch | refused: `AclPublicDecryptionError 2 handles are not allowed …` |
| Tutorial seed 23 (active, reserved): `popSeed` / `publish([23], [])` / public decryption of nature + packed setup | reverts `SeedReserved(23)` / `NotRetired(23)` / refused |
| Stock rival 15 after reservation | not in the stock, in no pool; `popSeed(15)` reverts `SeedReserved(15)` |
| Stock rival 15 mid-career (after battle 3): `popSeed` / `publish([15], [])` | reverts `SeedReserved(15)` / `NotRetired(15)` |
| Stock rival 15: public decryption / the player's user decryption of nature + packed setup | refused: `AclPublicDecryptionError 3 handles …` / `NotEntitledError [NOT_ENTITLED]` |
| Next stock rival 14 (reserved, not fought): `popSeed` / `publish` | reverts `SeedReserved(14)` / `NotRetired(14)` |
| `revealDice(7)` / `publish([], [7])` mid-career; public decryption of battle 7's dice | reverts `NotBothRetired(7)` / `NotRetired(22)`; refused |
| `settle(7)` again (already settled by battle 8's transaction) | reverts `AlreadySettled(7)` |
| `battle` 3 without the settlement of battle 8 | reverts `EmptyDecryptionProof()` |
| `publish` with one cleartext word changed, real proof | reverts `KMSInvalidSigner(0x7419b114039f0cAf2253F6f5f540d1d92eE7eeCe)` |
| `revealDice(7)` after the career | reverts `DiceAlreadyRevealed(7)` |

### Gas and timing compared with the release candidate

| | Release candidate | Final |
|---|---|---|
| Highest total gasUsed of a player transaction | 11,882,968 (battle 6 + evolve vs a minted rival drawn in the same tx) | **12,272,908** (game d: battle 3 + evolve vs a minted rival drawn in the same tx + minting the next rival + settlement of battle 2; 39 new slots, execution 8,454,028 = 50.4% of 2^24). Games a–b (stock rivals only): 10,610,401 |
| Same kind of transaction, final vs rc | battle 1 vs tutorial 10,512,457 – 10,610,401; battle vs stock + settle 9,085,747 – 9,363,221; final `settle` 4,546,190 – 4,697,940; `publish` 644,274 – 644,322 | 10,512,453 – 10,610,401; 9,051,080 – 9,375,173; 4,545,897 – 4,697,762; 644,286 – 644,346 |
| `battle` 6 + end-of-life guesses vs stock + settle 5 | – (vs minted only) | 9,507,728 – 9,508,029 |
| Final `settle` with the automatic evolution at 0 hearts | – | 4,600,395 |
| Median click → result (first-game battles) | 24.34 s (n = 24) | **23.56 s** (n = 18; min 19.84, max 48.81) |
| Complete first game, hatch click → final receipt + publish + verification | 218.2 – 221.5 s | (a) 225.5 s; (b) attempt 2 198.5 s; attempt 1 206.4 s without its 94 s of negative checks |
| Player transactions per first game | 9 + 1 EIP-712 permit | 9 + 1 EIP-712 permit |

Every player transaction is below 2^24 = 16,777,216 (highest 73.2%). One transaction is above the 12 M target: game (d)'s battle 3 + evolve against a minted rival with the next rival minted in the same transaction (12.27 M), a combination the release candidate did not exercise (its evolve vs minted was in battle 6, which mints nothing). Public decryption needed 1 attempt in most battles (max 3; the known post-receipt `not allowed` answers), user decryption likewise.

### Cost

Deploy, seeds and four games at 0.0000001–0.0000002 gwei: deployer balance 0.759828832 ETH before the deploy, 0.759828798 ETH after the free play (spent 0.0000000345 ETH: deploy 0.0000000317 + free play). Games: (a) 67,615,284 gas, (b1) 65,956,005, (b2) 65,761,440, (d) 74,855,272. After funding `PLAYER5` (0.02 ETH) for game (d): deployer balance 0.739828798 ETH.

### Commands

```bash
cd contracts && npx hardhat test && cd .. && pnpm test:rules
cd tools/e2e
node deploy-game.mjs --deployment final --dry-run
node deploy-game.mjs --deployment final     # keeps the rc pair as deployments/sepolia-rc.json + abi-rc/, writes deployments/sepolia.json + abi/, Sourcify
node seed-pool.mjs --deployment final
node seed-pool.mjs --deployment final --file seeds/test-stock.json --count 12
node first-game-run.mjs --deployment final --player PLAYER2_PRIVATE_KEY                                        # game a
node first-game-run.mjs --deployment final --player PLAYER3_PRIVATE_KEY --no-evolve --setups weak --negative   # game b, attempt 1
node first-game-run.mjs --deployment final --player PLAYER4_PRIVATE_KEY --no-evolve --setups weak2            # game b, attempt 2 (0 hearts)
cd ../../contracts && node scripts/new-wallet.mjs PLAYER5_PRIVATE_KEY && cd ../tools/e2e
node send-test-eth.mjs 0x1003b3D8D365d2955B458992C09d601F6B76247D 0.02
node first-game-run.mjs --deployment final --player PLAYER5_PRIVATE_KEY --unlikely-element                    # game d (Scarred, minted rivals)
node free-play-run.mjs --deployment final --player DEPLOYER_PRIVATE_KEY
node gas-split.mjs --record ../../docs/measurements/<record>.json
node first-game-report.mjs --run <a> --run <b1> --run <b2> --free <free play>
```

## Season trial on Sepolia (trial SeasonVault, real cUSDT)

2026-12-10, 20:59–21:52 UTC. Purpose: the whole ranked-season loop on Sepolia with the real confidential test stablecoin before players see it: faucet → operator → ticket → public-decryption proof → confirm → play → close → prizes in encrypted balances, and a wallet without tokens that cannot get a ticket. This is a TRIAL vault (1500 s seasons), not the public instance. Scripts: `tools/e2e/season-deploy.mjs`, `tools/e2e/season-run.mjs` (resumable from `tools/e2e/deployments/sepolia-season-trial.json`); raw records: `docs/measurements/season-*-sepolia-2026-12-10T*.json` and the three `free-play-sepolia-final-2026-12-10T21-0*.json`.

### Contracts

| Contract | Address | Creation tx | Gas |
|---|---|---|---|
| Faucet (trial) | [`0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7`](https://sepolia.etherscan.io/address/0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7) | [`0x9de6feed…`](https://sepolia.etherscan.io/tx/0x9de6feed89c6352be19aaa39b0a7a9936695c63f564bc1daf5a909fd8e7cdc22) | 2,841,594 |
| SeasonVault (trial) | [`0x8f902059d5759453F54Dd56D39922948FbA181F6`](https://sepolia.etherscan.io/address/0x8f902059d5759453F54Dd56D39922948FbA181F6) | [`0xbc0a2125…`](https://sepolia.etherscan.io/tx/0xbc0a2125da43426e3ef6bb59cb0efbb7be9bbfc40a40cbebfdced3df35b1a317) | 22,738,631 |

Vault parameters: game `0xdF034c5B…AF7db` (final deployment), token cUSDTMock `0x4E7B06D7…54491` (6 decimals, underlying USDTMock `0xa7dA08Fa…e9b0`, rate 1), treasury = deployer, price 10 cUSDT, 3 careers, genesis 1796936484 (the deployment), first season and later seasons 1500 s, 32 tickets, `LIST_GAS` 80,000. Both creations are mostly code-deposit state gas (EIP-8037, ~1,542 gas per runtime byte; see above): SeasonVault 14,348 bytes, Faucet 1,482 bytes. The faucet was funded with 15,000 cUSDT: USDTMock `mint` 140,992 gas, `approve` 128,632, cUSDT `wrap(faucet, …)` 925,545.

### Gas per function (Sepolia, gasUsed = execution + state gas)

| Function | n | gasUsed | Note |
|---|---|---|---|
| `Faucet.drip` | 3 | 1,252,362 – 1,252,366 | 50 cUSDT to a wallet that never held cUSDT (new balance + ACL slots) |
| `cUSDT.setOperator(vault, now + 1 h)` | 4 | 133,549 | |
| `SeasonVault.buyTicket` | 4 | 2,104,064 – 2,406,325 | first ticket of the season 2,406,325 (season slots created); no-token wallet 2,175,083 |
| `SeasonVault.confirm` (paid ticket) | 3 | 545,274 – 839,046 | first confirm 839,046 (pool / treasury / next-season slots created) |
| `SeasonVault.confirm` (unpaid: ticket deleted) | 1 | 385,315 | |
| `SeasonVault.closeSeason` (3 tickets, 3 prizes + treasury) | 1 | 4,543,871 | 4 encrypted transfers, 3 standings read from the game |
| `SeasonVault.closeSeason` (0 tickets, roll-over) | 1 | 149,600 | |

Every transaction is far below 2^24. Cost of the whole trial (deploys, funding, 3 drips, 4 operators, 4 tickets, 4 confirms, 2 closes) at 0.00002–0.00015 gwei: 0.0000017 ETH; the 9 free-play transactions came on top at the same prices.

### Times

- Each transaction: 4.5–20.9 s from send to the first confirmation (median about 9 s).
- `paid` handle publicly decryptable after `buyTicket`: 4.7–4.8 s from the buy receipt for the three paid tickets (first or second relayer attempt). The unpaid ticket's proof was fetched after a script restart (first attempt succeeded, 23.4 s after the receipt; the restart, not the relayer, set that time).
- Player loop with a fresh wallet: drip → operator → ticket → proof → confirm in about 50–60 s of wall time.

### The four wallets

| Wallet | Role | Season | Outcome |
|---|---|---|---|
| PLAYER2 `0xBEE4…C505` | ticket (order 1) | 0 | drip 50 cUSDT, paid = true, confirmed; free career 3 battles (3 wins), `standing` 6 = game `scoreX2` 6; rank 1, prize 12.75 cUSDT |
| PLAYER3 `0x83Cb…4C53` | ticket (order 2) | 0 | paid = true, confirmed; 2 battles (1 win, 1 loss), standing 2 = game 2; rank 2, prize 7.65 cUSDT |
| PLAYER4 `0x51f8…7393` | ticket (order 3) | 0 | paid = true, confirmed; 1 battle (win), standing 2 = game 2; rank 3 (tie with PLAYER3 on score, cards; earlier ticket wins), prize 5.10 cUSDT |
| PLAYER5 `0x1003…247D` | no cUSDT at all | 0 | `buyTicket` did not revert; proof decrypted to **false**; `confirm` deleted the ticket (`ticketOf` None, not in `ticketList`); no pool changed |

All four had a finished first game on the final deployment (creatures 19, 22, 25, 29, retired) before the trial; the counted careers are the new free-play creatures 85, 89, 90.

### Closing and payments

- Season 0 (3 tickets): pool 25.5 cUSDT (3 × 8.5), paid 12.75 / 7.65 / 5.10 (50/30/20, no rounding remainder), treasury 3.0 cUSDT (3 × 1), carried 0; season 1's pool 1.5 cUSDT (3 × 0.5). Close tx [`0x8deb608d…`](https://sepolia.etherscan.io/tx/0x8deb608d5375a4d8f9fbb03a060fa5a2fb0231801efb6de89b5752f79d84badf).
- Encrypted balances, user-decrypted by each wallet with its own permit before and after the close: PLAYER2 40.00 → 52.75, PLAYER3 40.00 → 47.65, PLAYER4 40.00 → 45.10, treasury (deployer) 0 → 3.00: every balance rose by exactly its `PrizePaid` / `TreasuryPaid` amount.
- Season 1 (no tickets): closed with an empty ranking, its 1.5 cUSDT rolled over to season 2 (pool 0 → 1.5). Close tx [`0xcd1b5a74…`](https://sepolia.etherscan.io/tx/0xcd1b5a74f3241cc975d91aafc24f683cfbf21baed91191c0fbe52cb321c9c7b7).

### Signatures a player needs

Four transactions for a fresh wallet: `drip`, `setOperator`, `buyTicket`, `confirm` (anyone may send `confirm`, so a page or a server can take that one), plus one EIP-712 permit to read the own encrypted balance. Public decryption of the `paid` proof needs no signature.

### Real token compared with the local mock

No behavioural difference found. A wallet that never held cUSDT does not revert in `confidentialTransferFrom`: it moves zero and the proof says false (the mock was changed to this before the trial). The operator route, the transient allowance on the vault's own amount handles, the `transferred` handle returned to the vault, and plain `confidentialTransfer` payouts behave as on the mock.

### Commands

```bash
cd tools/e2e
node season-deploy.mjs --step info
node season-deploy.mjs --step deploy
node season-deploy.mjs --step fund --tokens 15000
node season-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY      # also PLAYER3, PLAYER4
node season-run.mjs --step noticket --player PLAYER5_PRIVATE_KEY
node free-play-run.mjs --deployment final --player PLAYER2_PRIVATE_KEY --battles 3   # PLAYER3 2, PLAYER4 1
node season-run.mjs --step standing
node season-run.mjs --step close --season 0
node season-run.mjs --step close --season 1
```

## Season vault v2 trial on Sepolia

2026-12-11, 10:29–11:53 UTC. A TRIAL instance of `SeasonVaultV2` (40-minute seasons, test wallets only; not the public instance): treasury sponsoring and reserve, tickets, a wallet without tokens, real free careers, an idle ticket, a battle after the season's end (late rule), closing in three phases (`count`, `finalize`, `pay`), and a second season closed with the reserve seed. Scripts: `tools/e2e/season2-deploy.mjs`, `tools/e2e/season2-run.mjs`, `tools/e2e/season2-close.mjs` (helpers in `season2-lib.mjs`); record: `tools/e2e/deployments/sepolia-season2-trial-1.json` (renamed from `sepolia-season2-trial.json` when the second trial took that name); raw data: `docs/measurements/season2-*-sepolia-2026-12-11T*.json` and the `free-play-sepolia-final-2026-12-11T1*.json` records.

### Contract and parameters

SeasonVaultV2 (trial): [`0xA240B4Ed382E8F124ccC2254D59F1Fbc5c79BC2A`](https://sepolia.etherscan.io/address/0xA240B4Ed382E8F124ccC2254D59F1Fbc5c79BC2A), block 12315087, creation [`0x3a383be6…`](https://sepolia.etherscan.io/tx/0x3a383be646ee92e1c8c9d34d62ca55eaf480fc86f81563dbabcd05f31bddc834) (32,487,169 gas, mostly code deposit for 20,636 bytes). Game `0xdF034c5B…AF7db`, token cUSDTMock `0x4E7B06D7…54491`, faucet = the v1 trial faucet `0xA128203A…BaE7`, treasury = deployer. Price 3 cUSDT, 5 careers per ticket (SCAN 10), 100 tickets, paid half (`paidBps` 5000), weights 60 / 35 / 25 then 12 / 7 / 4 / 2 / 0 at bands 1 / 5 / 10 / 30 / 50 %, `seedPerSeason` 20 cUSDT, genesis 1796985144, both seasons 2,400 s. The late rule is in this build (a creature active at or after the season's end adds at most 0).

### Steps

| Step | Result | Tx | Gas |
|---|---|---|---|
| Treasury: USDTMock mint 163, approve, `wrap(deployer)` | done | [`0x93046eac…`](https://sepolia.etherscan.io/tx/0x93046eac591bda7f06284a2cb0a2831c34df4bfc8e0bab999f3a83f1ead58164), [`0x779fd01a…`](https://sepolia.etherscan.io/tx/0x779fd01a95dcc7467edbb2fb1e0101e9179160081ac7766bae88429e9a421cea), [`0xd53f743e…`](https://sepolia.etherscan.io/tx/0xd53f743eb16402d53b52fb228752246c266a5b3602207881102b4fca0860ea71) | 140,992 / 128,632 / 817,124 |
| `fundReserve(60)` before genesis + `confirm` | reserve 60 | [`0xe2ae2aab…`](https://sepolia.etherscan.io/tx/0xe2ae2aab58e04b31b0906bb3cc2b2ace1dabd80682c7f391dece8c6ef4a9f416), [`0xcedfdc89…`](https://sepolia.etherscan.io/tx/0xcedfdc89dc68bfc5293cc63126bc9ca53e895811337cb58c3e992b8dfd43772b) | 2,063,366 / 484,087 |
| `sponsor(100)` into season 0 + `confirm` | season 0 projected pool 120 (100 + seed 20) | [`0x6f66c239…`](https://sepolia.etherscan.io/tx/0x6f66c2399db7d19df45084de5a95f1c9685a6f483b3cfe06045aa1197e69c43a), [`0x509751a1…`](https://sepolia.etherscan.io/tx/0x509751a1822df33670545747792dd40a705e2a90ca6dbfbc22a551d0e42d9719) | 1,751,392 / 483,915 |
| 8 paid tickets (PLAYER2, 3, 4, 6, 7, 8, 9, deployer): `setOperator`, `buyTicket`, proof, `confirm` | all confirmed | e.g. PLAYER2 [`0x3f5f2647…`](https://sepolia.etherscan.io/tx/0x3f5f2647523cfd1bf130db24cfb97744c0443790d1b5ad398031d0177d00f0b9), [`0xb31b11a1…`](https://sepolia.etherscan.io/tx/0xb31b11a1eb02247212703f34dee89bb8a7292259cd73c5421fa5fb8670aa8aaf) | see below |
| PLAYER5 (cUSDT balance 0) buys a ticket | no revert; proof false; `confirm` deleted it (state None, not listed) | [`0xef427ba0…`](https://sepolia.etherscan.io/tx/0xef427ba04afea7d8499af915f6c2d689a05d3c90eca891af809f7fe13edb5c0d), [`0x1cb40669…`](https://sepolia.etherscan.io/tx/0x1cb406699664b05b3eccc934043b9e1c3841c716c62e25c76e62b1739bb585ea) | 2,104,087 / 387,433 |
| Free careers (`free-play-run.mjs`) | see the wallets table | battles 151–166 | battle 8.95–9.71 M |
| PLAYER2's second creature (179) fights after the end (block 12315281, `lastActive` 1796987604 ≥ end 1796987544) | standing 4 → 2 | [`0x15188691…`](https://sepolia.etherscan.io/tx/0x15188691244e3c7fbc92f0ca61230781e4e78f85371d3e6f4eb07fb6c313d4c8) | 8,583,617 |
| Season 0: `count` (8 tickets, one call; the late battle left unsettled did not block it) | 7 played, 1 idle | [`0x33120873…`](https://sepolia.etherscan.io/tx/0x331208732435b0a4873c271200ec9077fb6543c61feacbc935e5a492afac9a28) | 1,366,270 |
| Season 0: `finalize` (7 ranked; seed 20 taken; treasury 2.4 paid) | reserve 60 → 40 | [`0xfe7e11cc…`](https://sepolia.etherscan.io/tx/0xfe7e11cccd88cadc09a2fd03d4ee279aef8adb8360f773918305f1d4b037af18) | 2,302,723 |
| Season 0: `pay` (4 paid ranks, one call) | all paid | [`0x05d33358…`](https://sepolia.etherscan.io/tx/0x05d33358e070697c9438587afdca339b4f9f8f8f948ad02561d5811eacad4143) | 3,897,534 |
| Season 1: PLAYER3 and PLAYER7 tickets; PLAYER3 plays 1 battle (win), PLAYER7 idle | — | [`0x0b40d9ea…`](https://sepolia.etherscan.io/tx/0x0b40d9ea46640f3ead5b67bed60ece1c5a667eca3b6df40cba61b5fe7b20a9f3), [`0x3a48845d…`](https://sepolia.etherscan.io/tx/0x3a48845d0a4fab082167a864bb770eda0bd1dd01998b02041d36893f51b2ac06) | |
| Season 1: `count` (2), `finalize` (1 ranked, seed 20), `pay` | PLAYER3 got the whole pool 26.3; reserve 40 → 20 | [`0xecc10347…`](https://sepolia.etherscan.io/tx/0xecc1034756a0ca2deac19f12a7603ef4eb57fd2b38116c5fea1d3fecc79a9b10), [`0x9dc74ccd…`](https://sepolia.etherscan.io/tx/0x9dc74ccd37a41933b5749971962ca1cdc70938262891242b34359f0b60457eab), [`0x059e6e4a…`](https://sepolia.etherscan.io/tx/0x059e6e4a4d6467762ec14d93a90f80d579c563a786417fb28e7beea00c3f8ab6) | 332,372 / 1,450,069 / 1,076,820 |

### Season 0: wallets, ranking and prizes

| Wallet | Ticket order | Played (free careers, battles: results) | Standing (x2) | Rank | Prize (cUSDT) | Decrypted balance change |
|---|---|---|---|---|---|---|
| PLAYER8 | 7 | creature 185, 3 battles: W W W | 6 | 1 | 67.20 | +67.20 |
| PLAYER2 | 1 | creature 178, 3 battles: W L L; creature 179, 1 battle: W, then a LATE battle after the end | 2 (4 without the late rule) | 2 | 40.45 | +40.45 |
| PLAYER3 | 2 | creature 180, 2 battles: L W | 2 | 3 | 29.75 | +29.75 |
| PLAYER6 | 4 | creature 182, 2 battles: W L | 2 | 4 | 3.00 (exactly the price: weight-0 band) | +3.00 |
| PLAYER7 | 5 | creature 184, 1 battle: W | 2 | 5 | 0 | 0 |
| PLAYER4 | 3 | creature 181, 1 battle: L; creature 183, 2 battles: L L | 0 | 6 | 0 | 0 |
| PLAYER9 | 6 | creature 186, 1 battle: L | 0 | 7 | 0 | 0 |
| deployer | 8 | never played (idle) | 0 | unranked | 0 | +2.40 (treasury 10% of 8 tickets) |
| PLAYER5 | — | no tokens: ticket deleted | — | — | — | 0 |

Ties on score 2 were ordered by ticket order (no Radiant or Scarred cards). Pool: 100 sponsored + 8 × 2.55 + seed 20 = 140.4 cUSDT; N = 7, k = 4, floor F = 3, rest R = 128.4, weights 60 / 35 / 25 / 0 → the prizes above, equal to `prizeList(7, 140.4)` on chain; dust 0. Season 1's pool after finalize: 8 × 0.15 = 1.2 stored + projected seed 20 = 21.2 (`seasonInfo`). The paid half got at least 3 cUSDT each, the podium the weighted bonus.

### Gas per function on Sepolia (gasUsed)

| Function | n | gasUsed |
|---|---|---|
| `buyTicket` | 11 | 2,104,083 – 2,105,499 |
| `confirm` (paid ticket) | 9 | 545,322 – 741,186 (first confirm of a season higher) |
| `confirm` (unpaid ticket, deleted) | 1 | 387,433 |
| `fundReserve` / `sponsor` | 1 / 1 | 2,063,366 / 1,751,392 |
| `count` | 2 | 1,366,270 for 8 tickets (≈ 170 k per ticket, 1–2 counted creatures each); 332,372 for 2 |
| `finalize` | 2 | 2,302,723 (7 ranked + seed + treasury transfer); 1,450,069 (1 ranked + seed + treasury transfer) |
| `pay` | 2 | 3,897,534 for 4 winners (≈ 0.97 M per winner); 1,076,820 for 1 |
| `Faucet.drip` (PLAYER7) | 1 | 1,145,941 |

Every call's gas is far under 14 M (largest: a battle, 9.71 M). ETH spent on the whole trial: deployer 2.779814297 → 2.779814141 ETH (0.00000016 ETH, base fee about 500–15,000 wei); the players' spends are of the same order; no top-ups were needed.

### Verified and not verified

Verified on chain: treasury-only funding of reserve and pool; reserve released 20 per finalized season (60 → 40 → 20) and shown in the projected pool beforehand; no free ticket for a wallet without tokens; idle ticket unranked with its money in the pool; the late rule (PLAYER2's standing 4 → 2 after one battle past the end; its unsettled late battle did not block `count`); the ranking by stored keys; prizes equal to `prizeList`; every winner's encrypted balance rising by exactly its prize (user-decrypted with each wallet's own permit before and after); treasury receiving 10% of each season's tickets; seasons closed in order; the close script ran without needing a settlement (every on-time battle was already settled).

Not verified here: `count` and `pay` pages at the scale of the mock cost table (8 and 4 here); a season with a rounding dust above 0; a Radiant or Scarred card in a tie-break (no evolution in these careers); the public instance (not deployed).

### Commands

```bash
cd tools/e2e
node season2-deploy.mjs --instance trial
node season2-run.mjs --step treasury --sponsor 100 --reserve 60
node season2-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY            # also PLAYER3, 4, 6, 7, 8, 9, DEPLOYER
node season2-run.mjs --step noticket --player PLAYER5_PRIVATE_KEY
node free-play-run.mjs --deployment final --player PLAYER2_PRIVATE_KEY --battles 3   # and the other careers above
node season2-run.mjs --step balances --label before
node season2-run.mjs --step late --player PLAYER2_PRIVATE_KEY --creature 179 --deployment final
node season2-close.mjs --instance trial --season 0
node season2-close.mjs --instance trial --season 1
```

## Season vault v2, second trial: empty seasons skipped

2026-12-11, 12:18–13:11 UTC. A second TRIAL instance of `SeasonVaultV2`, built with the change that lets `finalize` skip empty seasons: a season with no ticket (confirmed or pending) needs no closing; the next `finalize` moves its pool into the finalized season's pool; the reserve seed goes only to a season with at least one ranked ticket; new views `projectedCarry(season)` and `nextToClose()`. Season 0 lasts 1,500 s, every later season 480 s. Test wallets only (deployer, PLAYER2–5); not the public instance. Scripts as in the first trial (`season2-deploy.mjs` now takes `--first-length` / `--length` for the trial; `season2-close.mjs` defaults to `nextToClose()`); record: `tools/e2e/deployments/sepolia-season2-trial.json` (the first trial's record is now `sepolia-season2-trial-1.json`); raw data: `docs/measurements/season2-*-sepolia-2026-12-11T12-1*.json` to `…T13-11-*.json`, the `free-play-sepolia-final-2026-12-11T12-26-*.json` and `…T13-03-00-364Z.json` records, and the view snapshots under `snapshots` in the record.

### Contract and parameters

SeasonVaultV2 (trial 2): [`0xd05b13Cb04e1167f7bd97C343888804343bB3e48`](https://sepolia.etherscan.io/address/0xd05b13Cb04e1167f7bd97C343888804343bB3e48), block 12315577, creation [`0x146769ac…`](https://sepolia.etherscan.io/tx/0x146769acafddb2374ce4f0dd50edbf9ce77f8e3bc9ab70420a2f345962c33786) (33,295,751 gas; 21,159 bytes of code). Game, token, faucet, treasury and every other parameter as in the first trial (price 3 cUSDT, 5 careers, 100 tickets, `paidBps` 5000, weights 60 / 35 / 25 then 12 / 7 / 4 / 2 / 0, `seedPerSeason` 20 cUSDT). Genesis 1796991672; season 0 ends 1796993172; seasons 1, 2, 3 end 1796993652, 1796994132, 1796994612.

### Steps

| Step | Result | Tx | Gas |
|---|---|---|---|
| Treasury: USDTMock mint 163, approve, `wrap(deployer)`, `setOperator` | done | [`0x2f857f73…`](https://sepolia.etherscan.io/tx/0x2f857f7376104e06815c3fb0f71452380a4b2d4831361cb3581e9b68784f46b4), [`0x8058fa1a…`](https://sepolia.etherscan.io/tx/0x8058fa1a6c2dfbba2dd628986a310611f7b8d53fa39e695b428934c6eee9faf1), [`0xe2bec22d…`](https://sepolia.etherscan.io/tx/0xe2bec22d3e195ae84e95f1c65364c1b377b00990a20bbd00ad525ae20508f825), [`0x36ae1640…`](https://sepolia.etherscan.io/tx/0x36ae164080e0f75a806d0e366da2e733a793afb2510b3fa6fa1b1ec0f023fa22) | 140,992 / 128,632 / 817,120 / 133,549 |
| `fundReserve(60)` before genesis + `confirm` | reserve 60 | [`0xa6747bb5…`](https://sepolia.etherscan.io/tx/0xa6747bb566fba8c3661a6b1cc5cf136ba3ce89c4b1b09cae6a6d161b57a887d8), [`0xc6bde0c5…`](https://sepolia.etherscan.io/tx/0xc6bde0c5c7c44ffb4ae35f2b09369dbe7b19d78cf779d5559ffa05ede7c596cb) | 2,063,366 / 484,087 |
| `sponsor(100)` into season 0 + `confirm` | season 0 projected pool 120 (100 + seed 20) | [`0x0a371e98…`](https://sepolia.etherscan.io/tx/0x0a371e98d67c8481873e3a57e05b79e2a34fef54644e9ef329d942f758e9a0bf), [`0xbb88a2e4…`](https://sepolia.etherscan.io/tx/0xbb88a2e4bcd595a07b732a57f958fcd6e30eae3024cc20d3f6317adb996d7b0a) | 1,751,388 / 485,910 |
| Season 0: 5 tickets (PLAYER2, 3, 5, deployer, 4); PLAYER5 dripped 50 from the faucet first | all confirmed | e.g. PLAYER2 [`0x4af9eb0b…`](https://sepolia.etherscan.io/tx/0x4af9eb0bc7d9a050885d0ed7b868cf3e9e870e7e1a664288091e241bcf4a206e), [`0xc259063e…`](https://sepolia.etherscan.io/tx/0xc259063e93f1cd4e91c9b43da42b0f4a32ec21e0c5276d55c065f9576d604994); PLAYER5 drip [`0xbcaeee94…`](https://sepolia.etherscan.io/tx/0xbcaeee945c90206bff5ee8b98900b31251d36ab75b0350dde74c1f397d404b51) | `buyTicket` 2,104,083 – 2,105,687; `confirm` 545,322 – 741,162; drip 1,145,945 |
| Season 0: free careers of PLAYER2–5 (one creature each, 3 / 1 / 2 / 3 battles); deployer idle | see the ranking table | battles 171–179 | battle 8.95–9.71 M |
| Season 0: `count` (5 tickets, one call) | 4 played, 1 idle | [`0x47f7b732…`](https://sepolia.etherscan.io/tx/0x47f7b732d2aa47f6423614653e43ee28bac80edb0fdda58550ce05a8e9560e50) | 828,146 |
| Season 0: `finalize` (4 ranked; seed 20; treasury 1.5 paid) | pool 132.75; reserve 60 → 40; dust 0.000001 to season 1 | [`0xe0b1a513…`](https://sepolia.etherscan.io/tx/0xe0b1a513b82e9f7d251c62a91179fcd3e8f82532d1d8e1a1b8e064b3ca654122) | 1,934,693 |
| Season 0: `pay` (2 paid ranks, one call) | all paid | [`0x6400b812…`](https://sepolia.etherscan.io/tx/0x6400b8127e6cae571c7cfac536597d6bda176dfd5fa05bb473f705f69cf2e23e) | 2,018,804 |
| Seasons 1 and 2: no ticket, no transaction to the vault | ended, not closed | — | — |
| Season 3: PLAYER3 ticket, one free-play creature, 1 battle (win, battle 180) | 1 ticket, played | [`0x3c8fa266…`](https://sepolia.etherscan.io/tx/0x3c8fa266ad3431bd114b744f77591616a4d107fa6accc35e62d054446419c895), [`0x64dc70c9…`](https://sepolia.etherscan.io/tx/0x64dc70c98cc57c772b0f6383e24917c7654437818d0ce721fd0c2ab2ccec243a), battle [`0x9fea6620…`](https://sepolia.etherscan.io/tx/0x9fea6620f58ef220d060322ca1e80b9928dcad3912a40f473876709b1adacd95) | 2,204,485 / 741,174 / 9,608,365 |
| Season 3: `season2-close.mjs --instance trial` (no `--season`: `nextToClose()` = 3): `count` (1) | counted | [`0xd65742b3…`](https://sepolia.etherscan.io/tx/0xd65742b34c2fd85cf7d78ad8fa204521a7770928e079964244eab31c571f9a58) | 200,233 |
| Season 3: `finalize(3)` directly, skipping seasons 1 and 2 (1 ranked; seed 20; treasury 0.3 paid) | pool 23.300001 = 2.55 + seed 20 + carry 0.750001; reserve 40 → 20 | [`0x0df1ce38…`](https://sepolia.etherscan.io/tx/0x0df1ce38413edcbe2efe6ea3907da9659ef6b7afdfdd3611e82d5095a089fdcd) | 1,456,087 |
| Season 3: `pay` (1) | paid 23.300001 | [`0xf7e589da…`](https://sepolia.etherscan.io/tx/0xf7e589da12459b20954ff02840f409257313c54200a4496efdebe79d8f3cb942) | 1,078,822 |
| `season2-close.mjs --instance trial` once more | printed "nothing to close", exit 0, no transaction | — | — |

### Season 0: ranking and prizes

| Wallet | Ticket order | Played (battles: results) | Standing (x2) | Rank | Prize (cUSDT) | Decrypted balance change |
|---|---|---|---|---|---|---|
| PLAYER5 | 3 | creature 189, 3 battles: W W W | 6 | 1 | 83.052631 | +83.052631 |
| PLAYER4 | 5 | creature 190, 2 battles: W W | 4 | 2 | 49.697368 | +49.697368 |
| PLAYER2 | 1 | creature 192, 3 battles: L W L | 2 | 3 | 0 | 0 |
| PLAYER3 | 2 | creature 191, 1 battle: L | 0 | 4 | 0 | 0 |
| deployer | 4 | never played (idle) | 0 | unranked | 0 | +1.5 (treasury 10% of 5 tickets) |

Pool: 100 sponsored + 5 × 2.55 + seed 20 = 132.75 cUSDT; N = 4, k = 2, floor 3, weights 60 / 35 → 83.052631 and 49.697368, equal to `prizeList(4, 132750000)` on chain; dust 0.000001 (1 unit), carried to season 1. Before `finalize`, `prizeTable(0)` showed the projection for 5 tickets (all assumed to play: 64.875 / 39.09375 / 28.78125); the projected pool 132.75 and seed 20 equalled the finalized ones.

### Empty seasons: views before and after

| Read | Season 1 | Season 2 | Season 3 | `nextToClose()` | `nextToFinalize` | `reserve` |
|---|---|---|---|---|---|---|
| after season 0 closed (time 1796993256, in season 1) | open; projected pool 20.750001 (stored 0.750001 + seed 20) | upcoming; seed 20, carry 0.750001 | upcoming; seed 20, carry 0.750001 | none | 1 | 40 |
| season 3 started, before its ticket (1796994144) | ENDED (phase 2, 0 / 0), not finalized, pool 20.750001 | ENDED (2, 0 / 0), not finalized, carry 0.750001 | OPEN | none | 1 | 40 |
| season 3 ended, before the close (1796994636) | ENDED, not finalized | ENDED, not finalized | ENDED (2, 0 / 1); projected seed 20, carry 0.750001, pool 23.300001, `prizeTable` [23.300001] | (true, 3) | 1 | 40 |
| after the close (1796994684) | FINALIZED (4, 0 / 0); `seasonInfo`: finalized true, pool 0, seed 0, ranked 0 | FINALIZED (4, 0 / 0); finalized true, pool 0, seed 0, ranked 0 | FINALIZED (4, 1 / 1); pool 23.300001, seed 20, ranked 1 | none | 4 | 20 |

Events of `finalize(3)`: `Seeded(3, 20, reserveLeft 20)`, `Finalized(3, ranked 1, paidRanks 1, pool 23.300001, floor 3, dust 0)`, `TreasuryPaid(3, 0.3)`. Season 4 after the close: stored pool 0.15 (5% of the season 3 ticket), projected seed 20. PLAYER3's decrypted balance went 91.7 → 115.000001 (+23.300001, its prize).

### Gas per function on Sepolia (gasUsed)

| Function | n | gasUsed |
|---|---|---|
| `buyTicket` | 6 | 2,104,083 – 2,105,687 (season 0); 2,204,485 (season 3, first ticket of the season) |
| `confirm` (paid ticket) | 6 | 545,322 – 741,174 |
| `fundReserve` / `sponsor` + `confirm` | 1 / 1 | 2,063,366 + 484,087 / 1,751,388 + 485,910 |
| `count` | 2 | 828,146 for 5 tickets; 200,233 for 1 |
| `finalize` | 2 | 1,934,693 (4 ranked + seed + treasury transfer); 1,456,087 (1 ranked + 2 skipped seasons + seed + treasury transfer) |
| `pay` | 2 | 2,018,804 for 2 winners; 1,078,822 for 1 |

Every call's gas is under 14 M (largest: a battle, 9.71 M). Deployer ETH 2.7798141406841341 → 2.779813196836111073 (0.00000094 ETH for the whole trial).

### Verified and not verified

Verified on chain: `finalize(3)` succeeded with seasons 1 and 2 never finalized; the 5% share and dust stored in season 1 (0.750001) landed in season 3's pool; the reserve fell 60 → 40 → 20, once for season 0 and once for season 3, nothing for seasons 1 and 2; the skipped seasons read as finalized in `seasonInfo` (pool, seed and ranked 0) and `phase` (4, 0 / 0); `nextToClose()` reported nothing while only empty seasons had ended, (true, 3) after season 3 ended, nothing after the close; `season2-close.mjs` without `--season` closed season 3 directly and printed "nothing to close" on the next run; the projected seed, carry and pool of season 3 equalled the finalized values; prizes equal to `prizeList`; winners' encrypted balances rising by exactly their prizes (user-decrypted before and after); treasury receiving 10% of each season's tickets.

Not verified here: a ticketed or pending-ticket season blocking a later `finalize` (`PreviousSeasonOpen(thatSeason)`), a sponsor deposit confirmed after its season was skipped, a season with tickets but none ranked taking no seed, and skipping hundreds of seasons (covered on the mock in `contracts/test/SeasonV2.skip.ts`: `finalize` skipping 400 empty seasons, each with a pool, 2,780,226 execution gas); the public instance (not deployed).

### Commands

```bash
cd tools/e2e
node season2-deploy.mjs --instance trial --first-length 1500 --length 480
node season2-run.mjs --step treasury --sponsor 100 --reserve 60
node season2-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY            # also PLAYER3, PLAYER5, DEPLOYER, PLAYER4
node season2-run.mjs --step balances --label before
node free-play-run.mjs --deployment final --player PLAYER2_PRIVATE_KEY --battles 3   # PLAYER3 1, PLAYER4 2, PLAYER5 3
node season2-close.mjs --instance trial                                     # season 0 (nextToClose)
# seasons 1 and 2 pass with no ticket
node season2-run.mjs --step ticket --player PLAYER3_PRIVATE_KEY            # in season 3
node free-play-run.mjs --deployment final --player PLAYER3_PRIVATE_KEY --battles 1
node season2-close.mjs --instance trial                                     # season 3, skips 1 and 2
node season2-close.mjs --instance trial                                     # nothing to close
node season2-run.mjs --step balances --label after-season-3
```

## Season vault v2: the public instance

2026-12-11, 13:21–13:27 UTC. Same build as the second trial (commit `6f4b287`, 21,159 bytes). Record: `tools/e2e/deployments/sepolia-season2.json`; raw data: `docs/measurements/season2-deploy-public-sepolia-2026-12-11T13-21-29-597Z.json` and the two `season2-treasury-sepolia-2026-12-11T13-2*.json` records.

SeasonVaultV2: [`0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027`](https://sepolia.etherscan.io/address/0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027), block 12315876, creation [`0xd80d48b7…`](https://sepolia.etherscan.io/tx/0xd80d48b77f392f6c36579a4b51440f715be9c431445e8b6faa4ef258ee36dd73) (33,295,751 gas). Game `0xdF034c5B…AF7db`, token cUSDTMock `0x4E7B06D7…54491`, faucet `0xA128203A…BaE7`, treasury = deployer. Price 3 cUSDT, 5 careers per ticket, 100 tickets, paid half, weights 60 / 35 / 25 then 12 / 7 / 4 / 2 / 0 at bands 1 / 5 / 10 / 30 / 50 %, `seedPerSeason` 20 cUSDT. Genesis 1796995584 (2026-12-11 13:26:24 UTC); Season 0 lasts 172,800 s (ends 2026-12-13 13:26:24 UTC), every later season 86,400 s.

| Step | Result | Tx | Gas |
|---|---|---|---|
| `fundReserve(200)` before genesis + `confirm` | reserve 200 | [`0xd94fe0b0…`](https://sepolia.etherscan.io/tx/0xd94fe0b0752f549d7fa7e9a815aff084d9d03fc8af02019b1a6784d2aedfbf2b), [`0x162d5da4…`](https://sepolia.etherscan.io/tx/0x162d5da454560e39aab9cd1b700cd05cf1868ccd486f292b70d283766db6a08d) | 2,063,362 / 484,111 |
| `sponsor(100)` into Season 0 + `confirm` | Season 0 projected pool 120 (100 + seed 20) | [`0xa5b80a2c…`](https://sepolia.etherscan.io/tx/0xa5b80a2cd755ffcbc962e57f006728449231bf24996be451b8f06255dffc976f), [`0xa6890a40…`](https://sepolia.etherscan.io/tx/0xa6890a40d1fd07506dc8efcd16d353dd2b1fd28604a64caaf1d08e789420e28a) | 1,751,392 / 485,922 |

Read back from the chain after funding: `reserve` 200, `seasonInfo(0).pool` 120, `nextToFinalize` 0, no ticket yet.

```bash
cd tools/e2e
node season2-deploy.mjs --instance public --first-length 172800 --length 86400
node season2-run.mjs --instance public --step treasury --sponsor 100 --reserve 200   # again after genesis for the sponsor
node season2-deploy.mjs --instance public --publish
node season2-close.mjs --instance public                                             # after a season's end
```
