# Switching the live site from SeasonVaultV2 to SeasonVaultV3

What this does: the live Ranked Season 0 runs on the public V2 vault
`0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027` and ends on **13 Dec 2026, 13:26:24 UTC**
(unix 1797168384). After it is closed and paid, the site moves to the public `SeasonVaultV3`
`0x8C4baF814f5008138dffD3a0222125b7cD19f1B3` (deployed and funded on 12 Dec 2026: genesis **13 Dec 2026, 14:00 UTC**,
every season 24 h, reserve 200 cUSDT, no sponsor; `docs/measurements/season3-public-deploy-sepolia.md`). Same
economics, but a ticket is ONE player transaction (`cUSDT.confidentialTransferAndCall`). The site reads
`deployments/sepolia.json`; a push to `main` deploys the site.

Until the switch, `deployments/sepolia.json` carries `"seasonLastIndex": 0` and `"seasonNextOpensAt": 1797170400`:
once V2's Season 0 has ended, the site sells no ticket for V2's Season 1 (which opens on chain at 13:26:24 all the
same) and its Ranked screen says "Season 1 opens on 13 Dec 2026, 14:00 UTC" with a countdown, while Season 0 stays
on screen with its standings, its close button, prizes and payout links. `--publish` removes these two keys.

Run the commands one at a time: two `season3-*` steps of the same instance running at once each save their own
copy of the run record, and the last one wins.

## Checklist for 13 Dec 2026 (after 13:26:24 UTC)

### 1. Close and pay Season 0 on V2

Anyone can close; the deployer pays the gas. Re-run the same command if it stops halfway (it continues where it
stopped).

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season2-close.mjs --instance public
```

### 2. The gate (read-only)

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-run.mjs --instance public --step gate
```

It must end with `GATE OPEN`, and show `finalized: true`, `phase: 4`, `paidDone` equal to `paidTotal`,
`pendingDeposits: []`, `uncounted: 0`, `prizesMatchPrizeList: true`.

### 3. Publish

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-deploy.mjs --instance public --publish --i-know-season-0-is-paid
```

It must print `keys changed: seasonVault, seasonDeployBlock, seasonVaultKind, seasonNumberOffset, seasonEarlier;
keys removed: seasonLastIndex, seasonNextOpensAt`. Check the file:

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago
git diff deployments/sepolia.json
```

Only these may differ: `seasonVault` → `0x8C4baF814f5008138dffD3a0222125b7cD19f1B3`, `seasonDeployBlock` 12315876 →
12322202, new `seasonVaultKind: "call"`, `seasonNumberOffset: 1`,
`seasonEarlier: [{ "vault": "0xd230a1CD522081Ab0Fa542CaEfdff1C17C46f027", "deployBlock": 12315876, "numberOffset": 0 }]`,
and `seasonLastIndex` / `seasonNextOpensAt` gone. `seasonFaucet` and `seasonToken` unchanged.

### 4. Commit and push (this deploys the site)

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago
git add deployments/sepolia.json tools/e2e/deployments/sepolia-season2.json tools/e2e/deployments/sepolia-season3.json
git add docs/measurements/season2-close-s0-sepolia-*.json docs/measurements/season3-*public*-sepolia-*.json
git commit -m "Ranked moves to SeasonVaultV3: Season 0 on V2 closed and paid; the one-transaction ticket goes live"
git push origin main
```

If the push is rejected because someone else pushed: `git pull --rebase origin main`, then `git push origin main`.
Never force-push.

### 5. Check the live site (https://playimago.xyz/ranked, a fresh tab, a few minutes after the push)

Before 14:00 UTC:

1. Headline **Ranked · Season 1**, "Opens in" counting down to 14:00 UTC, no ticket button.
2. **Season 0: final** below or beside it, with its ranked wallets, prizes and "paid ↗" links (read from the V2
   vault through `seasonEarlier`); compare with the gate output of step 2.
3. No errors about the season config in the browser console.

After 14:00 UTC:

4. Headline **Ranked · Season 1** with "Time left" (to 14 Dec 14:00 UTC) and the ticket button.
5. Buying a ticket asks the wallet for ONE transaction (`confidentialTransferAndCall` on cUSDT), then shows
   "confirmed" after the proof. If a ticket stays "waiting for proof":

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-confirm.mjs --instance public
```

