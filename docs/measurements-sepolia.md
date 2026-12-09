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
