# Imago: a creature battler where your creature's nature is encrypted, even from you

**Guess your creature's hidden nature right and it evolves Radiant; misread its element and it's Scarred. Even you can't see it.**

**Imago is a browser game on Zama's FHEVM (Sepolia).** You hatch a creature whose element and affinity are drawn onchain and encrypted: nobody can read them, you included. Every battle is fought by the contract on those encrypted values; you only get signs. When you're sure, you call its evolution. When your first game ends, its sealed values open, its six rivals' too, and your browser recomputes all six battles from chain data: **6/6 verified**. No game server decides anything: every rule runs in the contract.

![Network: Sepolia](https://img.shields.io/badge/network-Sepolia-5b4bd6) ![Zama FHEVM v0.14](https://img.shields.io/badge/Zama%20FHEVM-v0.14-ffd208) ![ERC-7984 prizes](https://img.shields.io/badge/prizes-ERC--7984-2f9e6e) ![Contracts verified on Etherscan and Sourcify](https://img.shields.io/badge/contracts-verified%20on%20Etherscan%20%26%20Sourcify-2b7bb9) ![Tests: 1,214 passing](https://img.shields.io/badge/tests-1%2C214%20passing-2f9e6e)

**[Play](https://playimago.xyz)** · **[Demo video, 2 min](https://youtu.be/6To6px8eSLE)** · **[Submission post](https://x.com/play_imago/status/2132153033647944023)** · **[Judges start here](#for-judges)**

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Built for the Zama Developer Program, Mainnet Season 5 · Confidential Gaming.** Best on a desktop browser; tested with MetaMask and Phantom (Testnet Mode on), or play as a guest with no wallet at all.

**Try it in one click**

1. **1 minute, no wallet:** [a finished first game, replayed and checked in your browser](https://playimago.xyz/watch?creature=149): Embermoth #149, Radiant, **6/6 verified** from chain events alone.
2. **5 minutes, no wallet:** [playimago.xyz](https://playimago.xyz) → "Start your first game". You play as a guest: a game key stays in your browser and test ETH arrives by itself. No wallet window opens; your first battle result is on screen about 70 seconds later.
3. **Terminal:** `pnpm install && pnpm test` ([Run locally](#run-locally)).

![Hatch: element and affinity are encrypted, even its owner can't see them. Battle: the focus matches the hidden affinity, replayed from chain data. Evolve: guessed right, Radiant; misread element, Scarred.](docs/three-frames.png)

**Live on Sepolia** (block 12330322, 13 Dec 2026): 101 eggs hatched · 397 battles fought (367 settled) · 40 careers finished · 20 first games published to [/watch](https://playimago.xyz/watch) (publishing is optional), every one replaying to "6/6 verified" with no wallet. Battles fought is the contract's `battleCount()`, the number the site shows; the rest is counted from its events: `cd tools/e2e && pnpm install && node usage.mjs` (public RPC, no keys).

| | |
|---|---|
| Game contract | [`ImagoGame` 0xdF03…F7db](https://sepolia.etherscan.io/address/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db), source verified on Etherscan and [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db) |
| Ranked seasons | [`SeasonVaultV3` 0x8C4b…f1B3](https://sepolia.etherscan.io/address/0x8C4baF814f5008138dffD3a0222125b7cD19f1B3), source verified on Etherscan and [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x8C4baF814f5008138dffD3a0222125b7cD19f1B3), prizes in an ERC-7984 confidential token |
| FHE in the contract | `FHE.randEuint8`, `FHE.fromExternal`, arithmetic and comparisons on ciphertexts, `FHE.allow` per owner, `FHE.makePubliclyDecryptable`, `FHE.checkSignatures` ([how each is used](#why-zama-and-where-the-game-uses-it)) |
| Tests | 1,214 passing: rules 51 · contracts 259 · web 774 · api 130 |
| License | [BSD-3-Clause-Clear](LICENSE) |

## How it plays

1. **Hatch** a hunchling. Its element (Fire, Grass, Earth, Water) and affinity (Power, Armor, Speed, HP) are encrypted the moment they are drawn. Even its owner is refused: press "Decrypt my nature" and Zama's network answers `NOT_ENTITLED`.
2. **Battle.** Split 16 points over four stats and pick a focus; your browser encrypts and seals the setup. The contract fights on the encrypted nature, your setup and your rival's setup. You see your hits as small ranges next to what you'd expect, and now and then "Attuned!": it only ever appears when your focus matches the hidden affinity, so it is the one sure sign.
3. **Evolve when you're sure.** Two guesses in the Lab (its element and its affinity), sent with your next battle; the contract scores them against the encrypted nature. Both right: Radiant, stronger and worth more the earlier you call it. Element right, affinity wrong: Plain. Element wrong: Scarred.
4. **Check it.** At the end of the career its sealed values open, with a proof the contract checks, and your browser recomputes every battle with the open rules engine: "6/6 verified". One optional transaction publishes the proof; from then on anyone can verify the career on `/watch`, with no wallet and no decryption service.

**Why it needs encryption.** If the nature were public there would be nothing to read and no surprise at evolution; if setups were public every defender could be countered; a game server could hide them, but then you would have to trust it. Here the game runs onchain and the checking runs in your browser: [why Zama, and where the game uses it](#why-zama-and-where-the-game-uses-it).

## Who sees what

| Value | Encrypted | Who can read it while the career runs | Opens to everyone |
|---|---|---|---|
| Element and affinity | yes, drawn in the contract (`FHE.randEuint8`) | nobody, not even the owner: only the contract holds access | the evolution reveals the true element and the class; retirement opens both |
| Battle setup (4 stats and focus) | yes, encrypted in the browser, checked on entry (`FHE.fromExternal`) | nobody | at retirement |
| Battle dice (hits, crits, "Attuned!") | yes, drawn in the contract | nobody | once both creatures have retired (`revealDice`, sent by the site; a first game opens all six at its end) |
| Rival and arena | no: drawn from block randomness in the transaction before, so it is fixed before you seal | everyone: you see both and plan around them (a creature of the arena's element hits harder there) | at once |
| Winner | yes | everyone, right after the battle (public decryption, KMS proof checked by the contract) | right after the battle |
| Hit ranges (shared view) | yes | the two owners | recomputable once the battle opens |
| Own view (HP bars, "Attuned!", effectiveness) | yes | that owner only (`FHE.allow`) | never needed: derivable once the battle opens |
| cUSDT balances | yes, ERC-7984 | the holder only | never |
| Ranked ranking and prizes | public by design | everyone: the contract checks the ranking and emits each prize (`PrizePaid`), so anyone can audit the payout | at close |

Every game value with the function that grants the access and the test that checks it: [docs/confidentiality.md](docs/confidentiality.md).

```mermaid
flowchart LR
  B["Your browser<br/>encrypts the setup<br/>decrypts your own view<br/>recomputes every battle"]
  G["ImagoGame (Sepolia)<br/>battle on ciphertexts<br/>evolution and career"]
  Z["Zama FHEVM<br/>coprocessor, KMS, relayer"]
  V["SeasonVaultV3<br/>tickets, ranking check, payouts"]
  T["cUSDT<br/>ERC-7984"]
  B -- "encrypted input + proof" --> G
  G -- "FHE operations" --> Z
  Z -- "public result + KMS signature" --> B
  B -- "settle: proof checked onchain" --> G
  V -- "reads scores" --> G
  T -- "one-transaction ticket" --> V
  V -- "prize transfers" --> T
```

## Why Zama, and where the game uses it

Imago needs four things at once, and Zama's FHEVM gives all four on a public chain:

- **A secret nobody holds.** The nature must stay hidden from everyone, its owner included. With commit-reveal or a zero-knowledge proof, someone has to know the secret to commit to it or prove it. With FHE the contract draws it encrypted and computes on it, and nobody ever holds it in the clear.
- **A battle between two players who are never online together.** Your rival defends with the setup its owner sealed earlier and went away. The contract fights both sealed setups and both hidden natures in one transaction, and neither side reveals anything.
- **Dice nobody sees first.** Hits, crits and "Attuned!" come from encrypted random numbers drawn by the contract, so no player and no block producer knows the roll before the battle is fought.
- **Secrets that open with a proof.** When a career ends, Zama's decryption network opens its values with a signature the contract checks. Your browser then replays every battle and shows "6/6 verified", trusting neither us nor a game server.

Ranked adds a fifth: prizes are paid in ERC-7984, Zama's confidential token standard, so a winner's balance stays private.

| In the game | Zama feature | Code |
|---|---|---|
| **Hatch:** element and affinity are drawn and sealed | encrypted randomness (`FHE.randEuint8`); access control grants them to the contract only (`FHE.allowThis`) | [`ImagoGame.sol`](contracts/contracts/ImagoGame.sol) |
| **"Decrypt my nature"** answers `NOT_ENTITLED`, even for the owner | user decryption works only for addresses the access control allows | [`web/src/fhe/`](web/src/fhe) |
| **Seal a setup:** 16 points and a focus, encrypted in your browser | client-side encryption with one input proof (`@zama-fhe/sdk`), taken in by `FHE.fromExternal` | [`web/src/fhe/`](web/src/fhe), [`ImagoGame.sol`](contracts/contracts/ImagoGame.sol) |
| **Battle:** speed order, hits, crits, armor, HP, element and arena bonuses | arithmetic and comparisons on encrypted integers (`add`, `sub`, `mul`, `select`, `lt`, `eq` on `euint8` to `euint64`); dice from `FHE.randEuint8`, contract-minted rivals' setups from `FHE.randEbool` | [`BattleLib.sol`](contracts/contracts/BattleLib.sol), [`ImagoGame.sol`](contracts/contracts/ImagoGame.sol) |
| **Your hit ranges, HP bars and "Attuned!"** | `FHE.allow` gives each owner its own view; user decryption with one signature that lasts 30 days | [`CareerLib.sol`](contracts/contracts/CareerLib.sol), [`web/src/fhe/`](web/src/fhe) |
| **The result on screen** | the winner is made publicly decryptable (`FHE.makePubliclyDecryptable`); `settle` writes it only with a valid KMS proof (`FHE.checkSignatures`) | [`CareerLib.sol`](contracts/contracts/CareerLib.sol) |
| **Evolution:** your two guesses scored against the hidden nature | encrypted equality (`FHE.eq`, `FHE.and`); the evolution code opens publicly | [`BattleLib.sol`](contracts/contracts/BattleLib.sol), [`CareerLib.sol`](contracts/contracts/CareerLib.sol) |
| **"6/6 verified"** | retirement makes the nature and every setup publicly decryptable, the dice once both creatures have retired; `publish` stores them checked against the KMS proof; your browser recomputes every battle | [`ExitLib.sol`](contracts/contracts/ExitLib.sol), [`packages/rules`](packages/rules) |
| **Ranked ticket** in one transaction | ERC-7984 `confidentialTransferAndCall`; the vault checks the encrypted amount with `FHE.eq` | [`SeasonVaultV3.sol`](contracts/contracts/season/SeasonVaultV3.sol) |
| **Ranked prizes** | paid into ERC-7984 balances that only the holder can decrypt | [`SeasonVaultV3.sol`](contracts/contracts/season/SeasonVaultV3.sol) |

FHE work per battle: 10.0 M HCU (50% of the per-transaction limit), the heaviest battle 13.3 M; the heaviest player transaction 12.3 M gas, under the 16.78 M cap (HCU: [docs/measurements.md](docs/measurements.md); gas on Sepolia: [docs/measurements-sepolia.md](docs/measurements-sepolia.md)).

## For judges

| Criterion | Where to see it |
|---|---|
| Gameplay and UX | The first game teaches one rule per battle and ends in an evolution. A "How it works" card and [How to play](https://playimago.xyz/how-to-play) give the four steps up front; rival, arena and its element bonus are shown before you seal. |
| Confidentiality design | The nature is hidden from everyone, owner included, and every battle is computed on it; setups stay sealed until retirement; each side gets its own private view. Try "Decrypt my nature": the real `NOT_ENTITLED`. [Who sees what](#who-sees-what). |
| Fairness | Nature and dice are drawn onchain with encrypted randomness; rival and arena are fixed one transaction earlier from block randomness and shown before you seal. At the end everything opens and your browser recomputes every battle against the result the contract settled. |
| Functionality | Full careers on Sepolia, egg to retirement, every result written with a KMS proof; 20 careers replay to "6/6 verified" for anyone on [/watch](https://playimago.xyz/watch). Ranked seasons pay prizes in encrypted balances. |
| Demo quality | [2-minute video](https://youtu.be/6To6px8eSLE), real person, the owner's own voice |
| Code quality | The battle contract is tested against a reference simulation of the rule (same inputs, same result); access tests check who-sees-what stage by stage; HCU per transaction is measured in tests. |

**Check it in two minutes:** open [a verified first game on /watch](https://playimago.xyz/watch?creature=149) (no wallet) and see six battles recomputed to "6/6 verified" → open [playimago.xyz](https://playimago.xyz), press "Start your first game", hatch, seal battle 1 → press "Decrypt my nature" and get `NOT_ENTITLED`.

**A whole first game takes about five minutes:** six battles against rivals reserved for you, an evolution, then "Finish" and the "6/6 verified" card.

## Ranked seasons

Daily seasons, paid in **cUSDT**, an ERC-7984 confidential token on Sepolia (free from the in-game faucet).

- **One ticket per wallet per season, 3 test cUSDT, one transaction:** `confidentialTransferAndCall` into the vault, whose hook records the ticket; the site sends the payment proof for you.
- **A ticket counts the first five eggs you hatch after buying it**, in hatch order (the first game does not count). 85% of every ticket goes to the season pool, plus up to 20 cUSDT a season from a reserve held in the contract; the project can also seed a season's pool.
- **The top half of the ranked tickets get the ticket price back first;** the rest of the pool is shared, weighted towards the top. Prizes land in ERC-7984 balances that only the holder can read; the ranking and each prize are public, so anyone can audit the payout.
- **Anyone can close a season:** the contract reads the scores from the game contract and checks the ranking itself.
- **Season 0** (48 h, on [`SeasonVaultV2`](https://sepolia.etherscan.io/address/0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027)) is closed and paid: a pool of 148.05 test cUSDT (100 seeded, 28.05 from 11 tickets, 20 from the reserve), prizes paid to the top three. On chain: [count](https://sepolia.etherscan.io/tx/0x4e602724824a1227b826c8ea24e4e093456df10540762d50ab9eef588a324056) · [ranking checked and fixed](https://sepolia.etherscan.io/tx/0x36e7f4f1a3950403218bb9c70f0331332665245ec3185725df5cac151f54e857) · [prizes paid](https://sepolia.etherscan.io/tx/0x9c380bfb0fe9e1e1eff03b5e84c4ec54b77a72abc1f69961f03b0c5b1973325f) ([record](docs/measurements/season2-close-s0-sepolia-2026-12-13T13-27-35-266Z.json)). Season 1 runs on [`SeasonVaultV3`](https://sepolia.etherscan.io/address/0x8C4baF814f5008138dffD3a0222125b7cD19f1B3) from 13 Dec 2026, 14:00 UTC, with a new season every 24 h.

## How verification works

When a creature retires, the contract makes its nature and every setup it sealed publicly decryptable; once both creatures of a battle are retired, one `revealDice` call (anyone may send it; the site sends it for you) opens that battle's dice (a first game's six battles open in the transaction that ends it). The Card page reads only chain data, public-decrypts what was opened, recomputes each battle with the open rules engine in [`packages/rules`](packages/rules) and compares the winner with the result the contract settled under a KMS proof. The optional `publish` transaction writes the opened values onchain, checked against the KMS proof; `/watch` then replays that career from the contract's events alone.

A first game never waits for another player: its two training rivals are minted by the contract at hatch and its four other rivals are sealed hunchlings reserved for that player (or minted by the contract with an encrypted random setup), and all six open together at the end.

**Fewer wallet windows.** Calls that anyone may send and that the contract checks itself (`settle`, the season's `confirm` and `publish` against a KMS proof; `revealDice` once both creatures are retired), are sent for browser-wallet players by small helper functions of the site, which only pay the gas; a wallet player confirms the hatch and the battles. Guests play without any window. Optional display names for players and creatures are stored by the site, authorised by a free wallet signature. None of this decides a result: the game itself runs onchain.

<details>
<summary><b>Measured costs on Sepolia</b> (gas and timings per step)</summary>

Sepolia, 9 Dec 2026: first games on the release candidate and on the live contract, which measured the same within a few percent. Full tables and raw data: [docs/measurements-sepolia.md](docs/measurements-sepolia.md), HCU locally: [docs/measurements.md](docs/measurements.md).

| Step | Gas used on Sepolia |
|---|---|
| `hatch` (first game: the creature and its two training rivals) | 3.37 – 3.56 M |
| `battle` + settlement of the previous battle | 9.09 – 11.22 M |
| `battle` + evolution + settlement of the previous battle | 10.36 – 12.27 M |
| Final `settle` (retires the creature and its six rivals, opens six battles' dice) | 4.55 – 4.70 M |
| `publish` (the whole first game in one transaction) | 0.64 M |

| Timing, 24 first-game battles | Median |
|---|---|
| Encrypt the setup (5 values, 1 proof) | 4.0 s |
| Battle submit → receipt | 8.7 s |
| Receipt → result public-decrypted with proof | 11.7 s |
| Click → result | 24.3 s |

Since these runs, the browser encrypts a complete setup as soon as you pause on it, so "Seal and battle" usually finds the proof ready.

**Guest play on the live site** (creatures 164 and 171, two runs in a fresh browser): 0 wallet windows, every transaction signed by the browser-held key, first click → first battle result 65–69 s, the "6/6 verified" card after 254–264 s with the battle replays skipped. Guest gas comes from the [`GuestGasV2`](https://sepolia.etherscan.io/address/0x2a638D195635E0de172da59760F924C6A34c7b67) contract, under a daily cap. The FHE public key and CRS are served from this site for a fast first encryption; the app checks their ids against Zama's relayer on every load and the SDK verifies the bytes against the onchain KMSGeneration contract.

</details>

## Repository map

| Path | What it holds |
|---|---|
| [`contracts/`](contracts) | `ImagoGame.sol` with its libraries `CareerLib.sol` (career, settlement, evolution, first-game rivals), `ExitLib.sol` (retirement, reveal, publication), `BattleLib.sol` (the encrypted battle rule); `season/SeasonVaultV3.sol` (Ranked: one-transaction tickets, ranking check, payouts in ERC-7984; Season 0 ran on `SeasonVaultV2.sol`) and its faucet. Hardhat tests on the FHEVM mock in `contracts/test/` |
| [`packages/rules/`](packages/rules) | `@imago/rules`: the deterministic rules engine (battle, private views, expected range, evolution, career) used by the tests and the browser, with the frozen reference simulation of the battle rule |
| [`web/`](web) | The game (Vite + React + TypeScript): village, Nest, Setup, Arena, Lab, Card, Ranked, Watch, How to play |
| [`api/`](api) | The site's helper functions: guest gas, the relays for calls anyone may send, display names |
| [`tools/`](tools) | Sepolia scripts for deploys, seasons, verification and measurements; the season economy simulation; the art pipeline |
| [`deployments/`](deployments) | Deployed addresses and ABIs read by the web app at build time |
| [`docs/`](docs) | Confidentiality, measurements, art pipeline, deployment |

## Run locally

Node 24 and pnpm 11.

```sh
pnpm install
pnpm test
pnpm --filter @imago/web dev
```

The dev server opens at http://localhost:5173 and plays against the contracts named in `deployments/sepolia.json`. On Windows PowerShell use `pnpm.cmd`. Contract tests alone: `cd contracts && npx hardhat test`. Deployment: [docs/deploy.md](docs/deploy.md).

Tests: rules 51 · contracts 259 (FHEVM mock: the battle rule against the reference simulation, the private views, career rules, the first game, matchmaking, settlement and proofs, access stage by stage, full "6/6 verified" careers, Ranked seasons, HCU per function) · web 774 · api 130.

## Art and sound

*Imago* is the biologist's word for a creature's final form. The drawings and UI parts are AI-assisted originals prepared with `tools/art` ([docs/art-pipeline.md](docs/art-pipeline.md)); fonts Lilita One and Fredoka (SIL Open Font License). Music and jingles are AI-generated originals; sound effects from Kenney's packs (CC0), each named in `assets/audio/sounds.json`.

## Beyond the first game

Free play matches you against other players' sealed hunchlings, picked from the pool with block randomness; while you're away, yours defends with its last sealed setup. Ranked counts your free-play careers.

