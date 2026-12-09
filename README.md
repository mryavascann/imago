# Imago · a creature game where your own creature's nature is hidden from you

**Imago: guess your hatchling's hidden nature right and it evolves Radiant; misread its element and it's Scarred. Even you can't see it.**

<!-- TODO(screens): restore once docs/three-frames.png is built from real screenshots
![Three frames. 1: a colourless hatchling labelled "Element: encrypted · Trait: encrypted · Even its owner can't see them". 2: a battle showing "Attuned!", "expected 9–12 · you hit 13–14 · Very effective!" and two guess cards. 3: two stamps, "Guessed right → Radiant" and "Misread element → Scarred".](docs/three-frames.png)
-->

You hatch a hunchling. Its element (Fire, Grass, Earth, Water) and trait (Power, Armor, Speed, Vitality) are drawn onchain and encrypted with Zama FHEVM: the contract computes every battle on them without decrypting. No single party can decrypt them, no address (the owner's included) is ever granted them, and the contract has no admin or upgrade keys. You battle other players' registered creatures, whose setups stay sealed. Before each battle you set 16 points and pick a focus: if the focus matches your creature's hidden trait, it gets stronger, and now and then your screen says "Attuned!". You see the battle's hits only as 2-point ranges next to what you'd expect, and you read your nature from those signs. Evolve when you're sure: both right → Radiant (stronger for the rest of its career, and the earlier, the more the card is worth), element right → Plain, element wrong → Scarred. *Imago* is the biologist's word for a creature's final form.

No reveal button, no paid sequencing, no stat growth: even the owner can't see it; you learn it only by fighting, and evolution tests your guess.

**Try it:** <live address> · Sepolia wallet (tested: MetaMask) · needs about <amount> Sepolia ETH, faucet: https://cloud.google.com/application/web3/faucet/ethereum/sepolia · hatch an egg, then sign one gasless permission so your browser can decrypt only your own battle signs. A battle takes a median of 24 s from click to result (measured on Sepolia, 2026-12-09).

Your first game teaches you one rule per battle and always reaches evolution. <!-- TODO(M2): confirm when shipped -->

**No wallet?** Watch a fully verified career and an evolution: <live address>/watch <!-- TODO(M2): confirm when shipped -->

| Criterion | Where to see it |
|---|---|
| Gameplay and UX | Your first game teaches one rule per battle and always reaches evolution. <!-- TODO(M2): confirm when shipped --> Rival and arena are shown before you set 16 points and a focus; watch the fight, look for "Attuned!" and read "expected vs. you hit", evolve when you're sure. Rivals are matched by evolution stage. |
| Confidentiality design | Three layers. The nature is encrypted from everyone, owner included, and every battle is computed on it without opening it, until evolution; whether your focus matches it is checked under encryption. In every battle both sides' setup and focus are sealed, before and after evolution: your last sealed setup defends while you are away. The same battle gives each side a different, coarse private view. Evolution is the designed reveal of the hidden nature; the setup layer stays sealed until retirement. Press "Decrypt my nature": you get the real permission error (`NOT_ENTITLED`). Who sees what, when: [docs/confidentiality.md](docs/confidentiality.md). |
| Fairness | Nature and dice are drawn onchain with encrypted randomness; rival and arena in the previous transaction with public block randomness. At retirement the nature and every setup open; once both creatures of a battle are retired its dice open too, and your browser recomputes every battle. A creature idle for 7 days can be retired by anyone; seed creatures retire after 4 defences. |
| Functionality | Full career on Sepolia, from egg to retirement; every result written onchain with a KMS proof. Three careers recomputed "6/6 verified" from chain data ([measurements](docs/measurements-sepolia.md)). Verified contracts: <links>. |
| Demo quality | 3-minute video, real person: <YouTube link>. |
| Code quality | The contract is tested against a reference simulation of the battle rule (same inputs, same result); permission tests check who-sees-what: [docs/confidentiality.md](docs/confidentiality.md). HCU per transaction is measured in tests. |

**Coming next:** random live matchmaking opens once there are enough players; a weekly ranked lane.

**Path:** connect → hatch → battle 1 (set and seal) → press "Decrypt my nature" (real permission error) → battles 2–3 (pick a focus, watch for "Attuned!", read your hits, meet the arenas) → evolve in battle 4 → retire and see "6/6 verified", or open /watch. <!-- TODO(M2): confirm when shipped -->

**Why it can't exist on a transparent chain:** if the nature were public there would be nothing to read and no surprise at evolution; if setups were public every defender would be countered; with a game server, you would have to trust the server. No game server here: the game runs onchain and verification runs in your browser.

License: [BSD-3-Clause-Clear](LICENSE).

This project is not audited, endorsed or operated by Zama. Use at your own risk.

---

## How verification works

When a creature retires, the contract makes its nature and every setup it sealed publicly decryptable; when both creatures of a battle are retired, anyone can open that battle's dice with `revealDice`. The Card page then reads only chain data (views and events), public-decrypts what was opened, recomputes each battle with the open rules engine in [`packages/rules`](packages/rules) and compares the winner with the result the contract settled under a KMS proof. Every value's audience and opening moment, with the code and test behind it, is in [docs/confidentiality.md](docs/confidentiality.md).

Seed creatures keep the pool full: anyone can create one with `hatchSeed`, and its owner chooses and seals its setup. Seeds are flagged onchain, counted apart, never challenge, earn no score and retire after 4 defences. Seed wallets: <seed wallets>.

Game contract (Sepolia): <game contract address>.

## Measured costs

Sepolia, 2026-12-09, `@zama-fhe/sdk` 4.0.0-alpha.15. Full tables and raw data: [docs/measurements-sepolia.md](docs/measurements-sepolia.md) (chain) and [docs/measurements.md](docs/measurements.md) (HCU, local).

| Step | Gas used on Sepolia |
|---|---|
| `hatch` | 3.01 M |
| `battle` (first battle of a creature) | 15.77 – 16.64 M |
| `battle` + settlement of the previous battle | 15.00 – 15.94 M |
| `battle` + evolution + settlement of the previous battle | 16.77 – 17.67 M |
| `settle` of the 6th battle (retires the creature) | 4.23 – 4.36 M |
| `revealDice` | 1.40 M |
| Whole career (hatch, 6 battles, final settle) | 100.5 M gas = 0.0000097 ETH at that day's Sepolia gas price |

FHE work per battle: 8,520,694 HCU (42.6% of the 20 M per-transaction limit), sequential depth 2,310,860 (46.2% of 5 M); an evolution adds 110,198 HCU.

| Timing, median of 21 battles | Seconds |
|---|---|
| Encrypt the setup (5 values, 1 proof) | 4.23 |
| Battle submit → receipt | 8.67 |
| Receipt → winner public-decrypted with proof | 9.67 |
| Receipt → own private view user-decrypted | 10.45 |
| Click → result | 24.21 |

## Repository map

| Path | What it holds |
|---|---|
| [`contracts/`](contracts) | `ImagoGame.sol` (hatch, seeds, matchmaking, battle, settlement, evolution, retirement and reveal), `BattleLib.sol` (the encrypted battle rule, a linked library), `Probe.sol` (round-trip probe used for the first Sepolia measurements); Hardhat tests on the FHEVM mock in `contracts/test/` |
| [`packages/rules/`](packages/rules) | `@imago/rules`: the deterministic rules engine (battle, private-view encoding, expected range, evolution, career, seeds) used by the tests and the browser. `reference/` is the frozen reference simulation of the battle rule, kept byte for byte ([its README](packages/rules/reference/README.md)) |
| [`web/`](web) | The game (Vite + React + TypeScript): Nest, Setup, Arena, Card and verification; diagnostics at `/dev/diagnostics` |
| [`tools/`](tools) | `tools/e2e/`: Sepolia scripts for deploys, seeds, full careers, verification and measurements. `tools/art/`: `prepare-art.mjs`, which turns the drawings into the web-sized images |
| [`deployments/`](deployments) | Deployed addresses (`sepolia.json`) and ABIs read by the web app |
| [`docs/`](docs) | Confidentiality, measurements, browser check, art pipeline |
| [`assets/`](assets) | Prepared drawings: the hunchling, eight evolved forms (embermoth, magmaback, thornspring, fungolem, quartzram, geodillo, riptide, shellwhale), four arenas, `manifest.json` |

## Run locally

Node 22+ and pnpm 11.

```sh
cd imago
pnpm install
pnpm test
pnpm --filter @imago/web dev
```

The dev server opens at http://localhost:5173 and plays against the contract named in `deployments/sepolia.json`. On Windows PowerShell with script execution disabled, use `pnpm.cmd` in place of `pnpm`.

Tests today: rules 36, contracts 114, web 49. Contract tests run on the FHEVM mock and cover the battle rule against the reference simulation, the private view against the engine, career rules, matchmaking, settlement and proofs, the ACL stage by stage, a full "6/6 verified" career and HCU per function.

## Art

The drawings are AI-assisted originals prepared by `tools/art` (see [docs/art-pipeline.md](docs/art-pipeline.md)).
