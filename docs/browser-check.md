# Browser check: `/dev/pipeline` with a real wallet

This check runs the full confidential pipeline from a browser against the deployed `Probe` contract on Sepolia
(`0x4Ec34729606399012eD057Ccee29C1Ad03761245`) and answers one open question: do the cross-origin isolation headers
(`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`) get in the way of wallet
popups? Run it once with isolation **on** and once with isolation **off**, with MetaMask and (if available) Rabby.

What was already verified without a wallet (Chromium, 16 logical cores): the app loads with no console errors,
`crossOriginIsolated === true` with the headers on (TFHE thread pool of 16), `false` with them off (single thread),
and the SDK encrypts four `euint8` values for the Probe address in both modes. Signing could not be tested.

## You need

- Node 22+ and pnpm 11 (the repo's `packageManager`).
- A browser profile with MetaMask or Rabby, an account on **Sepolia** with a little Sepolia ETH (two transactions:
  `play` about 1.5 M gas, `settle` about 0.5 M gas, measured on Sepolia). Faucet: https://cloud.google.com/application/web3/faucet/ethereum/sepolia
- A Sepolia account you do not mind using for tests.

## Run 1: isolation on (default)

```bash
cd "C:\Users\Buğra\Desktop\projeler\imago"
pnpm install
pnpm --filter @imago/web dev
```

1. Open http://localhost:5173/dev/diagnostics. Note `crossOriginIsolated` (expect `true`) and `Thread mode`.
   Click **Encrypt 4 values** twice and note both times.
2. Click **Connect wallet** in the header. The list shows the wallets found through EIP-6963 (e.g. "MetaMask",
   "Rabby Wallet"). Pick one and approve the connection.
   - Note whether the wallet popup opened normally, and whether the page still shows the account afterwards.
3. If the badge says **Wrong network**, click it and approve the switch (or the "add network" prompt).
4. Open http://localhost:5173/dev/pipeline. Pick four numbers and click **Encrypt and play**.
   - The status bar goes `Encrypting → Awaiting signature`. Approve the transaction in the wallet (signature 1).
   - `Sent` shows an Etherscan link; `Confirmed` follows after about 12 s.
   - `Decrypting`: the first time per account the wallet asks for one **gasless permit signature** (EIP-712,
     signature 2). Approve it. `hit` (public) and `mine` (private) appear.
5. **Mid-flow reload test:** start a second run later (step 8) and reload the page (F5) right after approving the
   transaction, while the bar shows `Sent`. After the reload the run must continue by itself to `Done`.
6. Click **Settle on-chain** and approve (signature 3). The settle bar ends at `Done` and the line
   "On-chain: settled = true, hit = …" appears; `hit` must equal the public value above.
7. Click **Try to decrypt the sealed value**. Expected: a green line "Not entitled: nobody, not even the player,
   can decrypt this value." (no wallet prompt is expected; if one appears, note it).
8. Click **Copy timings as JSON** and save the result as `run1-<wallet>.json`. Optionally click
   **Start a new run** to do the reload test from step 5.

## Run 2: isolation off

Stop the dev server (Ctrl+C), then:

```bash
cd "C:\Users\Buğra\Desktop\projeler\imago\web"
# Git Bash:
VITE_ISOLATION=off pnpm dev
# PowerShell instead:
# $env:VITE_ISOLATION = "off"; pnpm dev
```

Repeat steps 1-8 (diagnostics must now show `crossOriginIsolated false`, single thread). Save `run2-<wallet>.json`.

Optional: the production build behaves like the deployed site (`pnpm --filter @imago/web build`, then
`pnpm --filter @imago/web preview` and open http://localhost:4173/dev/pipeline).

## What to report back

For each run (wallet × isolation on/off):

1. Wallet name and version, browser and version, OS.
2. Diagnostics: `crossOriginIsolated`, thread mode line, the two encryption times.
3. Did every wallet popup open and return normally (connect, network switch, transaction, permit signature)?
   If anything hung, closed itself, or the page lost the wallet: which step, and what the console says
   (F12 → Console, copy any red lines).
4. The copied timings JSON.
5. Did the mid-flow reload resume to `Done` without a second transaction?
6. The sealed-value outcome text.
7. Anything that looked wrong or confusing, with a screenshot.

To start clean between runs, click **Clear this run** on `/dev/pipeline`. The decryption permit is kept in the
browser's IndexedDB, so the permit signature is asked only on the first run per account and browser profile.

## Results

| date | wallet | isolation headers | runs | outcome |
|---|---|---|---|---|
| 2026-12-09 | MetaMask (browser extension) | on (`crossOriginIsolated = true`) | 3 full runs, different inputs | all six steps completed: wallet popup, `play` signature, permit signature, both decryptions, `settle`, and the sealed value refused as expected |
