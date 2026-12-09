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
