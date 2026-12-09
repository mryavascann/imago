# Reference simulation (frozen rule)

This folder is the reference implementation of Imago's battle rule: a dependency-free JavaScript simulation
(Node 24). It is kept verbatim, byte for byte as it was when the rule was frozen, so that every balance
measurement stays reproducible. Nothing in this folder is edited; the engine in `../src/` and the contract
tests import from it.

The frozen rule object is always built as `toRule(JSON.parse(genler/huy-kural-genler.json))` (see
`huy-genler.mjs`). `ruleV2()` in `huy-cekirdek.mjs` is the default of an earlier rule and is not the frozen rule.

## Files

| file | content |
|---|---|
| `huy-cekirdek.mjs` | core: setups, element relation, effective stats (`profile`), armor table, hit bases (`roundBases`), exact win probability (`winPair`), one battle with drawn dice (`fightSample`), seeded PRNG (`rng`) |
| `huy-genler.mjs` | `toRule(genes)`: turns a genes file into a rule object |
| `genler/huy-kural-genler.json` | battle genes of the frozen rule |
| `genler/huy-kural-evrim.json` | evolution genes: class effects and card values |
| `huy-sinama.mjs` | self-check: exact win probability versus sampling, for several rule shapes |
| `huy-ornek-dovus.mjs` | the three worked example battles, step by step |
| `huy-tohum.mjs` | tutorial seed opponents: win rates for seed setups and weakenings |
| `huy-odak.mjs` | focus mechanism measurement |
| `huy-hcu.mjs` | HCU count of a rule shape, operation by operation |

## Run

From `packages/rules/`:

```sh
node reference/huy-sinama.mjs
node reference/huy-ornek-dovus.mjs reference/genler/huy-kural-genler.json
```

The self-check prints one line per rule shape and ends each with `TAMAM` (OK); it sets a non-zero exit code
otherwise. `pnpm test:rules` at the repository root runs the self-check and the package tests.

`huy-tohum.mjs` takes a career configuration file and writes its result to `gecis5/tohum.json` relative to the
working directory; create that folder before running it. The package tests reproduce its seed numbers directly
with `winPair` (`../test/setups-seeds.test.js`).

## Glossary of Turkish identifiers

| Turkish | English |
|---|---|
| huy | nature (hidden element and affinity) |
| çekirdek (`cekirdek`) | core |
| genler | genes (rule parameters) |
| sınama (`sinama`) | self-check |
| örnek dövüş (`ornek-dovus`) | example battle |
| tohum | seed (tutorial opponent) |
| odak | focus |
| evrim | evolution |
| kural | rule |
| `STAT`: Güç, Zırh, Hız, Can | Power, Armor, Speed, Vitality |
| `ELEM`: Ateş, Ot, Toprak, Su | Fire, Grass, Earth, Water |
| yatkınlık (`aff`) | affinity |
| uyum | attunement ("Attuned!") |
| atılım (`atilimT`, `atilimX`) | surge (first-round bonus of the faster side) |
| kritik | critical hit |
| kurulum | setup |
| alan | field (population of opponents) |
| parlak / olağan / yaralı (`shiny`, `ord`, `wound`) | Radiant / Plain / Scarred |
| kalan dövüş (`cardRem`) | remaining battles (Radiant card value) |
| meydan okuyan / savunan | challenger / defender |
| kazanan | winner |
| zar | die |
