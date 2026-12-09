# Who can see what, and when

This document describes the code as deployed: [`ImagoGame.sol`](../contracts/contracts/ImagoGame.sol) and the linked library [`BattleLib.sol`](../contracts/contracts/BattleLib.sol). Every row names the function that sets the access and the test that checks it. The main test is [`Game.acl.ts`](../contracts/test/Game.acl.ts), which reads the ACL contract for each handle at four stages (after a battle, after evolution, after the challenger retires, after both sides retire) and confirms the key rows with real user and public decryption.

## Three layers

1. **The nature.** Element and trait (affinity) are drawn encrypted at hatch. Nobody, the owner included, is granted them, and every battle is computed on them without opening them, until evolution. Evolution is the designed reveal of the hidden nature: it makes the element public, and the trait too when the guess was Radiant. Retirement opens the trait in every case.
2. **The setups.** In every battle both sides' setup (Power, Armor, Speed, Vitality) and focus are sealed, before and after evolution. A creature defends with its last sealed setup while its owner is away. The setup layer stays sealed until retirement.
3. **The private views.** The same battle gives each side a different view: both owners read the coarse shared view (2-point hit ranges and the battle flags), and each owner alone reads its own HP bars and its own "Attuned!" sign; the challenger's owner alone reads the element effectiveness of its hits.

## Audiences and phases

- **Owner**: the owner of the creature the value belongs to (for a battle value: the side it describes).
- **Rival's owner**: the owner of the other creature in that battle.
- **Everyone**: public decryption through the relayer, by anyone, no wallet needed.
- The contract itself keeps access (`FHE.allowThis`) to every handle it stores; it needs it to compute, and to make values public later.