6. `/api/confirm` relays for the V3 vault (it reads `seasonVault`) and still for the V2 vault (`seasonEarlier`).

If the publish could not happen before 14:00 UTC, the site keeps showing "Season 1 opens soon" on V2's screen and
sells nothing until the push; V3's Season 1 is open on chain meanwhile (nobody can find it from the site).

### 6. README lines that must change then (not edited yet)

- `README.md` line 23, "**Ranked · Season 0:** a 48-hour season (daily seasons after it)": Season 0 is over (closed
  and paid); Ranked runs daily seasons from Season 1 (13 Dec 14:00 UTC) and a ticket is one transaction.
- Same line, "the team added 100 cUSDT to Season 0": true for Season 0 only; there is no sponsor on V3.
- Same line, "Contract: [`SeasonVaultV2`](…0xd230a1CD…)": the live contract becomes
  [`SeasonVaultV3`](https://sepolia.etherscan.io/address/0x8C4baF814f5008138dffD3a0222125b7cD19f1B3), with V2 named as
  the vault of Season 0.
- `README.md` line 89 (the `contracts/` row), "`season/SeasonVaultV2.sol` (the ranked season: …)": add
  `season/SeasonVaultV3.sol` (the live vault: the one-transaction ticket).

## Reference

| Script | What it does |
| --- | --- |
| `season2-close.mjs --instance public` | confirms, settles, counts, finalizes and pays an ended V2 season |
| `season3-run.mjs --instance public --step gate` | read-only: is V2 Season 0 finalized and every paid rank paid? |
| `season3-run.mjs --instance public --step verify --reserve 200` | read-only: the V3 vault against V2, every parameter side by side |
| `season3-deploy.mjs --instance public --genesis ...` | (done 12 Dec) deploys the public V3; record `tools/e2e/deployments/sepolia-season3.json` |
| `season3-run.mjs --instance public --step treasury --reserve 200` | (done 12 Dec) funds the reserve; a sponsor needs an open season |
| `season3-deploy.mjs --instance public --publish --i-know-season-0-is-paid` | writes the five keys and removes the two limit keys in `deployments/sepolia.json`; refuses unless V2 Season 0 is closed and paid on chain |
| `season3-confirm.mjs --instance public` | confirms pending deposits of the open V3 season |
| `season3-close.mjs --instance public` | closes an ended V3 season and checks the payouts against the contract's own `prizeList` |

The whole path was rehearsed on Sepolia on 12 Dec 2026 with `--instance rehearsal` (its own vault and record, and
`--publish-to` into a copy of the file; `docs/measurements/season3-rehearsal-sepolia.md`).

### V2 after the switch

V2 is a perpetual vault: its later seasons open on chain on their own. The site stopped selling them after
Season 0 (the limit keys), and after the publish it no longer shows V2 except Season 0's final table. A ticket bought
on V2 directly (not through the site) stays on V2: close that season with
`node season2-close.mjs --instance public --season <n>`.

### Going back

Restore the previous file from git and push:

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago
git log --oneline -3 -- deployments/sepolia.json
git checkout <the commit before the switch> -- deployments/sepolia.json
git commit -m "Ranked back on SeasonVaultV2" deployments/sepolia.json
git push origin main
```

That file still has the limit keys, so the site shows V2 with no ticket for its later seasons and the "Season 1
opens" headline; to sell V2 tickets again, also remove `seasonLastIndex` and `seasonNextOpensAt`. The V3 vault keeps
running on chain; tickets already bought there stay there and can be closed and paid by anyone
(`season3-confirm.mjs`, `season3-close.mjs`). Going forward again is the same `--publish`.

### Later seasons (after the switch)

```powershell
cd C:\Users\Buğra\Desktop\projeler\imago\tools\e2e
node season3-close.mjs --instance public
```

Closes the earliest ended V3 season with tickets (empty seasons are skipped), then verifies the pool, every
`PrizePaid` amount and the dust against the contract's own `prizeList`. The reserve releases 20 cUSDT into each
finalized season with a ranked ticket (200 cUSDT lasts ten such seasons).
