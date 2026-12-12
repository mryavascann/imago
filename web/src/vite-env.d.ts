/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RPC_URLS?: string;
  readonly VITE_RELAYER_URL?: string;
  readonly VITE_PROBE_ADDRESS?: string;
  readonly VITE_ISOLATION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Build-time copy of repo-root deployments/sepolia.json (see imagoDeployment in vite.config.ts). */
declare module "virtual:imago-deployment" {
  export const deployment: {
    chainId: number;
    game: string;
    battleLib: string;
    careerLib?: string;
    exitLib?: string;
    deployBlock: number;
    deployedAt?: string;
    commit?: string;
    seasonVault?: string;
    seasonFaucet?: string;
    seasonToken?: string;
    seasonDeployBlock?: number;
    seasonVaultKind?: string;
    seasonNumberOffset?: number;
    seasonEarlier?: unknown;
    seasonLastIndex?: number;
    seasonNextOpensAt?: number;
  } | null;
  export const deploymentError: string | null;
}
