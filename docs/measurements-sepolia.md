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
