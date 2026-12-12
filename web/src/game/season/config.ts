// The season contracts of this build: from deployments/sepolia.json (optional fields seasonVault, seasonFaucet,
// seasonToken, seasonDeployBlock; seasonVaultKind "call" for a SeasonVaultV3; seasonEarlierVaults after a switch;
// seasonLastIndex / seasonNextOpensAt: the last season of this vault players may enter, and when the next one opens).
// Without them SEASON is null and the app shows no season at all (the village keeps its "coming next" Ranked gate).
// DEV builds only: `?season=trial` points the app at the V2 trial instance for this tab, `?season=trial3` at the V3
// trial instance (one-transaction ticket, with the V2 trial vault as its earlier vault); kept in sessionStorage across
// navigation; `?season=off` forgets it. With a trial picked, `&seasonLast=<index>` gives it an entry limit and
// `&seasonOpens=<unix seconds | +seconds from now>` the next season's opening (as the two keys would; `seasonLast=off`
// removes both). In a production build none of this exists (the DEV branches fold away).
import { deployment } from "virtual:imago-deployment";
import { seasonConfigFrom, trialConfig, type SeasonConfig } from "./model";
import { TRIAL_SEASON } from "./trial";
import { TRIAL3_SEASON } from "./trial3";

const OVERRIDE_KEY = "imago:season-override";
const LIMIT_KEY = "imago:season-override-limit";

/** DEV only: the trial instance this tab asked for (with its entry limit, if one was given), or null. */
const devTrial: () => Omit<SeasonConfig, "trial"> | null = import.meta.env.DEV
  ? () => {
      if (typeof window === "undefined") return null;
      let pick: string | null = null;
      let limit: { lastIndex?: number; nextOpensAt?: number } = {};
      try {
        const qs = new URLSearchParams(window.location.search);
        const q = qs.get("season");
        if (q === "trial" || q === "trial3") sessionStorage.setItem(OVERRIDE_KEY, q);
        if (q === "off") {
          sessionStorage.removeItem(OVERRIDE_KEY);
          sessionStorage.removeItem(LIMIT_KEY);
        }
        const last = qs.get("seasonLast");
        const opens = qs.get("seasonOpens");
        if (last === "off") sessionStorage.removeItem(LIMIT_KEY);
        else if (last !== null) {
          const at = opens === null ? undefined : opens.startsWith("+") ? Math.floor(Date.now() / 1000) + Number(opens.slice(1)) : Number(opens);
          sessionStorage.setItem(LIMIT_KEY, JSON.stringify({ lastIndex: Number(last), nextOpensAt: at }));
        }
        pick = sessionStorage.getItem(OVERRIDE_KEY);
        limit = JSON.parse(sessionStorage.getItem(LIMIT_KEY) ?? "{}");
      } catch {
        return null;
      }
      if (pick === "trial") return trialConfig(TRIAL_SEASON, limit);
      if (pick === "trial3") return trialConfig(TRIAL3_SEASON, { kind: "call", earlier: [{ vault: TRIAL_SEASON.vault, deployBlock: TRIAL_SEASON.deployBlock }], ...limit });
      return null;
    }
  : () => null;

const trial = devTrial();
export const SEASON: SeasonConfig | null = seasonConfigFrom(deployment, trial ? "trial" : null, trial);
