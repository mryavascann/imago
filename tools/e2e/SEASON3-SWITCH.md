# Switching the live site from SeasonVaultV2 to SeasonVaultV3

What this does: the live Ranked Season 0 runs on the public V2 vault
`0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027` and ends on **13 Dec 2026, 13:26:24 UTC**
(unix 1797168384). After it is closed and paid, the site moves to a public `SeasonVaultV3`: same economics,
but a ticket is ONE player transaction (`cUSDT.confidentialTransferAndCall`). The site reads
`deployments/sepolia.json`; a push to `main` deploys the site.

Scripts (all in `tools/e2e/`, Node, Sepolia only, keys only from the repo-root `.env` through `lib.mjs`):

| Script | What it does |
| --- | --- |
| `season2-close.mjs --instance public` | confirms, settles, counts, finalizes and pays an ended V2 season |
| `season3-run.mjs --instance public --step gate` | read-only: is V2 Season 0 finalized and every paid rank paid? |
| `season3-deploy.mjs --instance public --genesis ...` | deploys the public V3 with V2's parameters read from chain; record `tools/e2e/deployments/sepolia-season3.json` |
| `season3-run.mjs --instance public --step treasury` | funds the V3 reserve (any time) and the sponsor (only once a season is open) |
| `season3-deploy.mjs --instance public --publish --i-know-season-0-is-paid` | writes the five keys into `deployments/sepolia.json`; refuses unless V2 Season 0 is closed and paid on chain |
| `season3-confirm.mjs --instance public` | confirms pending deposits of the open V3 season (tickets whose buyer left before the proof) |
| `season3-close.mjs --instance public` | closes an ended V3 season and checks the payouts against the contract's own `prizeList` |

Run the commands one at a time: two `season3-*` steps of the same instance running at once each save their own
copy of the run record, and the last one wins (this happened once in the rehearsal; nothing on chain was lost, the
record was restored from the measurement files).

The whole path was rehearsed on Sepolia on 12 Dec 2026 with `--instance rehearsal` (its own vault, its own record
`tools/e2e/deployments/sepolia-season3-rehearsal.json`, and `--publish-to` into a copy of the file). See
`docs/measurements/season3-rehearsal-sepolia.md`.

## Before the day: pick the genesis

V3 seasons end at `genesis + firstLength`, then every `length` seconds after that. For seasons that end at
**14:00 UTC** with 24-hour seasons (`--length 86400`), genesis must be a 14:00 UTC mark. The options:

| Option | `--genesis` | `--first-length` | Season 0 of V3 ("Season 1" on the site) | Consequences |
| --- | --- | --- | --- | --- |
| A | `2026-12-13T14:00:00Z` (1797170400) | `86400` | 13 Dec 14:00 to 14 Dec 14:00 | Opens 34 minutes after V2 Season 0 ends. Daily rhythm from the first day. Tight: V2 must be closed and the site published within those 34 minutes for players to see the new season open on time (the deploy and the reserve can be done the day before). Two seeds of 20 cUSDT are released in the first 48 hours (one per finalized season with a ranked ticket). |
| B | `2026-12-13T14:00:00Z` (1797170400) | `172800` | 13 Dec 14:00 to 15 Dec 14:00 | Same opening; a longer first season, as V2's first season was (48 h): more time to announce it and for players to find it. One seed in the first 48 hours. Daily seasons from 15 Dec. |
| C | `2026-12-14T14:00:00Z` (1797256800) | `86400` | 14 Dec 14:00 to 15 Dec 14:00 | A full day with no open season on the site (after publish it shows "opens at 14 Dec 14:00"). Plenty of time for the switch; no pressure on the day. |

Whatever is chosen, the deploy refuses a genesis less than 2 minutes in the future, and the genesis cannot be
changed after the deploy (it is a constructor parameter; a wrong one means deploying again before `--publish`,
with `--force`).

The deploy and the reserve can be done any time before the day (the vault is not on the site until `--publish`).

## (a) Close and pay Season 0 on V2

After 13 Dec 2026, 13:26:24 UTC. Anyone can close; the deployer pays the gas.

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season2-close.mjs --instance public
```

It prints every transaction hash and gas, and the ranked wallets, prizes, pool and seed. Re-run the same command
if it stops halfway: it continues where it stopped (it is idempotent). Record:
`docs/measurements/season2-close-s0-sepolia-*.json`.

Verify from chain reads (read-only):

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-run.mjs --instance public --step gate
```

