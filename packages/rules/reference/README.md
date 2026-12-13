# Reference simulation (frozen rule)

This folder is the reference implementation of Imago's battle rule: a dependency-free JavaScript simulation
(Node 24). Its logic is kept exactly as it was when the rule was frozen, so that every balance measurement stays
reproducible: the self-check and the worked examples below print the same numbers as on the day of the freeze. The
engine in `../src/` and the contract tests import from it.

The frozen rule object is always built as `toRule(JSON.parse(genes/rule-genes.json))` (see `genes.mjs`).
`ruleV2()` in `core.mjs` is the default of an earlier rule and is not the frozen rule.

## Files

| file | content |
|---|---|
| `core.mjs` | core: setups, element relation, effective stats (`profile`), armor table, hit bases (`roundBases`), exact win probability (`winPair`), one battle with drawn dice (`fightSample`), seeded PRNG (`rng`) |
| `genes.mjs` | `toRule(genes)`: turns a genes file into a rule object |
| `genes/rule-genes.json` | battle genes of the frozen rule |
| `genes/evolution-genes.json` | evolution genes: class effects and card values |
| `selfcheck.mjs` | self-check: exact win probability versus sampling, for several rule shapes |
| `example-battle.mjs` | the three worked example battles, step by step |
| `tutorial-seeds.mjs` | tutorial seed opponents: win rates for seed setups and weakenings |
| `focus.mjs` | focus mechanism measurement |
| `hcu.mjs` | HCU count of a rule shape, operation by operation |

## Run

From `packages/rules/`:

```sh
node reference/selfcheck.mjs
node reference/example-battle.mjs reference/genes/rule-genes.json
```

The self-check prints one line per rule shape and ends each with `OK`; it sets a non-zero exit code otherwise.
`pnpm test:rules` at the repository root runs the self-check and the package tests.

`tutorial-seeds.mjs` takes a career configuration file (its `rule` field is the rule object) and writes its result
to `pass5/tutorial-seeds.json` relative to the working directory; create that folder before running it. The package
tests reproduce its seed numbers directly with `winPair` (`../test/setups-seeds.test.js`).

## Names in the code

| name | meaning |
|---|---|
| nature | the hidden element and affinity of a creature |
| genes | the rule parameters (`genes/*.json`) |
| `STAT`: Power, Armor, Speed, Vitality | the four stats; `P`, `A`, `S`, `H` in an effective profile |
| `ELEM`: Fire, Grass, Earth, Water | the four elements |
| `aff` | affinity (in `profile`: the attuned stat, or 4 when not attuned) |
| `fB` | attunement bonus per focus [Power, Armor, Speed, Vitality] |
| `surgeT`, `surgeX` | surge: the faster side's first-round bonus `surgeX` when it is `surgeT` or more Speed ahead |
| `roundT`, `roundX` | the faster side's bonus `roundX` on every hit when it is `roundT` or more Speed ahead |
| `shiny` / `ord` / `wound` | the evolution classes Radiant / Plain / Scarred |
| `cardRem` | Radiant card value per remaining battle |
| setup | the four stat points a player picks (sum 16, each at most 8) |
| field | a weighted population of opponent setups |
| A / B | challenger / defender |
| `rA` | the challenger's element relation: 0 superior, 1 neutral, 2 weak |
