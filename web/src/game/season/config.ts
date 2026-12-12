// The season contracts of this build: from deployments/sepolia.json (optional fields seasonVault, seasonFaucet,
// seasonToken, seasonDeployBlock; seasonVaultKind "call" for a SeasonVaultV3; seasonEarlierVaults after a switch).
// Without them SEASON is null and the app shows no season at all (the village keeps its "coming next" Ranked gate).
// DEV builds only: `?season=trial` points the app at the V2 trial instance for this tab, `?season=trial3` at the V3
// trial instance (one-transaction ticket, with the V2 trial vault as its earlier vault); kept in sessionStorage across
// navigation; `?season=off` forgets it. In a production build none of this exists (the DEV branches fold away).
import { deployment } from "virtual:imago-deployment";
import { seasonConfigFrom, trialConfig, type SeasonConfig } from "./model";
import { TRIAL_SEASON } from "./trial";
import { TRIAL3_SEASON } from "./trial3";

const OVERRIDE_KEY = "imago:season-override";

/** DEV only: the trial instance this tab asked for, or null. */
const devTrial: () => Omit<SeasonConfig, "trial"> | null = import.meta.env.DEV
  ? () => {
      if (typeof window === "undefined") return null;
      let pick: string | null = null;
      try {
        const q = new URLSearchParams(window.location.search).get("season");
        if (q === "trial" || q === "trial3") sessionStorage.setItem(OVERRIDE_KEY, q);
        if (q === "off") sessionStorage.removeItem(OVERRIDE_KEY);
        pick = sessionStorage.getItem(OVERRIDE_KEY);
      } catch {
        return null;
      }
      if (pick === "trial") return trialConfig(TRIAL_SEASON);
      if (pick === "trial3") return trialConfig(TRIAL3_SEASON, { kind: "call", earlier: [{ vault: TRIAL_SEASON.vault, deployBlock: TRIAL_SEASON.deployBlock }] });
      return null;
    }
  : () => null;

const trial = devTrial();
export const SEASON: SeasonConfig | null = seasonConfigFrom(deployment, trial ? "trial" : null, trial);
