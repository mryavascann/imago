# Season vault V3 trial on Sepolia: the one-transaction ticket (12 Dec 2026)

SeasonVaultV3 = SeasonVaultV2 (same rules, numbers, events and views) + `onConfidentialTransferReceived`: a player
buys a Ranked ticket with ONE transaction, `cUSDT.confidentialTransferAndCall(vault, encryptedPrice, inputProof, "")`.
Raw records: `tools/e2e/deployments/sepolia-season3-trial.json` and `docs/measurements/season3-*-sepolia-2026-12-12T*.json`.

## The deployed token (step 0)

cUSDTMock `0x4E7B06D78965594eB5EF5414c357ca21E1554491` is a UUPS proxy; implementation (EIP-1967 slot, read
12 Dec) `0xae37b998d453e1fabe85dd46cf04295ca4a3af04`, Sourcify exact match, `contracts/ConfidentialWrapper.sol`
on `contracts/token/ERC7984Upgradeable.sol` (Zama's port of OpenZeppelin Confidential Contracts 0.5.3) and OZ's
`ERC7984Utils.checkOnTransferReceived` (0.5.2). Selectors present in the implementation's code:

- `confidentialTransferAndCall(address,bytes32,bytes,bytes)` `0xde642119` (encrypted input + proof, the one the web uses)
- `confidentialTransferAndCall(address,bytes32,bytes)` `0x537d3c50` (an allowed handle)
- `confidentialTransferFromAndCall(address,address,bytes32,bytes,bytes)` / `(address,address,bytes32,bytes)` (operator)
- receiver: `onConfidentialTransferReceived(address operator, address from, euint64 amount, bytes data) returns (ebool)` `0x46083bfd`

Behaviour (source): `sent = _transfer(from, to, amount)` (what really moved: zero when the balance is short or was never
initialized); the receiver is called only if it has code, with `operator = msg.sender`; its answer must be
uninitialized or ACL-allowed to the receiver, and the token itself must be allowed to read it (it computes
`select(answer, 0, sent)`); an uninitialized answer counts as false; a revert with no data becomes
`ERC7984InvalidReceiver`, any other revert bubbles up (the whole transfer reverts). On false the token moves `sent`
back (`refund`, "up to" the receiver's balance; the source warns a receiver that spends inside the hook could make
the refund short: the vault never transfers inside the hook). Returns `sent - refund`, transiently allowed to the
caller. `sent` is persistently allowed to `from` and `to` (the vault can compute on it). The wrapper's `_update`
also enforces pause and deny-lists (owner-controlled; same as for the operator route).

## Contract

Trial vault [`0x5cA8D980b5F25b14bed7952628b6581c06351dFD`](https://sepolia.etherscan.io/address/0x5cA8D980b5F25b14bed7952628b6581c06351dFD),
block 12321811, creation [`0x08ae44b8…`](https://sepolia.etherscan.io/tx/0x08ae44b866896dffba7057d800fb9aca393301e365b5e9fbe7175e3874b0e246)
(34,168,803 gas, code deposit of 21,724 bytes). Game `0xdF034c5B…AF7db`, token cUSDTMock, treasury = deployer.
V2's deployed shape: price 3 cUSDT, 5 careers, 100 tickets, paid half, weights 60/35/25 + 12/7/4/2/0 at bands
1/5/10/30/50 %, seed 20 cUSDT. Genesis 1797072300 = 2026-12-12 10:45:00 UTC (a round 5-minute mark, given to the
constructor), season 0 = 1500 s (ends 11:10:00), later seasons 480 s.

## Steps and transactions

| Step | Transactions | Gas |
| --- | --- | --- |
| treasury `fundReserve(60)` + confirm | [`0x710e5f80…`](https://sepolia.etherscan.io/tx/0x710e5f8050ad217d5d6441d3ac2aee6b14ab5f1f1e2e594d92b0d368369cc277), [`0x35607146…`](https://sepolia.etherscan.io/tx/0x356071467fab2fac377c52da66132504906f88c7ef0ad285764350c4facba115) | 2,063,400 / 484,073 |
| treasury `sponsor(100)` + confirm | [`0x06c3d657…`](https://sepolia.etherscan.io/tx/0x06c3d657412c53e537306485f17f764857bd3c962fbc809d8192c5b30fc5b27f), [`0x3ff7973e…`](https://sepolia.etherscan.io/tx/0x3ff7973e5a0255106fa929c14fa4a143500080a3b5ba8375a5f14733404992e2) | 1,751,426 / 485,944 |
| PLAYER2 ONE-tx ticket + confirm | [`0xc884761f…`](https://sepolia.etherscan.io/tx/0xc884761fd6c7226dd70e51dae34cc5aa1f8967c0c46b43f77909d833b3fecc90), [`0x814fa83e…`](https://sepolia.etherscan.io/tx/0x814fa83ec6a589a37604c07fc3de35da4e62865d5761d458c75e14ac19f8f0a7) | 3,226,429 / 741,196 |
| PLAYER3 ONE-tx ticket + confirm | [`0xb72e895a…`](https://sepolia.etherscan.io/tx/0xb72e895ae0456815ee7139ae96c4bdba5be7b48c92535b7b7dd85ae220e23071), [`0x48406744…`](https://sepolia.etherscan.io/tx/0x48406744422f891ff84d82a418ced175390c12bbfe4eb848348e429e14da0b54) | 3,226,998 / 545,332 |
| PLAYER6 ONE-tx ticket + confirm | [`0x69291c08…`](https://sepolia.etherscan.io/tx/0x69291c086748d14b58afba715b3fb9a2f9e6b46f710049da36be6fe6f132ef1e), [`0xde8c3a9e…`](https://sepolia.etherscan.io/tx/0xde8c3a9ee352b6f3a3aba287718a899588984f299e05bc4c019b24faf051b10f) | 3,225,363 / 545,332 |
| PLAYER9 ONE-tx ticket + confirm | [`0x76570532…`](https://sepolia.etherscan.io/tx/0x7657053286d4c73dff4fbe6ac5dda4540a93674d4daccf79009e046d8aca77e8), [`0x951a40d1…`](https://sepolia.etherscan.io/tx/0x951a40d10d8a318b3617a57bf5670287dfbd21c00d3861d8e81992b609e6a4b7) | 3,224,332 / 545,356 |
| PLAYER4 operator route: `setOperator` + `buyTicket` + confirm | [`0xbae0724b…`](https://sepolia.etherscan.io/tx/0xbae0724be041f874a283f0c5efa3a41f56525c463f95771dfe871b44183b62d5), [`0xc87c9a1d…`](https://sepolia.etherscan.io/tx/0xc87c9a1d7f319719de618644d31363dc9b6656885fb073c758855aba85bb2d5c), [`0x34a10e45…`](https://sepolia.etherscan.io/tx/0x34a10e45831fe6afaed1fd32766ff24e4755d62b6e45bfeb885fdce7749c49fe) | 133,549 / 2,106,517 / 545,356 |
| fresh wallet (never held cUSDT) ONE-tx attempt + confirm (false) | [`0xc7e8a55a…`](https://sepolia.etherscan.io/tx/0xc7e8a55a0424ffdcd27e1a126574794f9c175dbc5cfaebe5db3fc267fb9c6fe9), [`0xf044143c…`](https://sepolia.etherscan.io/tx/0xf044143c68294b1eedb1a02f8ece5bae41b838293442f0b1f74b1bb66729c049) | 3,194,336 / 399,047 |
| PLAYER7 wrong amount (price + 1 unit) + confirm (false) | [`0xda4621ba…`](https://sepolia.etherscan.io/tx/0xda4621badb3de080cfea5c269ea81010f308ed15117598648ad46500377feee7), [`0xa0952d01…`](https://sepolia.etherscan.io/tx/0xa0952d0165a838f408b98f41c97937b68a5d8bd6ada449609524cb3f061bcc2a) | 3,126,400 / 399,059 |

What the token's own `ConfidentialTransfer` events say (amount handles user-decrypted by the player):

- a paid one-tx ticket: player → vault 3,000,000; vault → player 0 (the refund leg always runs, with 0); balance −3 cUSDT exactly.
- the fresh wallet: player → vault 0; vault → player 0; balance 0 → 0; proof false; `confirm` deleted the ticket (state None, not listed).
- the wrong amount: player → vault 3,000,001; vault → player 3,000,001; balance 44 → 44 cUSDT; proof false; ticket deleted.

Player transactions for a ticket: ONE (`confidentialTransferAndCall`, ~3.23M gas) instead of two (`setOperator`
134k + `buyTicket` 2.11M). The one transaction costs ~1M gas more than the two together (the token's refund leg,
the receiver check and the equality run inside it). `confirm` is unchanged (anyone, the site's relay). Encryption of
the price in Node with `@zama-fhe/sdk` 4.0.0-alpha (a new SDK each run, so this includes fetching the public key):
8.9–11.8 s.

Battles (free play, `free-play-run.mjs --deployment final`): PLAYER2 1 battle (win), PLAYER3 2 battles (loss, win),
PLAYER4 1 battle (win). PLAYER6 and PLAYER9 did not play (unranked).

## Closing season 0 (11:10:46 UTC, by the deployer as gas payer only; `season3-close.mjs`)

| Phase | Transaction | Gas |
| --- | --- | --- |
| `count(0, 5 tickets)` | [`0xe783eb6f…`](https://sepolia.etherscan.io/tx/0xe783eb6f2fbd8ad24dd0333a4f2a56751bc92c809e20075169a214ac20f8cfd6) | 805,787 |
| `finalize(0, 3 ranked)` + treasury transfer | [`0x9da8b349…`](https://sepolia.etherscan.io/tx/0x9da8b349e014ebda2638fb8fc25c0cf5d697de65263936f2ecfc2c320a9f0429) | 1,808,449 |
| `pay(0, 8)` | [`0xef138254…`](https://sepolia.etherscan.io/tx/0xef13825494635812898791c72dc5f33e14065f5c03b7c30dccfbba4fed578ccb) | 2,018,804 |

| Wallet | Route | Played | Standing (x2) | Rank | Prize (cUSDT) | Decrypted balance change at close |
| --- | --- | --- | --- | --- | --- | --- |
| PLAYER2 `0xBEE4…C505` | one tx | 1 battle | 2 | 1 | 83.052631 | +83.052631 |
| PLAYER3 `0x83Cb…4C53` | one tx | 2 battles | 2 | 2 | 49.697368 | +49.697368 |
| PLAYER4 `0x51f8…7393` | operator | 1 battle | 2 | 3 | 0 (below the paid half) | 0 |
| PLAYER6 `0x7374…2583` | one tx | none | 0 | unranked | 0 | 0 |
| PLAYER9 `0x133C…6224` | one tx | none | 0 | unranked | 0 | 0 |
| treasury (deployer) | | | | | 1.5 (5 × 0.3) | +1.5 |

Ties on score 2 ordered by ticket order (1, 2, 4). Pool = 100 sponsored + 5 × 2.55 + seed 20 = 132.75 cUSDT
(carry in 0). N = 3, k = 2, floor 3, rest 126.75, weights 60 / 35 → 83.052631 and 49.697368; dust 1 unit carried.
The script checked from chain events: `prizeList(3, 132750000)` on chain = an independent port of V2's
`payoutEInt` = every `PrizePaid` amount, paid in ranked order; dust agrees three ways; pool adds up with carry 0;
`TreasuryPaid` = 10 % of the 5 confirmed tickets. Season 1 after finalize: stored 0.75 (5 × 0.15) + 1 unit dust,
projected seed 20 (`seasonInfo` pool 20.750001); reserve 60 → 40. These are the same prizes as the V2 trial for
the same pool (132.75 cUSDT, 2 paid ranks).

## Verified and not verified

- Verified: the deployed token calls the vault's hook and honours its answer (paid ticket: the refund leg moves 0;
  false answer: the whole amount comes back, wrong amount and never-funded wallet); the vault files the ticket with
  the same event and the same `confirm`; mixed routes in one season; close equal to the contract's own `prizeList`
  and V2's arithmetic; every player transaction far under 14M gas (largest 3.23M).
- Not verified on Sepolia: a short but non-zero balance (only on the mock: zero moved, as for the never-funded
  wallet); `SeasonFull`, `AlreadyHasTicket`, `NoOpenSeason` and `NotToken` through the real token (mock only:
  the token bubbles the vault's revert); the browser SDK's encryption time (Node only); a real MetaMask.

## Commands

```
cd tools/e2e
node season3-deploy.mjs                       # genesis = next round 5 min, 1500 s then 480 s
node season3-run.mjs --step treasury --reserve 60
node season3-run.mjs --step fund --player DEPLOYER_PRIVATE_KEY --amount 100
node season3-run.mjs --step treasury --sponsor 100 --reserve 60
node season3-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY      # also PLAYER3, PLAYER6, PLAYER9
node season3-run.mjs --step ticket-op --player PLAYER4_PRIVATE_KEY
node season3-run.mjs --step refused --fresh
node season3-run.mjs --step refused --player PLAYER7_PRIVATE_KEY --amount 3000001
node free-play-run.mjs --deployment final --player PLAYER2_PRIVATE_KEY --battles 1   # PLAYER3 (2), PLAYER4 (1)
node season3-run.mjs --step balances --label before-close
node season3-close.mjs                        # after the end; verifies against prizeList and V2's arithmetic
node season3-run.mjs --step balances --label after-close
```

Note on PLAYER9: it was first sent through `--step refused` on the assumption it held no cUSDT; it held 34.05, so the
exact price bought a real ticket (proof true, the refused step stopped with "expected false"; record
`season3-refused-sepolia-2026-12-12T10-49-23-277Z.json`). `--step ticket` then confirmed it; the step now refuses
to send the exact price from a wallet that can pay it. The "no cUSDT" case is the fresh wallet above.
