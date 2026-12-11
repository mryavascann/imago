// DEV ONLY (config.ts reads it only when import.meta.env.DEV, so a production build drops it; keep this file a plain
// literal with no code at module level, or the bundler keeps it): the trial instance of SeasonVaultV2 on Sepolia
// (tools/e2e/deployments/sepolia-season2-trial.json). Faucet and token are the v1 trial's.
// While `vault` is empty `?season=trial` does nothing.
export const TRIAL_SEASON = {
  vault: "0xd05b13Cb04e1167f7bd97C343888804343bB3e48",
  faucet: "0xA128203A581D1497c40bC6dD286cf8e3cF7cBaE7",
  token: "0x4E7B06D78965594eB5EF5414c357ca21E1554491",
  deployBlock: 12315577,
};
