# Who can see what, and when

This document describes the code as deployed: [`ImagoGame.sol`](../contracts/contracts/ImagoGame.sol) and its linked libraries [`CareerLib.sol`](../contracts/contracts/CareerLib.sol) (career flow), [`ExitLib.sol`](../contracts/contracts/ExitLib.sol) (retirement, reveal, publication) and [`BattleLib.sol`](../contracts/contracts/BattleLib.sol) (battle math, packed layouts); shared structs and events are in [`GameTypes.sol`](../contracts/contracts/GameTypes.sol). Every row names the function that sets the access and the test that checks it. The main test is [`Game.acl.ts`](../contracts/test/Game.acl.ts), which reads the ACL contract for each handle at four stages (after a battle, after evolution, after the challenger retires, after both sides retire) and confirms the key rows with real user and public decryption. The first game's rivals are checked in [`Game.reserved.ts`](../contracts/test/Game.reserved.ts), [`Game.minted.ts`](../contracts/test/Game.minted.ts) and [`Game.rivalview.ts`](../contracts/test/Game.rivalview.ts).

## Three layers

1. **The nature.** Element and trait (affinity) are drawn encrypted at hatch and stored as two handles. Nobody, the owner included, is granted them; every battle is computed on them without opening them. Evolution is the designed reveal of the hidden nature: it makes the evolution code public (the true element and the class; a Radiant class also means "affinity = the public guess"). Retirement opens element and affinity in every case.
2. **The setups.** In every battle both sides' setup (Power, Armor, Speed, Vitality) and focus are sealed, before and after evolution, as one packed handle. A creature defends with its last sealed setup while its owner is away. The setup layer stays sealed until retirement.
3. **The private views.** The same battle gives each side a different view: both owners read the coarse shared view (2-point hit ranges and the battle flags, one handle), and each owner alone reads its own view (one handle: its own HP bars and its own "Attuned!" sign; the challenger's also carries the element effectiveness of its hits).

## Audiences and phases

- **Owner**: the owner of the creature the value belongs to (for a battle value: the side it describes).
- **Rival's owner**: the owner of the other creature in that battle.
- **Everyone**: public decryption through the relayer, by anyone, no wallet needed.
- The contract itself keeps access (`FHE.allowThis`) to every handle it stores, and to the view handles it emits (user decryption needs it); it needs it to compute, and to make values public later. A contract-owned rival's own view is the exception: nobody holds it, the contract included.

Cell values: **nobody**, **O** (owner), **R** (rival's owner), **O + R**, **everyone**. "Plain value" means the contract stores or emits it unencrypted.

Phases are those of the creature the value belongs to: before its evolution, after its evolution, after it retires, after both creatures of the battle retire (and the dice were opened: `revealDice`, or automatically at the end of a first game for its battles against its reserved rivals).

## Handles

The nature is two handles; everything that leaves a battle is packed into one wide handle each (layouts in the `BattleLib` header, decoders in [`packages/rules/src/view.js`](../packages/rules/src/view.js); round trip checked in [`Battle.packing.ts`](../contracts/test/Battle.packing.ts)).

| Handle | Type | Content | Stored in |
|---|---|---|---|
| `nature.element`, `nature.affinity` | `euint8` × 2 | element 0..3, affinity 0..3 | `Creature.nature` |
| `evo.code` | `euint8` | element + 4·[element right] + 8·[Radiant] | `Creature.evo` |
| setup | `euint64` | byte k = Power, Armor, Speed, Vitality, focus | `Battle.setup`; seeds: `Creature.seedSetup` |
| dice | `euint32` | 6 hit dice (2 bits), 3 crit dice (4 bits), 2 "Attuned!" coins | `Battle.dice` |
| winner | `ebool` | challenger wins (validity folded in) | `Battle.winner` |
| shared view | `euint64` | byte k = hit >> 1 of strike k (k = 0..5), byte 6 = flags | emitted only (`BattleHandles.shared`) |
| challenger's own view | `euint16` | bits 0–5 bars, 6–7 effectiveness, 8 "Attuned!" | emitted only (`BattleHandles.ownChallenger`) |
| defender's own view | `euint8` | bits 0–5 bars, 6 "Attuned!" | emitted only (`BattleHandles.ownDefender`) |

A battle stores only the winner, the challenger's packed setup and the packed dice (`_storeSetupAndDice`); the view handles are emitted in the `BattleHandles` event (`_emitHandles`) and not stored.

### The creature

| Value | Before evolution | After evolution | After retirement | After both retire | Set in | Checked in |
|---|---|---|---|---|---|---|
| Element (`nature.element` handle) | nobody | nobody (its value is public through the evolution code; stored as a plain value at settlement) | everyone | everyone | `_setNature` (`allowThis` only), `ExitLib._retire` | `Game.acl.ts` stage 1, stage 2 ("element handle (its value is public through the code)"), stage 3 |
| Affinity (trait) | nobody | nobody; on Radiant the public code says "affinity = the public guess" | everyone | everyone | `_setNature`, `ExitLib._retire` | stage 1, stage 2 ("affinity after Plain"), stage 3 |
| Derived nature bits (element relation, arena bonus, attunement, evolution bits) | nobody (never stored: computed inside the transaction where used) | nobody (never stored) | nobody (derivable from the opened nature) | nobody (derivable) | `BattleLib.fight`, `BattleLib.prepare`, `BattleLib.evolve` | stage 1 (the nature is two handles) |
| Evolution guesses (element, affinity) | — | plain value (calldata and the `Evolved` event; first game's end-of-life guesses: `EndOfLifeGuesses`) | plain value | plain value | `battle` → `_evolve` | `Game.career.ts`, `Game.first.ts` |
| Evolution code (true element + class bits, one handle) | — | everyone, from the evolution battle (first game unevolved: from battle 6) | everyone | everyone | `_evolve` (`makePubliclyDecryptable`) | stage 2 ("evolution code after evolution"), `Game.first.ts` |
| Evolution class, element, form, card value | — | plain value at the settlement of the evolution battle | plain value | plain value | `_settleEvolution` (`EvolutionSettled`) | `Game.career.ts`, `Game.first.ts`, `Game.acl.ts` stage 2 |
| Career score | plain value (wins and card) | plain value | plain value (`Retired` event) | plain value | `GameBase.scoreX2`, `ExitLib._retire` | `Game.career.ts` |

### The setups and the sealed record

| Value | Before evolution | After evolution | After retirement | After both retire | Set in | Checked in |
|---|---|---|---|---|---|---|
| Packed setup and focus of each battle the creature started | nobody | nobody | everyone | everyone | `_storeSetupAndDice` (`allowThis` only), `ExitLib._retire` | stage 1 ("challenger setup (packed)"), stage 2 ("setup before retirement"), stage 3 ("own setup after retirement") |
| Seed setup and focus (packed `seedSetup`) | nobody | (seeds do not evolve) | everyone | everyone | `hatchSeed` → `_setSeedSetup`, `ExitLib._retire` | stage 1 ("seed setup (packed)"), stage 3 ("active defender's setup"), stage 4 ("seed setup") |
| Sealed record (effective stats, armor multiplier, HP, bar thresholds, Radiant hit bonus) | nobody | nobody | nobody (derivable from nature + setup) | nobody (derivable) | `_storeRecord` | stage 1 |
| Validity bit of a sealed record | everyone, from the moment it is sealed | everyone | everyone | everyone | `_storeRecord`; per battle in `BattleHandles.defenderValid` | stage 1, `Game.settle.ts`, `Game.api.ts` |
| Attunement bit (focus = affinity) | nobody | nobody | nobody (derivable) | nobody (derivable) | `_storeRecord` | stage 1, stage 3 |

The owner knows its setup because it entered it; the contract grants no address, the owner's included, a decrypt right to it. In a battle the defender fights with the record of its last sealed setup; `Battle.defenderSetup` names the battle whose setup that was (0 = the seed setup), so the defender's setup opens when the defender retires.

### One battle

| Value | Before evolution | After evolution | After retirement | After both retire | Set in | Checked in |
|---|---|---|---|---|---|---|
| Winner | everyone, right after the battle transaction | everyone | everyone | everyone | `_publish` | stage 1 |
| Packed dice (6 hit dice, 3 crit dice, 2 "Attuned!" coins) | nobody | nobody | nobody | everyone, once anyone calls `revealDice` (first-game rival battles: automatically) | `_storeSetupAndDice`, `ExitLib.revealDice`, `ExitLib._releaseRivals` | stage 1, stage 2, stage 3, stage 4 |
| Exact hits and damage totals | nobody (never stored or granted) | nobody | nobody | nobody (recomputable from the opened inputs) | `BattleLib.fight` | `Battle.view.ts`, `Game.verify.ts` |
| Shared view (hit ranges hit >> 1 in strike order; flags: first striker, surge, crits, number of strikes) | O + R | O + R | O + R | O + R | `BattleLib._view` → `_sharedView`; granted in `_publish` | stage 1, stage 3 ("shared view stays with the owners") |
| Challenger's own view (HP bar states per round, element effectiveness of its hits, "Attuned!") | O (challenger's owner only) | O | O | O | `BattleLib._view` → `_barsView`; granted in `_publish` | stage 1, `Battle.view.ts` |
| Defender's own view (HP bar states per round, "Attuned!") | O (defender's owner only; contract-owned rival: nobody) | O | O | O | `BattleLib._view` → `_barsView`; granted in `_publish` (a contract-owned rival's: never granted, not even kept) | stage 1, `Battle.view.ts`; contract-owned rivals (training and minted): [`Game.rivalview.ts`](../contracts/test/Game.rivalview.ts) (player, stranger and public refused, during and after the career) |

Plain values by design: owner, mode, seed flag, seed kind and `reservedFor`, battles played, wins, hearts, defences, the pre-selected opponent, its two backups and the arena, pool and stock membership, a tutorial rival's weakening (`Battle.weakHit`), whether a creature evolved and at which battle, status and end reason (`getCreature`, `getBattle`, events).

### The first game's rivals

`hatch(0)` mints two tutorial rivals (kinds 2 and 3, ids id+1 and id+2) with the creature: random nature, setup 4-4-4-4 (public constants), random focus, a public weakening (battle 1: every hit −7, HP −26; battle 2: −5 / −18). Battles 3–6 fight a seed reserved from the first-game stock (kind 1: a sealed player setup, taken out of the stock at selection and never offered to anyone else, `_reserveStock`), or, when the stock is empty, a rival minted by the contract (kind 4, `_newRival`). All of them are reserved for that one player and retire with it (`EndReason.WithPlayer`). They never evolve: the "before / after evolution" columns below are the player's career while it is active.

| Value | Before evolution | After evolution | After retirement | After both retire | Set in | Checked in |
|---|---|---|---|---|---|---|
| Tutorial rival's nature and packed focus | nobody | nobody | everyone (with the player) | everyone | `hatchFirst` → `_mintTutorial`, `ExitLib._releaseRivals` | `Game.reserved.ts` ("ACL mid-career") |
| Reserved stock seed's nature and packed setup | nobody | nobody | everyone (with the player) | everyone | `hatchSeedKind`, `_reserveStock`, `ExitLib._releaseRivals` | `Game.reserved.ts` ("ACL mid-career") |
| Minted rival's nature (two encrypted draws), focus (one) and setup (an encrypted choice from the public table `MINTED_RIVAL_SETUPS`) | not drawn until the start of the battle that fights it; then nobody | nobody | everyone (with the player) | everyone | `_drawMinted` → `_defenderRecord` → `BattleLib.mintedSetup`, `ExitLib._releaseRivals` | `Game.minted.ts` ("never revealed mid-career"), `Game.reserved.ts` ("stock runs out") |
| Sealed record and validity bit of a tutorial or minted rival | none stored: prepared inside the battle, valid by construction (`BattleHandles.defenderValid` = 0) | none | none | none | `_defenderRecord` | `Game.tutorial.ts`, `Game.minted.ts` |
| Dice of a battle against a reserved rival | nobody | nobody | everyone, opened in the transaction that retires the player | everyone | `ExitLib._releaseRivals` → `_revealDice` | `Game.reserved.ts`, `Game.minted.ts` |

Every rival opens together with the player: in the `settle` that ends the career, or in `retire` / a pop if the career ends that way. `popSeed` reverts with `SeedReserved` while a rival is reserved and active; afterwards a tutorial or minted rival reverts with `SetupValid` without a proof (valid by construction). A minted rival that was reserved but never fought has no encrypted state (`publish` reverts with `NothingToPublish`).

On Sepolia the same rows were checked against the live contract: the owner's user decryption of its own nature was refused with `NotEntitledError [NOT_ENTITLED]`, public decryption of that nature was refused, a stranger's user decryption of a private view was refused, and mid-career a reserved rival's nature and focus and the dice of a first-game battle could not be publicly decrypted ([measurements-sepolia.md, "Negative checks"](measurements-sepolia.md)).

## How results are settled

- The battle transaction computes the winner and makes it publicly decryptable. Anyone can then fetch its public decryption from the relayer, with a KMS proof.
- `settle(battleId, cleartexts, proof)` checks that proof with `FHE.checkSignatures` against the battle's own handles, in order: `[winner, challenger validity]`, or for the battle that carried an evolution (in life, or the first game's end-of-life guesses) `[winner, validity, evolution code]` (`settlementHandles`). Only then does it write wins, hearts and, for an evolution, class, element (`code & 3`), form and card value (`_settleEvolution`).
- A battle settles once (`AlreadySettled`). Anyone may call `settle`; a creature's next `battle` carries the previous battle's proof and settles it first; without a valid proof for an unsettled previous battle, the next battle reverts. The `settle` of the 6th battle (or of a battle that ends the career) also retires the creature; for a first game it also retires its reserved rivals and opens the dice of those battles.
- Checked in [`Game.settle.ts`](../contracts/test/Game.settle.ts) (empty, forged and foreign proofs fail) and on Sepolia: a flipped winner bit and a tampered settlement revert with `KMSInvalidSigner`, an empty one with `EmptyDecryptionProof`, a second settlement with `AlreadySettled`.

## What "verified" means

A battle is verified when the browser, using only chain data and public decryption, recomputes it and gets the result the contract settled:

1. Read the creature, its battles and events (`getCreature`, `getBattle`, `BattleFought`, `BattleHandles`, `Evolved`, `EndOfLifeGuesses`, `SeedKind`).
2. Public-decrypt the packed handles that retirement and the dice reveal opened: both natures, the challenger's packed setup, the defender's packed setup (its `seedSetup`, or the setup of the battle named in `defenderSetup`), the packed dice and the winner bit.
3. Recompute the battle with `battle()` from the open rules engine [`packages/rules/src/battle.js`](../packages/rules/src/battle.js) (a tutorial rival with its public weakening; a minted rival's setup is a `MINTED_RIVAL_SETUPS` entry), and the evolution class with `evolve()` from the opened nature and the public guesses.
4. Compare: engine winner = settled `challengerWins` = decrypted winner bit, and the career fields (wins, hearts, class, form, card, score) equal the engine's career rules.

Chain-only verification: once values are open, anyone can call `publish(creatureIds, battleIds, cleartexts, proof)`. It checks the KMS proof of `publishHandles` (per retired creature: element, affinity and, for a seed, its packed setup; per battle whose challenger retired: the packed setup and, once revealed, the packed dice) and emits the unpacked cleartexts as `CreaturePublished` / `BattlePublished`. Re-publishing re-emits the same events; a never-fought minted rival reverts with `NothingToPublish`. After that, the battles verify from events alone, with no relayer.

Code: the web app verifies from the packed handles in [`web/src/game/verifyFlow.ts`](../web/src/game/verifyFlow.ts) and [`web/src/game/model/verify.ts`](../web/src/game/model/verify.ts); the Watch page [`web/src/pages/Watch.tsx`](../web/src/pages/Watch.tsx) verifies from `CreaturePublished` / `BattlePublished` events alone, with no relayer. The same checks run against the contract in [`Game.verify.ts`](../contracts/test/Game.verify.ts) (full reveal; and a first game "6/6 verified" from publish events only), [`Game.reserved.ts`](../contracts/test/Game.reserved.ts) ("publish") and [`Game.minted.ts`](../contracts/test/Game.minted.ts) (stock-empty first game, 6/6 from publish events), and ran on Sepolia (`tools/e2e/verify-career.mjs`, `tools/e2e/verify-first-game.mjs`). A battle whose two creatures are not both retired, or whose dice are not opened yet, shows as pending; the Card page offers the call that moves it forward (`revealDice`, or `retire` for a creature idle for 7 days).

The engine itself is tested against the frozen reference simulation ([`packages/rules/reference`](../packages/rules/reference)), and the contract against the same reference: [`Battle.equality.ts`](../contracts/test/Battle.equality.ts) (randomized), [`Battle.examples.ts`](../contracts/test/Battle.examples.ts) (worked examples), [`Battle.view.ts`](../contracts/test/Battle.view.ts) (private view = engine), [`Game.tutorial.ts`](../contracts/test/Game.tutorial.ts) and [`Game.minted.ts`](../contracts/test/Game.minted.ts) (first-game rivals = engine).

## What the contract cannot do

- There is no owner, no admin role, no pause and no upgrade path: `ImagoGame` has no privileged function and is not a proxy. A fix ships as a new contract at a new address.
- No function grants a nature to any address. The nature handles become publicly decryptable only in `ExitLib._retire` (element and affinity). Before that, `_evolve` makes only the evolution code public (the true element and the class bits); it runs only in the owner's own `battle`.
- `ExitLib._retire` runs when the career ends (6th battle settled, out of hearts before evolving in free play, or popped; a first game never runs out of hearts before battle 6 and still evolves at its end of life when battle 6 takes the last heart), for a pool seed after 4 defences, through `retire` by anyone once the owner has been inactive for 7 days (`INACTIVITY_TIMEOUT`; seeds are excluded), and for a first game's rivals together with their player (`_releaseRivals`).
- Only the owner can battle with or evolve a creature (`GameBase.owned`); seeds never challenge.

## Invalid encrypted input

A setup is valid when the four stats sum to 16, each stat is at most 8 and the focus is at most 3 (`BattleLib._validity`). The contract cannot see the setup, so it never rejects one:

- The battle is computed in full in any case. The winner is `validA AND (challenger wins OR NOT validB)`: an invalid challenger loses, an invalid defender loses.
- Every stored sealed record's validity bit is made public at sealing (`_storeRecord`). For honest play it is always true, so it tells nothing. Tutorial and minted rivals have no stored record: their setup is a public constant or a public table entry, valid by construction.
- At settlement the validity bit is part of the proof. An invalid challenger is popped (`ExitLib.pop`): card and score 0, career over, retired with its nature and setups opened.
- A seed with an invalid setup is beaten in every battle and can be popped by anyone with the KMS proof of its validity bit (`popSeed`); a valid seed cannot be popped (`SetupValid`), nor a reserved first-game rival while it is active (`SeedReserved`).
- Checked in [`Game.settle.ts`](../contracts/test/Game.settle.ts), [`Game.reserved.ts`](../contracts/test/Game.reserved.ts) and [`Game.minted.ts`](../contracts/test/Game.minted.ts).

## Randomness

| Source | Visibility | Used for | Code |
|---|---|---|---|
| `FHE.randEuint8(4)` × 2 | encrypted; drawn inside the hatch transaction (first game: also for its two tutorial rivals), or at the start of the battle that fights a minted rival | element and affinity | `_drawNature` |
| `FHE.randEuint8(4)` | encrypted; same transactions | focus of a tutorial rival or a minted rival | `_drawFocus` |
| `FHE.randEbool()` × 3 | encrypted; drawn at the start of the battle that fights a minted rival | index b0 + 2·b1 + 4·b2 into `MINTED_RIVAL_SETUPS` (`BattleLib.mintedSetup`) | `_drawSetupBits` (with `_drawNature` and `_drawFocus` in `_drawMinted`) |
| `FHE.randEuint8(4)` × 6, `FHE.randEuint8(16)` × 3, `FHE.randEuint8(2)` × 2 | encrypted; drawn inside each battle transaction, packed into one handle; public only after both creatures retire and the dice are opened | hit dice (0–3 on each strike), crit dice (crit when the die is below the speed difference), the coin that shows "Attuned!" on half of the attuned battles | `_drawDice` |
| `block.prevrandao` | public | the next opponent and the next arena, from `keccak256(prevrandao, creature id, battles played)`; nothing else | `_random`, `_selectOpponent` (first game, battles 3–6: `_reserveStock`, else `_newRival`; everyone else: `_pickPool`, a primary and up to two backups; arena = (random >> 128) mod 4) |

Opponent and arena are chosen in the transaction before the battle (`hatch`, the previous `battle`, or `rematch`), stored and emitted in `OpponentSelected`, so the player sees both before sealing a setup; a battle fights the first candidate still active (primary, then the backups). Matchmaking takes a rival in the same evolution state when at least 5 eligible creatures are in that state, otherwise from the other state (`_poolChoice`). `ImagoGame` draws its randomness onchain; the test subclass in `contracts/contracts/test/` overrides `_drawNature`, `_drawFocus`, `_drawSetupBits` and `_drawDice` for scripted tests only.
