# Imago

**Guess your creature's hidden nature right and it evolves Radiant; misread its element and it's Scarred. Even you can't see it.**

**Play:** https://playimago.xyz · no wallet needed · **Watch a verified career:** https://playimago.xyz/watch
Runs on Sepolia, Ethereum's test network: test ETH only, no real money.

![Hatch: element and affinity are encrypted, even its owner can't see them. Battle: the focus matches the hidden affinity, replayed from chain data. Evolve: guessed right, Radiant; misread element, Scarred.](docs/three-frames.png)

Live on Sepolia (block 12315927, 2026-12-11): 49 eggs hatched by 27 wallets · 172 battles settled · 20 careers finished; first games verified 6/6 from chain data alone (creatures 19, 22, 25, 29 among them). A battle takes about 24 s from click to result. Tests: rules 51, contracts 216, web 441. The counts come from the contract's events: `node tools/e2e/usage.mjs`.

## How it plays

1. **Hatch** a hunchling. Its element (Fire, Grass, Earth, Water) and affinity (Power, Armor, Speed, HP) are drawn onchain and encrypted. Nobody can read them, you included: press "Decrypt my nature" and the network refuses (`NOT_ENTITLED`).
2. **Battle.** Split 16 points across four stats and pick a focus. The contract fights on the encrypted nature. You see your hits as small ranges next to what you'd expect, and "Attuned!" when your focus matches the hidden affinity.
3. **Evolve when you're sure.** Name its element and affinity. Both right: Radiant (stronger, and worth more the earlier you call it). Element right: Plain. Element wrong: Scarred. If you never call it, battle 6 carries your guesses.
4. **Check it.** When the career ends everything opens, and your browser recomputes all six battles: "6/6 verified".

**What you need:** a browser. Press "Start your first game" and you play as a guest: the browser makes a game key that stays on your device, a little test ETH arrives by itself, and no wallet window opens at any point. The first battle result is on screen about 70 seconds after that click; a whole first game takes about five minutes. Prefer your own wallet? "Connect wallet" works too (tested: MetaMask, with a little Sepolia test ETH from a [faucet](https://cloud.google.com/application/web3/faucet/ethereum/sepolia)).

**Why it needs encryption:** if the nature were public there would be nothing to guess; if setups were public every defender could be countered; a game server could hide them, but then you would have to trust it. Here the game runs onchain and the checking runs in your browser.

**Ranked · Season 0:** a 48-hour season (daily seasons after it). Entry is one ticket per wallet per season: 3 test cUSDT, an ERC-7984 confidential token on Sepolia, free from the faucet on the Ranked screen. A ticket counts your next five free-play careers. 85% of every ticket goes to the season pool; the team added 100 cUSDT to Season 0, and a reserve held in the contract releases up to 20 into every season that is played. The top half of the ranked tickets get their ticket price back first, then the rest of the pool is shared, weighted towards the top; prizes are paid straight into encrypted balances. Anyone can close a season: the contract reads the scores from the game contract and checks the ranking itself. Contract: [`SeasonVaultV2`](https://sepolia.etherscan.io/address/0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027). A full season already run end to end on Sepolia (trial vault, 5 tickets): [count](https://sepolia.etherscan.io/tx/0x47f7b732d2aa47f6423614653e43ee28bac80edb0fdda58550ce05a8e9560e50) · [finalize](https://sepolia.etherscan.io/tx/0xe0b1a513b82e9f7d251c62a91179fcd3e8f82532d1d8e1a1b8e064b3ca654122) · [payouts](https://sepolia.etherscan.io/tx/0x6400b8127e6cae571c7cfac536597d6bda176dfd5fa05bb473f705f69cf2e23e).

This project is not audited, endorsed or operated by Zama. Use at your own risk. · [License: BSD-3-Clause-Clear](LICENSE) · Updates: https://x.com/play_imago

---

## For judges

| Criterion | Where to see it |
|---|---|
| Gameplay and UX | Your first game teaches one rule per battle and ends in an evolution (at the latest at the end of its life). Rival and arena are shown before you set 16 points and a focus; watch the fight, look for "Attuned!" and read "expected vs. you hit", evolve when you're sure. In free play, rivals are matched by evolution stage. |
| Confidentiality design | Three layers. The nature is encrypted from everyone, owner included, and every battle is computed on it without opening it, until evolution; whether your focus matches it is checked under encryption. In every battle both sides' setup and focus are sealed, before and after evolution: your last sealed setup defends while you are away. The same battle gives each side a different, coarse private view. Evolution is the designed reveal of the hidden nature; the setup layer stays sealed until retirement. Press "Decrypt my nature": you get the real permission error (`NOT_ENTITLED`). Who sees what, when: [docs/confidentiality.md](docs/confidentiality.md). |
| Fairness | Nature and dice are drawn onchain with encrypted randomness; rival and arena in the previous transaction with public block randomness. At retirement the nature and every setup open; once both creatures of a battle are retired its dice open too (a first game's rivals retire with the player, so all six battles open at once), and your browser recomputes every battle. A creature idle for 7 days can be retired by anyone; pool seeds retire after 4 defences. |
| Functionality | Full career on Sepolia, from egg to retirement; every result written onchain with a KMS proof. A first game's card shows "6/6 verified" right after it ends; one optional transaction publishes the proof, and `/watch` verifies published careers from chain events alone. At least four first games are published and verified 6/6 on this deployment, including the measured runs ([measurements](docs/measurements-sepolia.md)): creatures 19 (Plain at battle 3), 22 and 25 (both evolved Radiant at the end of their lives) and 29 (Scarred at battle 3). Verified contracts: [ImagoGame](https://sepolia.etherscan.io/address/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db) ([Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db)), [CareerLib](https://sepolia.etherscan.io/address/0xC64aE63f51f88c0d5ECD34290259b30e925942f6) ([Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xC64aE63f51f88c0d5ECD34290259b30e925942f6)), [ExitLib](https://sepolia.etherscan.io/address/0x21673Ef90b753a98A1b4c29b8CBd99615318d5d5) ([Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x21673Ef90b753a98A1b4c29b8CBd99615318d5d5)), [BattleLib](https://sepolia.etherscan.io/address/0x6f58B601F97B381003E923f57aF6Ad4e3B3B8899) ([Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x6f58B601F97B381003E923f57aF6Ad4e3B3B8899)). |
| Demo quality | 3-minute video, real person: `<YouTube link>`. |
| Code quality | The contract is tested against a reference simulation of the battle rule (same inputs, same result); permission tests check who-sees-what: [docs/confidentiality.md](docs/confidentiality.md). HCU per transaction is measured in tests. |

**Path:** press "Start your first game" (you play as a guest; or connect a wallet first) → hatch → battle 1 vs a training rival (set and seal) → press "Decrypt my nature" (real permission error) → battle 2 (pick a focus, watch for "Attuned!") → battles 3–5 (read "expected vs. you hit", meet the arenas; the evolution gate opens after 2 wins, or from battle 4) → evolve when you're sure, or let battle 6 carry your guesses → "Finish" and see "6/6 verified" → publish the proof (optional), or open /watch.

**Guest play**, measured on the live site (creatures 164 and 171, two runs in a fresh browser): 0 wallet windows, 9 transactions signed by the browser-held key, first click → first battle result 65–69 s, the "6/6 verified" card after 254–264 s with the battle replays skipped. Gas comes from the `GuestGasV2` contract ([`0x2a63…7b67`](https://sepolia.etherscan.io/address/0x2a638D195635E0de172da59760F924C6A34c7b67)): it tops a guest up to one drip while the guest is low, at most four times per address, under a daily cap, and the amount follows the current base fee.

**Why it can't exist on a transparent chain:** if the nature were public there would be nothing to read and no surprise at evolution; if setups were public every defender would be countered; with a game server, you would have to trust the server. No game server here: the game runs onchain and verification runs in your browser.

---

## How verification works

When a creature retires, the contract makes its nature and every setup it sealed publicly decryptable; when both creatures of a battle are retired, anyone can open that battle's dice with `revealDice` (a first game's rivals retire with the player, so its six battles open in the transaction that ends it). The Card page then reads only chain data (views and events), public-decrypts what was opened, recomputes each battle with the open rules engine in [`packages/rules`](packages/rules) and compares the winner with the result the contract settled under a KMS proof. One optional `publish` transaction writes the opened values onchain, checked against the KMS proof; from then on `/watch` replays and verifies that career from the contract's events alone, with no wallet and no decryption service. Every value's audience and opening moment, with the code and test behind it, is in [docs/confidentiality.md](docs/confidentiality.md).

A first game never waits for a seed: its two training rivals are minted by the contract at hatch, and its four other rivals come from a stock of sealed hunchlings, or, when the stock is empty, are minted by the contract with an encrypted random setup from a public table; all six are reserved for that player and open together with it. Pool seeds keep free play supplied: anyone can create one with `hatchSeed`, and its owner chooses and seals its setup. Seeds are flagged onchain, counted apart, never challenge, earn no score and retire after 4 defences. Seed wallets on this deployment: `0x6E9e36E05Ad61b2BDd3626189e19550757fe03F7`, `0x5B2Be4DE13e08662dc4153F811489772820A8ccd`, `0x078Ff2fDb58fb8F63Dc6d374735Ce71FFc26f561`.

Game contract (Sepolia): [`0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db`](https://sepolia.etherscan.io/address/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db), linked to `CareerLib` [`0xC64aE63f51f88c0d5ECD34290259b30e925942f6`](https://sepolia.etherscan.io/address/0xC64aE63f51f88c0d5ECD34290259b30e925942f6), `ExitLib` [`0x21673Ef90b753a98A1b4c29b8CBd99615318d5d5`](https://sepolia.etherscan.io/address/0x21673Ef90b753a98A1b4c29b8CBd99615318d5d5) and `BattleLib` [`0x6f58B601F97B381003E923f57aF6Ad4e3B3B8899`](https://sepolia.etherscan.io/address/0x6f58B601F97B381003E923f57aF6Ad4e3B3B8899), all verified on [Sourcify](https://sourcify.dev/server/repo-ui/11155111/0xdF034c5B893bc36Ee934648C7A9e4E879edAF7db). Addresses and ABIs: [`deployments/`](deployments).

## Measured costs

Sepolia, 2026-12-09, `@zama-fhe/sdk` 4.0.0-alpha.15, four first games. Full tables and raw data: [docs/measurements-sepolia.md](docs/measurements-sepolia.md) (chain, section "Release candidate on Sepolia") and [docs/measurements.md](docs/measurements.md) (HCU, local).

Timings and whole-game totals are from the release candidate (same code except one settlement fix); the live contract measured the same within a few percent: median click → result 23.6 s, a whole first game 199–226 s and 65.8–74.9 M gas.

| Step | Gas used on Sepolia |
|---|---|
| `hatch` (first game: the creature and its two training rivals) | 3.37 – 3.56 M |
| `battle` 1 vs a training rival | 10.51 – 10.61 M |
| `battle` + settlement of the previous battle | 9.09 – 11.22 M |
| `battle` + evolution + settlement of the previous battle | 10.36 – 12.27 M |
| Final `settle` (retires the creature and its six rivals, opens six battles' dice) | 4.55 – 4.70 M |
| `publish` (optional: the whole first game in one transaction) | 0.64 M |
| Whole first game (hatch, 6 battles, final settle, publish) | 67.6 – 74.0 M gas = 0.000036 – 0.000044 ETH at that day's Sepolia gas price |

The heaviest player transaction used 12.27 M gas (evolution against a contract-minted rival, with the next rival minted and the previous battle settled in the same transaction), below the 16.78 M per-transaction cap. FHE work per battle: 10,031,526 HCU (50.2% of the 20 M per-transaction limit), sequential depth 2,470,792 (49.4% of 5 M); the heaviest battle (against a training rival) 13,347,802 HCU (66.7%).

| Timing, 24 first-game battles | Median, seconds |
|---|---|
| Encrypt the setup (5 values, 1 proof) | 3.97 |
| Battle submit → receipt | 8.65 |
| Receipt → result public-decrypted with proof | 11.65 |
| Receipt → own private view user-decrypted | 11.65 |
| Click → result | 24.34 |
| A complete first game, hatch click → final receipt, publish and verification | 218 – 222 |

The FHE public key and CRS are also served from this site for a fast first encryption; on every load the app checks that their ids match what Zama's relayer currently announces (`/v2/keyurl`) and otherwise downloads them from Zama's own address, and the SDK verifies the bytes against the on-chain KMSGeneration contract before encrypting.

## Repository map

| Path | What it holds |
|---|---|
| [`contracts/`](contracts) | `ImagoGame.sol` (hatch, seeds, matchmaking, battle entry, views) with its linked libraries `CareerLib.sol` (career flow, settlement, evolution, first-game rivals), `ExitLib.sol` (retirement, reveal, publication) and `BattleLib.sol` (the encrypted battle rule and packed layouts); `GameTypes.sol` (shared types and events); `season/SeasonVaultV2.sol` (the ranked season: tickets, pool, ranking check and payouts in a confidential token) with its `Faucet.sol`; `Probe.sol` (round-trip probe used for the first Sepolia measurements). Hardhat tests on the FHEVM mock in `contracts/test/` |
| [`packages/rules/`](packages/rules) | `@imago/rules`: the deterministic rules engine (battle, private-view encoding, expected range, evolution, career, seeds) used by the tests and the browser. `reference/` is the frozen reference simulation of the battle rule, kept byte for byte ([its README](packages/rules/reference/README.md)) |
| [`web/`](web) | The game (Vite + React + TypeScript): Nest, Setup, Arena, Card, Ranked, Watch and How to play; diagnostics at `/dev/diagnostics` |
| [`tools/`](tools) | `tools/e2e/`: Sepolia scripts for deploys, seeds, first games, ranked seasons, verification and measurements. `tools/sim/`: the season economy simulation on the rules engine. `tools/art/`: `prepare-art.mjs` and `prepare-ui.mjs`, which turn the drawings and UI parts into the web-sized images, and `three-frames.mjs`, which builds the image above from screenshots of the running app |
| [`deployments/`](deployments) | Deployed addresses (`sepolia.json`) and ABIs (`abi/`) read by the web app at build time; earlier deployments alongside |
| [`docs/`](docs) | Confidentiality, measurements (chain and local), browser check, art pipeline, deployment |
| [`assets/`](assets) | Prepared drawings: the hunchling, eight evolved forms (embermoth, magmaback, thornspring, fungolem, quartzram, geodillo, riptide, shellwhale), four arenas, the drawn UI parts in `ui/`, `manifest.json` |

## Run locally

Node 24 and pnpm 11.

```sh
cd imago
pnpm install
pnpm test
pnpm --filter @imago/web dev
```

The dev server opens at http://localhost:5173 and plays against the contract named in `deployments/sepolia.json`. On Windows PowerShell with script execution disabled, use `pnpm.cmd` in place of `pnpm`. Contract tests alone: `cd contracts && npx hardhat test`. Deployment: [docs/deploy.md](docs/deploy.md).

Tests today: rules 51, contracts 182, web 381. Contract tests run on the FHEVM mock and cover the battle rule against the reference simulation, the private view against the engine, career rules, the first game and its rivals, matchmaking, settlement and proofs, the ACL stage by stage, full "6/6 verified" careers (also from publication events alone) and HCU per function.

## Art and sound

*Imago* is the biologist's word for a creature's final form.

The drawings and UI parts are AI-assisted originals prepared with `tools/art` (see [docs/art-pipeline.md](docs/art-pipeline.md)). Fonts: Lilita One and Fredoka, under the SIL Open Font License.

Music and jingles are AI-generated originals; sound effects are from Kenney's Interface Sounds, Impact Sounds and RPG Audio packs (CC0). Every sound is named in `assets/audio/sounds.json`, so a file can be swapped without touching code; sound starts after your first click and has its own switch and levels in the header.

## Roadmap

**Coming next:** random live matchmaking opens once there are enough players.
