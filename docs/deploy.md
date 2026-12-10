# Deploying the web app (Vercel)

Everything Vercel needs is in [`vercel.json`](../vercel.json) at the repository root; no setting has to be typed in the dashboard.

| What | Where it comes from |
|---|---|
| Framework | `"framework": null` (Other) |
| Node.js | 24.x, from `engines.node` in the root `package.json` (it overrides the project setting) |
| pnpm | 11.22.0, run with `npx --yes pnpm@11.22.0` (the version in `packageManager`; no Corepack variable needed) |
| Install | `pnpm install --frozen-lockfile --filter @imago/web...`: the web app and `@imago/rules` only (no Hardhat) |
| Build | `pnpm --filter @imago/web build`: typecheck, Vite build, `assets/` copied to `web/dist/art/`, contract addresses read from `deployments/sepolia.json` |
| Output | `web/dist` |
| Routes | every path except `/art/*`, `/assets/*`, `/licenses/*` falls back to `index.html` (`/watch`, `/card/36`, `/how-to-play`, `/dev/diagnostics`, ...) |
| Headers | `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on every response (multi-threaded encryption needs them); `Cache-Control: public, max-age=31536000, immutable` on the hashed files in `/assets/` |

## First deploy

1. On vercel.com: **Add New… → Project**, import the GitHub repository.
2. Leave **Root Directory** at the repository root and **Framework Preset** as detected (Other). Leave Build, Output and Install commands empty: `vercel.json` sets them.
3. No environment variables are needed: the contract addresses are compiled in from `deployments/sepolia.json`, and every `VITE_*` value has a public default (`web/src/config.ts`). Values given to the browser are public in any case.
4. Click **Deploy**.

## Redeploy

Every push to the production branch deploys again. To rebuild without a new commit: **Deployments → … → Redeploy**.

## Check the live site

```sh
curl -sI https://imago-omega-two.vercel.app/watch
```

The answer must be `200` with both `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Then open `https://imago-omega-two.vercel.app/dev/diagnostics`: `crossOriginIsolated` must read `true`, and `https://imago-omega-two.vercel.app/watch` must show a career "6/6 verified".