It must end with `GATE OPEN`, and show `finalized: true`, `phase: 4`, `paidDone` equal to `paidTotal`,
`pendingDeposits: []`, `uncounted: 0`, and `prizesMatchPrizeList: true` (every ranked wallet's `prizeOf` equals the
contract's own `prizeList(ranked, pool)`).

Note: V2 is a perpetual vault. Its Season 1 opens at 13:26:24 on its own, and until the site is published to V3
the live site still sells V2 tickets (for V2 Season 1). Any such ticket stays on V2: close that season later with
`node season2-close.mjs --instance public --season 1` (the script finds V2 through its record after the switch).

## (b) Deploy the public V3

Skip if it was deployed the day before (the script says "already at ..." and does nothing). Replace the genesis
and first length with the chosen option.

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-deploy.mjs --instance public --genesis 2026-12-13T14:00:00Z --first-length 86400 --length 86400
```

It reads every constructor parameter of the V2 vault from chain (price 3 cUSDT, 5 careers, 100 tickets, paid
50 %, seed 20 cUSDT per season, the bands and weights, game, token), checks them against
`tools/e2e/deployments/sepolia-season2.json`, sets treasury = the deployer, and writes
`tools/e2e/deployments/sepolia-season3.json`. The site does not see the vault yet.

## (c) Fund the reserve and sponsor

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-run.mjs --instance public --step treasury --reserve 200 --sponsor 100
```

The reserve is funded at once (allowed before genesis). The sponsor needs an open season: before genesis the step
prints `NOTE: sponsor NOT sent ... Re-run this same command after genesis` and stops there. **Run the same command
again after the genesis time**; it does not fund the reserve twice. Amounts are whole cUSDT (test tokens the
deployer mints). The amounts above are an example; V2 had reserve 200 and sponsor 100.

## (d) Publish

Only after (a) shows `GATE OPEN`.

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-deploy.mjs --instance public --publish --i-know-season-0-is-paid
```

It refuses without the flag, and refuses if a chain read does not show V2 Season 0 finalized with every paid rank
paid. Then it writes exactly these keys into `deployments/sepolia.json` and nothing else:

```json
"seasonVault": "<the V3 address>",
"seasonDeployBlock": <the V3 deploy block>,
"seasonVaultKind": "call",
"seasonNumberOffset": 1,
"seasonEarlier": [{ "vault": "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027", "deployBlock": 12315876, "numberOffset": 0 }]
```

`seasonFaucet` and `seasonToken` stay as they are. Check the change before committing:

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago
git diff deployments/sepolia.json
```

Only those five keys may differ.

## (e) Commit and push (this deploys the site)

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago
git add deployments/sepolia.json tools/e2e/deployments/sepolia-season2.json tools/e2e/deployments/sepolia-season3.json
git add docs/measurements/season2-close-s0-sepolia-*.json docs/measurements/season3-*public*-sepolia-*.json
git commit -m "Ranked moves to SeasonVaultV3: Season 0 on V2 closed and paid; the one-transaction ticket goes live"
git push origin main
```

If the push is rejected because someone else pushed: `git pull --rebase origin main`, then `git push origin main`.
Never force-push.

## (f) Check the live site

After the site deploy finishes (a few minutes after the push), in a fresh browser tab:

1. The Ranked screen shows the new season numbered **Season 1** (V3's season 0 plus `seasonNumberOffset` 1), with
   the countdown to the chosen end (14:00 UTC), or "opens at ..." if genesis is still ahead.
2. The previous season, **Season 0**, still shows its final table and prizes (read from the V2 vault through
   `seasonEarlier`). Compare with the `gate` output of (a).
3. Buying a ticket asks the wallet for ONE transaction (`confidentialTransferAndCall` on cUSDT), not
   `setOperator` + `buyTicket`; the ticket then shows "confirmed" after the proof. If a ticket stays "waiting for
   proof", run `node season3-confirm.mjs --instance public` from `tools/e2e`.
4. The browser console shows no errors about the season config.

The web code reads the keys written in (d) since commit `ef6eeec` (`seasonConfigFrom` in
`web/src/game/season/model.ts`); the rehearsal ran it in Node on the published copy (kind "call", offset 1, one
earlier vault with offset 0).

## (g) Going back

Restore the previous file from git and push:

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago
git log --oneline -3 -- deployments/sepolia.json
git checkout <the commit before the switch> -- deployments/sepolia.json
git commit -m "Ranked back on SeasonVaultV2" deployments/sepolia.json
git push origin main
```

What that means:

- The site shows the V2 vault again, which by then is in its Season 1 (V2 runs on its own; nothing stopped it).
  New tickets go to V2.
- The V3 vault keeps running on chain; the site simply no longer shows it. Tickets already bought on V3 stay on
  V3: their cUSDT is in the V3 vault, and nothing refunds them automatically. The V3 seasons can still be closed
  and paid by anyone: `node season3-confirm.mjs --instance public` while a season is open, and
  `node season3-close.mjs --instance public` after it ends. Players with a V3 ticket see it on the site only
  after switching forward again.
- Going forward again later is the same `--publish` (the record is kept); it writes the same five keys.

## Later seasons (after the switch)

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-close.mjs --instance public
```

Closes the earliest ended V3 season with tickets (empty seasons are skipped by `finalize`), then verifies the pool,
every `PrizePaid` amount and the dust against the contract's own `prizeList` and an independent port of the payout
arithmetic. The reserve releases 20 cUSDT into each finalized season with a ranked ticket (200 cUSDT lasts ten
such seasons). Note: the treasury step funds the reserve once per record; a second top-up is not scripted yet.
