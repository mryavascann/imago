// DEV ONLY (config.ts reads it only when import.meta.env.DEV, so a production build drops it; keep this file a plain
// literal with no code at module level, or the bundler keeps it): the trial instance of SeasonVaultV3 on Sepolia
// (tools/e2e/deployments/sepolia-season3-trial.json): the one-transaction ticket ("call"). Faucet and token are the
// live ones. `?season=trial3` points the app at it, with the second V2 trial vault (trial.ts) as its earlier vault.
export const TRIAL3_SEASON = {
  vault: "0x5cA8D980b5F25b14bed7952628b6581c06351dFD",
  faucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7",
  token: "0x4E7B06D78965594eB5EF5414c357ca21E1554491",
  deployBlock: 12321811,
};
