// The deployed game contract, from repo-root deployments/sepolia.json (copied in at build time, see vite.config.ts).
import { deployment, deploymentError } from "virtual:imago-deployment";
import { SEPOLIA_CHAIN_ID } from "../config";
import type { Hex } from "./types";

export type Deployment = {
  chainId: number;
  game: Hex;
  battleLib: Hex;
  careerLib?: Hex;
  exitLib?: Hex;
  deployBlock: number;
  deployedAt?: string;
  commit?: string;
  /** Ranked seasons (optional; without `seasonVault` the app shows no season). See game/season/config.ts. */
  seasonVault?: Hex;
  seasonFaucet?: Hex;
  seasonToken?: Hex;
  seasonDeployBlock?: number;
};

function check(): { ok: true; value: Deployment } | { ok: false; error: string } {
  if (!deployment) return { ok: false, error: deploymentError ?? "deployments/sepolia.json is missing." };
  const { chainId, game, deployBlock } = deployment;
  if (chainId !== SEPOLIA_CHAIN_ID) return { ok: false, error: `deployments/sepolia.json is for chain ${chainId}, not Sepolia.` };
  if (typeof game !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(game)) return { ok: false, error: "deployments/sepolia.json has no valid game address." };
  if (typeof deployBlock !== "number" || deployBlock <= 0) return { ok: false, error: "deployments/sepolia.json has no deploy block." };
  return { ok: true, value: deployment as Deployment };
}

const checked = check();

/** Error text to show instead of the game when the deployment record is missing or broken. */
export const DEPLOYMENT_ERROR: string | null = checked.ok ? null : checked.error;

/** The deployment (only valid when DEPLOYMENT_ERROR is null; screens render the error otherwise). */
export const DEPLOYMENT: Deployment = checked.ok
  ? checked.value
  : { chainId: SEPOLIA_CHAIN_ID, game: "0x0000000000000000000000000000000000000000", battleLib: "0x0000000000000000000000000000000000000000", deployBlock: 0 };

export const GAME: Hex = DEPLOYMENT.game;
