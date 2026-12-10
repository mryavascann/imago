// DEV ONLY (config.ts passes it only when import.meta.env.DEV, so a production build drops it): the trial instance of
// the season contracts on Sepolia, 25-minute seasons (tools/e2e/deployments/sepolia-season-trial.json).
export const TRIAL_SEASON = {
  vault: "0x8f902059d5759453F54Dd56D39922948FbA181F6",
  faucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7",
  token: "0x4E7B06D78965594eB5EF5414c357ca21E1554491",
  deployBlock: 12311317,
} as const;
