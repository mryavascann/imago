// Loads the network's FHE public parameters (public key + CRS) for the first encryption, with real progress.
//
// The SDK (`@zama-fhe/sdk` 4.0.0-alpha.15) accepts pre-fetched parameters through the documented relayer option
// `web({ fheEncryptionKey })` ("A pre-fetched FHE public encryption key. Supply it to skip the key fetch",
// RelayerOptions in dist/esm/types-*.d.ts). It then checks them against the KMSGeneration contract on chain (ids and
// SHAKE256 digests, @fhevm/sdk core/key/verifyFheEncryptionKeyBytes-p.ts) before any encryption.
//
// Here: read keyurl (small JSON) and our manifest together, pick a source (paramsPlan.ts: the same-origin copy only
// when its ids equal what keyurl announces now), download with progress, check size + SHA-256, and hand the bytes
// to the SDK. On any failure: the relayer's URLs, then the SDK's own download. Nothing is cached by hand: the
// same-origin files have content-hashed names and long-lived cache headers, so the browser keeps them.
import { RELAYER_URL, SEPOLIA_CHAIN_ID } from "../config";
import { createStore } from "../lib/store";
import { describeError, now } from "../lib/time";
import { bytesMatch, fallbackAfter, parseKeyUrl, parseManifest, planParams, type Announced, type ParamFile, type Plan } from "./paramsPlan";

/** The shape of `@fhevm/sdk`'s FheEncryptionKeyBytes (passed as `fheEncryptionKey`). */
export type FheKeyBytes = {
  readonly publicKeyBytes: { readonly id: string; readonly bytes: Uint8Array };
  readonly crsBytes: { readonly id: string; readonly capacity: number; readonly bytes: Uint8Array };
  readonly metadata: { readonly relayerUrl: string; readonly chainId: number };
};

export type FheParamsState = {
  phase: "idle" | "checking" | "downloading" | "checked" | "sdk";
  /** Where the bytes come from: our own origin, the relayer's bucket, or the SDK's own download (no progress then). */
  source?: Plan["source"];
  loaded: number;
  total: number;
  /** Why the last source was left (shown in diagnostics only). */
  note?: string;
  ms?: number;
};

export const fheParams = createStore<FheParamsState>({ phase: "idle", loaded: 0, total: 0 });

const BASE = "/fhe/";

async function fetchJson(url: string, ms: number): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** Downloads one file into a buffer, reporting each chunk. */
async function download(file: ParamFile, onBytes: (n: number, total: number | null) => void): Promise<Uint8Array> {
  const res = await fetch(file.url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${file.url}`);
  const header = Number(res.headers.get("content-length") ?? "");
  const total = file.bytes ?? (Number.isFinite(header) && header > 0 ? header : null);
  onBytes(0, total);
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    onBytes(all.length, total);
    return all;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    onBytes(value.length, null);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function loadPlan(plan: Exclude<Plan, { source: "sdk" }>): Promise<FheKeyBytes> {
  const totals = new Map<string, number>();
  let loaded = 0;
  let last = 0;
  const report = (force = false) => {
    const t = now();
    if (!force && t - last < 120) return;
    last = t;
    const total = [...totals.values()].reduce((a, b) => a + b, 0);
    fheParams.set((s) => ({ ...s, phase: "downloading", source: plan.source, loaded, total: Math.max(total, loaded) }));
  };
  const one = async (file: ParamFile) => {
    const bytes = await download(file, (n, total) => {
      if (total !== null) totals.set(file.url, total);
      loaded += n;
      report();
    });
    const sha = file.sha256 ? await sha256Hex(bytes) : undefined;
    if (!bytesMatch(file, { bytes: bytes.length, sha256: sha ?? file.sha256 })) throw new Error(`${file.url}: size or hash differs from the manifest`);
    return bytes;
  };
  const [pk, crs] = await Promise.all([one(plan.publicKey), one(plan.crs)]);
  report(true);
  return Object.freeze({
    publicKeyBytes: Object.freeze({ id: plan.publicKey.id, bytes: pk }),
    crsBytes: Object.freeze({ id: plan.crs.id, capacity: 2048, bytes: crs }),
    // must name the relayer the SDK client uses, character for character (checked by the SDK)
    metadata: Object.freeze({ relayerUrl: RELAYER_URL, chainId: SEPOLIA_CHAIN_ID }),
  });
}

let started: Promise<FheKeyBytes | undefined> | null = null;

/**
 * The parameters to give the SDK, or undefined to let the SDK download them itself. Starts once; safe to call often.
 * Never rejects.
 */
export function loadFheParams(): Promise<FheKeyBytes | undefined> {
  if (!started) started = run();
  return started;
}

async function run(): Promise<FheKeyBytes | undefined> {
  const t0 = now();
  fheParams.set((s) => ({ ...s, phase: "checking" }));
  const keyurl = `${RELAYER_URL.replace(/\/+$/, "")}/v2/keyurl`;
  const [announcedRes, manifestRes] = await Promise.allSettled([fetchJson(keyurl, 15_000), fetchJson(`${BASE}manifest.json`, 15_000)]);
  const announced: Announced | null = announcedRes.status === "fulfilled" ? parseKeyUrl(announcedRes.value) : null;
  const manifest = manifestRes.status === "fulfilled" ? parseManifest(manifestRes.value) : null;
  let plan = planParams({ announced, manifest, relayerUrl: RELAYER_URL, base: BASE });
  if (plan.source === "relayer") fheParams.set((s) => ({ ...s, note: plan.source === "relayer" ? plan.reason : undefined }));
  while (plan.source !== "sdk") {
    try {
      const key = await loadPlan(plan);
      fheParams.set((s) => ({ ...s, phase: "checked", source: plan.source, ms: Math.round(now() - t0) }));
      return key;
    } catch (err) {
      console.warn(`[fhe] parameters from ${plan.source} failed:`, describeError(err));
      plan = fallbackAfter(plan, announced, describeError(err));
      fheParams.set((s) => ({ ...s, loaded: 0, total: 0, note: plan.source === "sdk" ? plan.reason : s.note }));
    }
  }
  fheParams.set((s) => ({ ...s, phase: "sdk", source: "sdk", note: plan.source === "sdk" ? plan.reason : undefined }));
  return undefined;
}

/** "1.2 MB" style size for progress lines. */
export function formatMb(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(bytes >= 10_000_000 ? 0 : 1)} MB`;
}
