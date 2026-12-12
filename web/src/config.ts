// Public frontend configuration. Everything here ships to the browser: only RPC URLs and contract addresses.
// Defaults are committed; each value can be overridden with a VITE_* variable at build time.

const env = import.meta.env;

const list = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_CHAIN_ID_HEX = "0xaa36a7";

/** Public keyless Sepolia RPCs, tried in order. Reads never go through the wallet. */
export const RPC_URLS: readonly string[] = list(env.VITE_RPC_URLS).length
  ? list(env.VITE_RPC_URLS)
  : [
      "https://ethereum-sepolia-rpc.publicnode.com",
      "https://1rpc.io/sepolia",
      "https://sepolia.gateway.tenderly.co",
    ];

function devLogRpcs(): string[] | null {
  if (typeof window === "undefined") return null;
  const key = "imago:logrpc-override";
  try {
    const q = new URLSearchParams(window.location.search).get("logrpc");
    if (q === "off") sessionStorage.removeItem(key);
    else if (q && list(q).length) sessionStorage.setItem(key, q);
    const v = list(sessionStorage.getItem(key) ?? undefined);
    return v.length ? v : null;
  } catch {
    return null;
  }
}

/**
 * Public keyless Sepolia RPCs asked for event logs, in order (chain/logRead.ts). The first serves the whole history in
 * one request; the next two serve it in windows (10,000 and 500 blocks); the read RPCs come last (the first of them
 * prunes logs older than ~10,000 blocks, which still covers a game played in the last day).
 */
export const LOG_RPC_URLS: readonly string[] = [
  ...new Set(
    // DEV builds only: `?logrpc=<url,url>` replaces the list for this tab (kept in sessionStorage), `?logrpc=off`
    // forgets it; e.g. the pruning node alone, to see the site's saved copy of the events at work
    (import.meta.env.DEV ? devLogRpcs() : null) ??
    (list(env.VITE_LOG_RPC_URLS).length
      ? list(env.VITE_LOG_RPC_URLS)
      : ["https://sepolia.gateway.tenderly.co", "https://11155111.rpc.thirdweb.com", "https://rpc.sentio.xyz/sepolia", ...RPC_URLS]),
  ),
];

export const RELAYER_URL: string = env.VITE_RELAYER_URL || "https://relayer.testnet.zama.org";

/** Deployed `Probe` test contract (contracts/contracts/Probe.sol). */
export const PROBE_ADDRESS: `0x${string}` = (env.VITE_PROBE_ADDRESS ||
  "0x4Ec34729606399012eD057Ccee29C1Ad03761245") as `0x${string}`;

export const EXPLORER_URL = "https://sepolia.etherscan.io";
export const FAUCET_URL = "https://cloud.google.com/application/web3/faucet/ethereum/sepolia";

/** "off" when the dev/preview server was started with VITE_ISOLATION=off (COOP/COEP headers not sent). */
export const ISOLATION_FLAG: "on" | "off" = (env.VITE_ISOLATION ?? "on").toLowerCase() === "off" ? "off" : "on";

/** Base URL of the art folder (repo-root `assets/`, see vite.config.ts). */
export const ART_BASE = "/art";

export const txUrl = (hash: string) => `${EXPLORER_URL}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER_URL}/address/${address}`;

/**
 * Public decryption requests: the Sepolia relayer never answers a request of more than 50 handles, so lists are
 * split; each request gets its own timeout (then the retry policy tries again).
 */
export const PUBLIC_DECRYPT = {
  maxHandles: 50,
  requestTimeoutMs: 45_000,
} as const;

/**
 * A decryption request that has not answered after this long gets another one beside it (see fhe/firstAnswer.ts).
 * A healthy fresh battle needs 11-16 s after its receipt (12 Dec 2026: 9 battles, up to 15.6 s), so this only fires
 * when something is wrong.
 */
export const DECRYPT_REPEAT_MS = 18_000;

/** Decryption retry policy (see fhe/retry.ts). */
export const DECRYPT_RETRY = {
  /** Give up after this long, measured from the first attempt. */
  timeoutMs: 90_000,
  /** Poll interval for the first 15 s, then the slower one. Never exponential. */
  fastIntervalMs: 1_000,
  fastPhaseMs: 15_000,
  slowIntervalMs: 1_500,
} as const;