Cell values: **nobody**, **O** (owner), **R** (rival's owner), **O + R**, **everyone**. "Plain value" means the contract stores or emits it unencrypted.

Phases are those of the creature the value belongs to: before its evolution, after its evolution, after it retires, after both creatures of the battle retire (and `revealDice` was called for that battle).

### The creature

| Value | Before evolution | After evolution | After retirement | After both retire | Set in | Checked in |
|---|---|---|---|---|---|---|
| Element | nobody | everyone (opened in the evolution battle, stored as a plain value at its settlement) | everyone | everyone | `_newCreature` (`allowThis` only), `_evolve`, `_settleEvolution`, `_retire` | `Game.acl.ts` stage 1, stage 2, stage 3 |
| Affinity (trait) | nobody | nobody; on Radiant the public Radiant bit equals "affinity = the public guess" | everyone | everyone | `_newCreature`, `_retire` | stage 1, stage 2 ("affinity after Plain"), stage 3 |
| Derived nature bits (`beats`, element and affinity one-hots) | nobody | nobody (the one-hot of the guessed element is the public element-right bit) | nobody (derivable from the opened nature) | nobody (derivable) | `_newCreature` | stage 1, stage 2 |
| Evolution guesses (element, affinity) | — | plain value (calldata and the `Evolved` event) | plain value | plain value | `battle` → `_evolve` | `Game.career.ts` |
| Radiant bit, element-right bit | — | everyone (from the evolution battle) | everyone | everyone | `_evolve` | stage 2 |
| Plain bit | — | nobody (derivable from the two public bits) | nobody (derivable) | nobody (derivable) | `_evolve` | stage 2 |
| Evolution class, form, card value | — | plain value at the settlement of the evolution battle | plain value | plain value | `_settleEvolution` (`EvolutionSettled`) | `Game.career.ts`, `Game.acl.ts` stage 2 |
| Career score | plain value (wins and card) | plain value | plain value (`Retired` event) | plain value | `_scoreX2`, `_retire` | `Game.career.ts` |

### The setups and the sealed record

| Value | Before evolution | After evolution | After retirement | After both retire | Set in | Checked in |
|---|---|---|---|---|---|---|
| Setup and focus of each battle the creature started | nobody | nobody | everyone | everyone | `_rawSetup` (`allowThis` only), `_retire` | stage 1, stage 2 ("setup before retirement"), stage 3 ("own setup after retirement") |
| Seed setup and focus | nobody | (seeds do not evolve) | everyone | everyone | `hatchSeed`, `_retire` | stage 1, stage 3 ("active defender's setup"), stage 4 |
| Sealed record (effective stats, armor multiplier, HP, bar thresholds, Radiant hit bonus) | nobody | nobody | nobody (derivable from nature + setup) | nobody (derivable) | `_storeRecord` | stage 1 |
| Validity bit of a sealed record | everyone, from the moment it is sealed | everyone | everyone | everyone | `_storeRecord` | stage 1, `Game.settle.ts` |
| Attunement bit (focus = affinity) | nobody | nobody | nobody (derivable) | nobody (derivable) | `_storeRecord` | stage 1, stage 3 |

The owner knows its setup because it entered it; the contract grants no address, the owner's included, a decrypt right to it. In a battle the defender fights with the record of its last sealed setup; `Battle.defenderSetup` names the battle whose setup that was (0 = the seed setup), so the defender's setup opens when the defender retires.

### One battle

| Value | Before evolution | After evolution | After retirement | After both retire | Set in | Checked in |
|---|---|---|---|---|---|---|
| Winner | everyone, right after the battle transaction | everyone | everyone | everyone | `_publish` | stage 1 |
| Dice (6 hit dice, 3 crit dice, 2 "Attuned!" coins) | nobody | nobody | nobody | everyone, once anyone calls `revealDice` | `_storeDice`, `revealDice` | stage 1, stage 2, stage 3, stage 4 |
| Exact hits and damage totals | nobody (never stored or granted) | nobody | nobody | nobody (recomputable from the opened inputs) | `BattleLib.fight` | `Battle.view.ts`, `Game.verify.ts` |
| Hit ranges (6 × hit >> 1, in strike order) | O + R | O + R | O + R | O + R | `_publish` → `_shared` | stage 1, stage 3 ("shared view stays with the owners") |
| Flags (first striker, surge, crits, number of strikes) | O + R | O + R | O + R | O + R | `_publish` → `_shared` | stage 1, stage 3 |
| HP bar states (per round: above half, half to quarter, quarter or less, fainted) | O (own side only) | O | O | O | `_publish` → `_own` | stage 1 |
| Element effectiveness of the challenger's hits | O (challenger's owner only) | O | O | O | `_publish` → `_own` (`extraA`) | stage 1 |
| "Attuned!" sign | O (each side's owner, own side only) | O | O | O | `_publish` → `_own` (`extraA`, `attunedShownB`) | stage 1 |

Plain values by design: owner, mode, seed flag, battles played, wins, hearts, defences, the pre-selected opponent and arena, pool membership, whether a creature evolved and at which battle, status and end reason (`getCreature`, events).

On Sepolia the same rows were checked against the live contract: the owner's user decryption of its own nature was refused with `NotEntitledError [NOT_ENTITLED]`, public decryption of that nature was refused, and a stranger's user decryption of a private view was refused ([measurements-sepolia.md, "Negative checks"](measurements-sepolia.md)).

## How results are settled

- The battle transaction computes the winner and makes it publicly decryptable. Anyone can then fetch its public decryption from the relayer, with a KMS proof.
- `settle(battleId, cleartexts, proof)` checks that proof with `FHE.checkSignatures` against the battle's own handles, in order: `[winner, challenger validity]`, or for the battle that carried an evolution `[winner, validity, radiant, elementRight, element]` (`settlementHandles`). Only then does it write wins, hearts and, for an evolution, class, element, form and card value.
- A battle settles once (`AlreadySettled`). Anyone may call `settle`; a creature's next `battle` carries the previous battle's proof and settles it first; without a valid proof for an unsettled previous battle, the next battle reverts. The `settle` of the 6th battle (or of a battle that ends the career) also retires the creature.
- Checked in [`Game.settle.ts`](../contracts/test/Game.settle.ts) (empty, forged and foreign proofs fail) and on Sepolia: a flipped winner bit and a tampered settlement revert with `KMSInvalidSigner`, an empty one with `EmptyDecryptionProof`, a second settlement with `AlreadySettled`.

## What "verified" means

A battle is verified when the browser, using only chain data and public decryption, recomputes it and gets the result the contract settled:

1. Read the creature, its battles and events (`getCreature`, `getBattle`, `BattleFought`, `BattleHandles`, `Evolved`).
2. Public-decrypt what retirement and `revealDice` opened: both natures, the challenger's setup, the defender's setup (from its seed setup or from the battle named in `defenderSetup`), the 11 dice and the winner bit.
3. Recompute the battle with `battle()` from the open rules engine [`packages/rules/src/battle.js`](../packages/rules/src/battle.js), and the evolution class with `evolve()` from the opened nature and the public guesses.
4. Compare: engine winner = settled `challengerWins` = decrypted winner bit, and the career fields (wins, hearts, class, form, card, score) equal the engine's career rules.

Code: [`web/src/game/verifyFlow.ts`](../web/src/game/verifyFlow.ts) and [`web/src/game/model/verify.ts`](../web/src/game/model/verify.ts). The same check runs against the contract in [`Game.verify.ts`](../contracts/test/Game.verify.ts) and ran on Sepolia (`tools/e2e/verify-career.mjs`): three careers "6/6 verified". A battle whose two creatures are not both retired, or whose dice are not opened yet, shows as pending; the Card page offers the call that moves it forward (`revealDice`, or `retire` for a creature idle for 7 days).

The engine itself is tested against the frozen reference simulation ([`packages/rules/reference`](../packages/rules/reference)), and the contract against the same reference: [`Battle.equality.ts`](../contracts/test/Battle.equality.ts) (randomized), [`Battle.examples.ts`](../contracts/test/Battle.examples.ts) (worked examples), [`Battle.view.ts`](../contracts/test/Battle.view.ts) (private view = engine).

## What the contract cannot do

- There is no owner, no admin role, no pause and no upgrade path: `ImagoGame` has no privileged function and is not a proxy. A fix ships as a new contract at a new address.
- No function grants a nature to any address. The nature becomes publicly decryptable only in two places: `_evolve` (the element, plus the Radiant and element-right bits), which runs only in the owner's own `battle`, and `_retire` (element and affinity).
- `_retire` runs when the career ends (6th battle settled, out of hearts before evolving, or popped), for a seed after 4 defences, or through `retire` by anyone once the owner has been inactive for 7 days (`INACTIVITY_TIMEOUT`; seeds are excluded and retire by defences).
- Only the owner can battle with or evolve a creature (`_owned`); seeds never challenge.

## Invalid encrypted input

A setup is valid when the four stats sum to 16, each stat is at most 8 and the focus is at most 3 (`BattleLib._validity`). The contract cannot see the setup, so it never rejects one:

- The battle is computed in full in any case. The winner is `validA AND (challenger wins OR NOT validB)`: an invalid challenger loses, an invalid defender loses.
- Every sealed record's validity bit is made public at sealing (`_storeRecord`). For honest play it is always true, so it tells nothing.
- At settlement the validity bit is part of the proof. An invalid challenger is popped (`_pop`): card and score 0, career over, retired with its nature and setups opened.
- A seed with an invalid setup is beaten in every battle and can be popped by anyone with the KMS proof of its validity bit (`popSeed`); a valid seed cannot be popped (`SetupValid`).
- Checked in [`Game.settle.ts`](../contracts/test/Game.settle.ts).

## Randomness

| Source | Visibility | Used for | Code |
|---|---|---|---|
| `FHE.randEuint8(4)` × 2 | encrypted; drawn inside the hatch transaction | element and affinity | `_drawNature` |
| `FHE.randEuint8(4)` × 6, `FHE.randEuint8(16)` × 3, `FHE.randEuint8(2)` × 2 | encrypted; drawn inside each battle transaction; public only after both creatures retire and `revealDice` | hit dice (0–3 on each strike), crit dice (crit when the die is below the speed difference), the coin that shows "Attuned!" on half of the attuned battles | `_drawDice` |
| `block.prevrandao` | public | the next opponent (index into the pool, then forward to the first creature owned by someone else) and the next arena, as `keccak256(prevrandao, creature id, battles played)`; nothing else | `_pick`, `_selectOpponent` |

Opponent and arena are chosen in the transaction before the battle (`hatch`, the previous `battle`, or `rematch`), stored and emitted in `OpponentSelected`, so the player sees both before sealing a setup. Matchmaking takes a rival in the same evolution state when at least 5 eligible creatures are in that state, otherwise from the other state. `ImagoGame` draws its randomness onchain; the test subclass in `contracts/contracts/test/` overrides `_drawNature` and `_drawDice` for scripted tests only.
