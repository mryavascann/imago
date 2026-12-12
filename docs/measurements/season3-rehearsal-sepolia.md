# Season vault V3: rehearsal of the public switch on Sepolia (12 Dec 2026)

Purpose: run the PUBLIC code path of the season3 scripts (`--instance rehearsal`: same code as `--instance public`,
its own record, and `--publish-to` into a copy of `deployments/sepolia.json`) end to end, without touching the
live config. Runbook: `tools/e2e/SEASON3-SWITCH.md`. Raw records: `tools/e2e/deployments/sepolia-season3-rehearsal.json`
and `docs/measurements/season3-*rehearsal*-sepolia-2026-12-12T11-*.json`, `season3-confirm-rehearsal-*`,
`season3-close-rehearsal-*`, `season3-publish-rehearsal-*`, `free-play-sepolia-final-2026-12-12T11-36-16-977Z.json`.

## Vault

[`0x2028fA043BFbc631A86d1308d1F21dda3060d822`](https://sepolia.etherscan.io/address/0x2028fA043BFbc631A86d1308d1F21dda3060d822),
block 12321995, creation [`0x93bb5949…`](https://sepolia.etherscan.io/tx/0x93bb59499e1bfcb97f448f2b77372f9b9488781f46395435c9dd585cba13b4d1)
(34,168,803 gas: contract creation, the code deposit; every other transaction below is under 14M).
Every constructor parameter except the clock was read from the public V2 vault `0xd230a1CD…` on chain (immutables
and `bands()`) and checked against `sepolia-season2.json`: price 3 cUSDT, 5 careers, 100 tickets, paid 50 %,
weights 60/35/25 + 12/7/4/2/0 at bands 1/5/10/30/50 %, seed 20 cUSDT; treasury = the deployer. Genesis
`2026-12-12T11:33:00Z` (given as ISO), season 0 = 1200 s (ends 11:53:00), later seasons 480 s.

## Steps

| Step | Transactions | Gas |
| --- | --- | --- |
| treasury before genesis: mint, approve, wrap 50, `setOperator`, `fundReserve(40)`, confirm | [`0x106af744…`](https://sepolia.etherscan.io/tx/0x106af7447caf44f3c29e12f0f423150c541c58ca5be6868f16293fd0c08f6421), [`0x7d4258a9…`](https://sepolia.etherscan.io/tx/0x7d4258a9cd758767bd31e0e4b33f5b86a9df467af3ced14a283b61605e99c222), [`0x4faaa592…`](https://sepolia.etherscan.io/tx/0x4faaa59298ede568920c4b12aef47d6ce5721be24203be006aad22df65668e7d), [`0x21c65f30…`](https://sepolia.etherscan.io/tx/0x21c65f302347a5e4d3db0d6ccd3ac53f13235eb4db02092270b684c559ba69e3), [`0x8b7e5355…`](https://sepolia.etherscan.io/tx/0x8b7e5355f5ae2b3b620b33ae27c2cff6987f5283a0c9f8e88964a83b343eee77), [`0x018025cd…`](https://sepolia.etherscan.io/tx/0x018025cd0f91392596876ea134e3b6aada834ae639cb0b12c781338767964929) | 43,072 / 128,632 / 828,740 / 133,549 / 2,063,404 / 484,109 |
| same command, `--sponsor 10` before genesis | none: "sponsor NOT sent ... re-run this same command after genesis" | |
| before genesis (static calls, no tx) | `buyTicket`, `confidentialTransferAndCall(vault, 3)`, `sponsor(1)`: each reverted `NoOpenSeason`; `phase(0)` = upcoming | |
| same treasury command after genesis: `sponsor(10)` + confirm | [`0x384da3fc…`](https://sepolia.etherscan.io/tx/0x384da3fc98dcc5e5142cba1a58170b53f2ec475038fcb07d6dfecd8c18ae4735), [`0x69af2820…`](https://sepolia.etherscan.io/tx/0x69af282057a520fc2e34d310995a3ad9e22adbc1060dd82f8137813a3cdef83f) | 1,751,426 / 424,574 |
| PLAYER9 ONE-tx ticket + confirm (by the step) | [`0xeb8f22d2…`](https://sepolia.etherscan.io/tx/0xeb8f22d2643203efd28bb26ac50dde2a67564c6def6d7c3aa983f48103636302), [`0x67360d68…`](https://sepolia.etherscan.io/tx/0x67360d688799f77d75d6ac9aa3549b9d0703d95cfecadb911214fdf115f5f8d0) | 3,224,324 / 777,710 |
| PLAYER7 operator route `setOperator` + `buyTicket`, left pending (`--no-confirm`) | [`0x4fc23c22…`](https://sepolia.etherscan.io/tx/0x4fc23c225cdeb5f89f5b3ba3fb69e53b6917005f8c2f9f81de631f1fb947d4b9), [`0xc1f8f9b3…`](https://sepolia.etherscan.io/tx/0xc1f8f9b3a98ee01e894c512f79f3fdc567eb2f167100c91879bbbf7993f2e532) | 133,549 / 2,006,997 |
| `season3-confirm.mjs --instance rehearsal`: confirm(4) [paid] | [`0x5cb75b2b…`](https://sepolia.etherscan.io/tx/0x5cb75b2b80eb8cef2ecaf24f264e6e9830b466fffa8d9ee0a40ea5ab03274619) | 545,344 |
| PLAYER9 free-play: hatch, battle 1 (win), settle | [`0xf29d5580…`](https://sepolia.etherscan.io/tx/0xf29d5580cb8fddfb6b61716aef4455152c37d3a67ae7d8f49a125e8e6af0964f), [`0x14b90373…`](https://sepolia.etherscan.io/tx/0x14b90373572201f56a64c4f381f5058cbefa0988ba73fe5249d934abd72ff30b), [`0x74bc423d…`](https://sepolia.etherscan.io/tx/0x74bc423d1a4219d9f3d98da22381211a802f1cef354cfedd89bf0d5aadb561da) | 957,746 / 9,608,341 / 405,663 |

Balances: PLAYER9 31.05 → 28.05 cUSDT (−3 exactly); PLAYER7 44 → 41 (−3 exactly). Pool after both: 35.1
(sponsor 10 + 2 × 2.55 + projected seed 20).

## Close of season 0 (`season3-close.mjs --instance rehearsal`, 11:53:30 UTC)

| Phase | Transaction | Gas |
| --- | --- | --- |
| `ImagoGame.settle(234)` for creature 246 (PLAYER9's creature, unsettled as a defender) | [`0x191db277…`](https://sepolia.etherscan.io/tx/0x191db277f35769e7995ebfde685fcaae924d5da68a0078be851cdbd091ba35d1) | 405,627 |
| `count(0, 2 tickets)` | [`0xbbd28e11…`](https://sepolia.etherscan.io/tx/0xbbd28e111bf6658e422bbaebe88f00290d3494af7651b2364f2060e6a1e98a6a) | 362,405 |
| `finalize(0, 1 ranked)` + treasury transfer | [`0xb515dbcd…`](https://sepolia.etherscan.io/tx/0xb515dbcd3862fb81e64777733c50a9544215ccc6baac573357b7fffac587d300) | 1,545,970 |
| `pay(0, 8)` | [`0xa03ebea8…`](https://sepolia.etherscan.io/tx/0xa03ebea8178e99e5f998bb0dbb64dfe797b56e2a87eb9eff800c5ba96006ca15) | 1,078,806 |

Chain reads: pool 35.1 = sponsor 10 + 2 × 2.55 + seed 20 (carry 0); N = 1 ranked (PLAYER9, standing 2; PLAYER7
did not play), k = 1, prize 35.1 = `prizeList(1, 35100000)` on chain = the independent port of V2's arithmetic =
the `PrizePaid` amount; dust 0 three ways; `TreasuryPaid` 0.6 = 10 % of 2 tickets. Reserve 40 → 20. Season 1
projected pool 20.3 (2 × 0.15 + seed 20). PLAYER9's decrypted balance after: 63.15 (= 28.05 + 35.1).

## Publish to a copy

| Command | Result |
| --- | --- |
| `--publish-to <copy>` without the flag | refused ("give --i-know-season-0-is-paid"); the gate read of V2 Season 0: phase 1 (open), not finalized |
| `--publish-to <copy> --i-know-season-0-is-paid` (gate = the real V2 vault) | refused: V2 Season 0 is not finalized and paid (it ends 13 Dec 13:26:24 UTC) |
| `--publish-to deployments/sepolia.json` | refused (must not be the real file) |
| `--instance public --publish` | refused (no public V3 vault) |
| `--publish-to <copy> --i-know-season-0-is-paid --gate-vault 0x2028fA04…` (the rehearsal vault, its season 0 closed above) | gate open (finalized, 1 ranked, paid 1/1, phase 4): wrote the keys |

`git diff --no-index deployments/sepolia.json <copy>`: exactly the five keys (`seasonVault` → the V3 address,
`seasonDeployBlock` 12315876 → 12321995, new `seasonVaultKind: "call"`, `seasonNumberOffset: 1`,
`seasonEarlier: [{ vault: 0xd230a1CD…, deployBlock: 12315876, numberOffset: 0 }]`); `seasonFaucet` and
`seasonToken` unchanged; the real file unchanged (`git status` clean). The web's own `seasonConfigFrom`
(`web/src/game/season/model.ts`, run in Node on the copy) reads it as kind "call", numberOffset 1, one earlier
vault with numberOffset 0.

## Short, non-zero balance through the one-transaction route (season 1 of the rehearsal vault)

PLAYER8 (claimed the faucet earlier) held 106.4 cUSDT; it sent 104.9 to PLAYER5 with a confidential transfer
([`0x2850ea6c…`](https://sepolia.etherscan.io/tx/0x2850ea6c24906d125c06719eaef333d09cacd5f2050cef9f57e8eebead296651),
1,193,907 gas), keeping 1.5. Then it sent the one-transaction ticket for 3 cUSDT:

| | Transaction | Gas | PLAYER8 decrypted balance |
| --- | --- | --- | --- |
| before the attempt | | | 1,500,000 |
| `confidentialTransferAndCall(vault, 3000000)` | [`0xd4f1b705…`](https://sepolia.etherscan.io/tx/0xd4f1b705b859bd568a2f33b448f9de1c977ebbb379e3b1a493c84fabdfa268bb) | 3,224,657 | 1,500,000 (after the attempt) |
| `confirm(5)`: proof false, the ticket deleted | [`0xca018750…`](https://sepolia.etherscan.io/tx/0xca018750cc28d0bab546e140edee17ee37c5755096d1b1a25f3a38c29aa23346) | 387,455 | 1,500,000 (after confirm) |

The token's own `ConfidentialTransfer` events, user-decrypted: player → vault **0**, vault → player 0. The real
token moves nothing when the balance is short (it does not move the 1.5 the wallet has): the same as the mock and
as the never-funded wallet of the trial. The hook answered not paid, `confirm` deleted the ticket (state None, not
listed), the balance is exactly what it was, and the vault kept nothing. PLAYER5 sent the 104.9 back
([`0x67191bb3…`](https://sepolia.etherscan.io/tx/0x67191bb34d3185f73166cb37421276758e7ee6b8cd59d629fa9b2abdfdf72300),
1,193,875 gas); PLAYER8 is at 106.4 again.

## Notes

- 11:33 UTC: three steps (treasury, PLAYER9, PLAYER7) ran at the same time and each saved its own copy of the
  run record; `funding.sponsor` and PLAYER7's entry were restored from their measurement files (nothing on chain
  was affected). The runbook says to run steps one at a time.
- Largest non-creation transaction: the free-play battle, 9.61M gas. Largest season transaction: the one-tx
  ticket, 3.22M.
- Not rehearsed: the real `--publish` into `deployments/sepolia.json` (refused today by design), the site build
  reading it live, and a 24-hour season.

## Publish with the entry-limit keys (12 Dec 2026, after the public deploy)

`deployments/sepolia.json` now carries `"seasonLastIndex": 0, "seasonNextOpensAt": 1797170400` (the site sells no
V2 ticket after Season 0). `--publish` (and the rehearsal's `--publish-to`, the same function) removes them. Re-run
against a fresh scratch copy: `node season3-deploy.mjs --instance rehearsal --publish-to <copy>
--i-know-season-0-is-paid --gate-vault 0x2028fA04…` printed `keys changed: seasonVault, seasonDeployBlock,
seasonVaultKind, seasonNumberOffset, seasonEarlier; keys removed: seasonLastIndex, seasonNextOpensAt`;
`git diff --no-index deployments/sepolia.json <copy>`: the five keys written, the two limit keys gone, nothing else
(`season3-publish-rehearsal-sepolia-2026-12-12T12-13-40-226Z.json`).
