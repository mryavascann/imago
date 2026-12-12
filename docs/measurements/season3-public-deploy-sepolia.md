# Season vault V3: the public vault deployed and funded on Sepolia (12 Dec 2026)

The vault the live site switches to after V2 Season 0 is closed and paid (runbook: `tools/e2e/SEASON3-SWITCH.md`).
Not on the site yet: `deployments/sepolia.json` is not changed by the deploy, only by `--publish`.
Record: `tools/e2e/deployments/sepolia-season3.json`. Raw files: `docs/measurements/season3-deploy-public-sepolia-2026-12-12T12-06-13-846Z.json`,
`season3-public-treasury-sepolia-2026-12-12T12-06-41-883Z.json`, `season3-public-verify-sepolia-2026-12-12T12-07-54-919Z.json`,
`season3-public-before-genesis-sepolia-2026-12-12T12-07-59-132Z.json`.

## Vault

[`0x8C4baF814f5008138dffD3a0222125b7cD19f1B3`](https://sepolia.etherscan.io/address/0x8C4baF814f5008138dffD3a0222125b7cD19f1B3),
block 12322202, creation [`0x5ea8ef62…`](https://sepolia.etherscan.io/tx/0x5ea8ef620e6aaf060050d53ba109be1e24510aa3d6c0bb3cf00649a9df13bdf9)
(34,168,827 gas: contract creation, the code deposit).

`node season3-deploy.mjs --instance public --genesis 2026-12-13T14:00:00Z --first-length 86400 --length 86400`:
genesis 1797170400 (13 Dec 2026 14:00 UTC), every season 24 h; its season 0 ("Season 1" on the site, offset 1)
ends 14 Dec 2026 14:00 UTC.

## Chain reads (`season3-run.mjs --instance public --step verify --genesis 1797170400 --reserve 200`)

| Parameter | V2 `0xd230a1CD…` | V3 `0x8C4baF81…` |
| --- | --- | --- |
| price | 3000000 | 3000000 |
| careers | 5 | 5 |
| maxTickets | 100 | 100 |
| paidBps | 5000 | 5000 |
| podium weights | 60/35/25 | 60/35/25 |
| band limits (bps) | 100/500/1000/3000/5000 | 100/500/1000/3000/5000 |
| band weights | 12/7/4/2/0 | 12/7/4/2/0 |
| seedPerSeason | 20000000 | 20000000 |
| game | 0xdF034c5B… | 0xdF034c5B… |
| token (cUSDT) | 0x4E7B06D7… | 0x4E7B06D7… |
| treasury | 0x34F7AfcF… (deployer) | 0x34F7AfcF… (deployer) |

Clock: genesis 1797170400, firstLength 86400, length 86400. Reserve 200 cUSDT (200000000). Runtime code on chain
21,724 bytes, the same as the trial vault's and the artifact's.

## Reserve (`season3-run.mjs --instance public --step treasury --reserve 200`, no sponsor)

| Transaction | Gas |
| --- | --- |
| USDTMock mint 200 [`0x2151f95f…`](https://sepolia.etherscan.io/tx/0x2151f95f6873c18667585864b152623a0bd084ab736d0b000c831b60abab29ed) | 43,060 |
| USDTMock approve(cUSDT) [`0x1f20a9ca…`](https://sepolia.etherscan.io/tx/0x1f20a9caeaae1fad88b116c1576a8030542ca7da0904106942eabaceb01ba7d6) | 128,620 |
| cUSDT wrap(deployer) [`0xc1abcb64…`](https://sepolia.etherscan.io/tx/0xc1abcb647724048d60618efc740ed5b4068490daa008b20eed0b70dca2922373) | 828,728 |
| deployer setOperator(vault, +6h) [`0xe4e4b829…`](https://sepolia.etherscan.io/tx/0xe4e4b8298ab09aab6761665600016745425c8c958763e2e60f13544da0619b8f) | 133,549 |
| fundReserve(200000000) [`0x26dd5869…`](https://sepolia.etherscan.io/tx/0x26dd5869fc8eecc93cf8a3e13197d28d223bb5bb223094c49fb670e292205712) | 2,063,404 |
| confirm(1) [`0x97f21192…`](https://sepolia.etherscan.io/tx/0x97f21192471057e5bad23fea6a4f67196ef4f8f0573d024f171fd73762a05692) | 484,121 |

## Before genesis (`--step before-genesis --player PLAYER2_PRIVATE_KEY`, static calls, no transaction)

`buyTicket` (operator route), `cUSDT.confidentialTransferAndCall(vault, 3)` (one-transaction route) and
`sponsor(1)`: each reverted `NoOpenSeason`; `phase(0)` = 0 (upcoming), genesis 93,120 s ahead.

`--publish` was not run: V2 Season 0 is still open until 13 Dec 2026 13:26:24 UTC.
