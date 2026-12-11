// The season contracts of this build: from deployments/sepolia.json (optional fields seasonVault, seasonFaucet,
// seasonToken, seasonDeployBlock). Without them SEASON is null and the app shows no season at all (the village keeps
// its "coming next" Ranked gate). DEV builds only: `?season=trial` points the app at the trial instance for this tab
// (kept in sessionStorage across navigation), `?season=off` forgets it.
import { deployment } from "virtual:imago-deployment";
import { seasonConfigFrom, trialConfig, type SeasonConfig } from "./model";
import { TRIAL_SEASON } from "./trial";

const OVERRIDE_KEY = "imago:season-override";

function devOverride(): string | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  try {
    const q = new URLSearchParams(window.location.search).get("season");
    if (q === "trial") sessionStorage.setItem(OVERRIDE_KEY, "trial");
    if (q === "off") sessionStorage.removeItem(OVERRIDE_KEY);
    return sessionStorage.getItem(OVERRIDE_KEY);
  } catch {
    return null;
  }
}

export const SEASON: SeasonConfig | null = seasonConfigFrom(deployment, devOverride(), import.meta.env.DEV ? trialConfig(TRIAL_SEASON) : null);
