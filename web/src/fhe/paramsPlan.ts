// Pure decisions for the FHE public parameters (public key + CRS): where to load them from. No I/O here.
//
// Sources, best first:
// - "bundled": the same-origin copy shipped with the app (public/fhe/, written by scripts/fetch-fhe-params.mjs),
//   used ONLY when its ids are exactly the ones the relayer's keyurl announces right now;
// - "relayer": the URLs keyurl announces (Zama's bucket), downloaded by the app so the wait shows real progress;
// - "sdk": nothing supplied, the SDK downloads the parameters itself (used when keyurl cannot be read).
// Whatever is supplied, the SDK checks the bytes against the KMSGeneration contract on chain before encrypting.

export type Announced = {
  publicKey: { id: string; url: string };
  crs: { id: string; url: string };
};

export type ManifestEntry = { id: string; file: string; bytes: number; sha256: string };

export type Manifest = {
  relayerUrl: string;
  publicKey: ManifestEntry;
  crs: ManifestEntry & { capacity: number };
};

/** One file to download: where, the id it carries, and (for the bundled copy) its expected size and hash. */
export type ParamFile = { id: string; url: string; bytes?: number; sha256?: string };

export type Plan =
  | { source: "bundled"; publicKey: ParamFile; crs: ParamFile }
  | { source: "relayer"; reason: string; publicKey: ParamFile; crs: ParamFile }
  | { source: "sdk"; reason: string };

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Reads `<relayer>/v2/keyurl` the way the SDK does (first key, 2048-capacity CRS). Null when the shape is unexpected. */
export function parseKeyUrl(json: unknown): Announced | null {
  const r = (json as { response?: Record<string, unknown> } | null)?.response as
    | { fheKeyInfo?: { fhePublicKey?: { dataId?: unknown; urls?: unknown[] } }[]; crs?: Record<string, { dataId?: unknown; urls?: unknown[] }> }
    | undefined;
  const pk = r?.fheKeyInfo?.[0]?.fhePublicKey;
  const crs = r?.crs?.["2048"];
  const pkUrl = pk?.urls?.[0];
  const crsUrl = crs?.urls?.[0];
  if (!pk || !crs || !isStr(pkUrl) || !isStr(crsUrl)) return null;
  if (pk.dataId === undefined || crs.dataId === undefined) return null;
  const pkId = String(pk.dataId);
  const crsId = String(crs.dataId);
  if (!pkId || !crsId) return null;
  return { publicKey: { id: pkId, url: pkUrl }, crs: { id: crsId, url: crsUrl } };
}

function entry(v: unknown): ManifestEntry | null {
  const e = v as Partial<ManifestEntry> | null;
  if (!e || !isStr(e.id) || !isStr(e.file) || !isStr(e.sha256) || typeof e.bytes !== "number" || e.bytes <= 0) return null;
  if (e.file.includes("/") || e.file.includes("\\") || e.file.includes("..")) return null;
  return { id: e.id, file: e.file, bytes: e.bytes, sha256: e.sha256.toLowerCase() };
}

/** Validates public/fhe/manifest.json. Null when anything is missing or odd. */
export function parseManifest(json: unknown): Manifest | null {
  const m = json as { relayerUrl?: unknown; publicKey?: unknown; crs?: { capacity?: unknown } } | null;
  if (!m || !isStr(m.relayerUrl)) return null;
  const publicKey = entry(m.publicKey);
  const crs = entry(m.crs);
  if (!publicKey || !crs || m.crs?.capacity !== 2048) return null;
  return { relayerUrl: m.relayerUrl, publicKey, crs: { ...crs, capacity: 2048 } };
}

const trimSlash = (u: string) => u.replace(/\/+$/, "");

/**
 * Picks the source. The bundled copy is used only when keyurl was read AND both ids match it exactly: a key
 * rotation (or an unreadable keyurl) never lets the app encrypt with parameters the relayer no longer announces.
 */
export function planParams(input: { announced: Announced | null; manifest: Manifest | null; relayerUrl: string; base?: string }): Plan {
  const { announced, manifest, relayerUrl } = input;
  const base = input.base ?? "/fhe/";
  if (!announced) return { source: "sdk", reason: "keyurl unavailable" };
  const fromRelayer = (reason: string): Plan => ({ source: "relayer", reason, publicKey: { ...announced.publicKey }, crs: { ...announced.crs } });
  if (!manifest) return fromRelayer("no bundled copy");
  if (trimSlash(manifest.relayerUrl) !== trimSlash(relayerUrl)) return fromRelayer("bundled copy is for another relayer");
  if (manifest.publicKey.id !== announced.publicKey.id || manifest.crs.id !== announced.crs.id) return fromRelayer("key rotated");
  return {
    source: "bundled",
    publicKey: { id: announced.publicKey.id, url: base + manifest.publicKey.file, bytes: manifest.publicKey.bytes, sha256: manifest.publicKey.sha256 },
    crs: { id: announced.crs.id, url: base + manifest.crs.file, bytes: manifest.crs.bytes, sha256: manifest.crs.sha256 },
  };
}

/** After a source failed: bundled -> the relayer's URLs; relayer -> the SDK's own download. */
export function fallbackAfter(plan: Plan, announced: Announced | null, reason: string): Plan {
  if (plan.source === "bundled" && announced) return { source: "relayer", reason, publicKey: { ...announced.publicKey }, crs: { ...announced.crs } };
  return { source: "sdk", reason };
}

/** A downloaded file is usable when it has the recorded size and hash (when they are known) and is not empty. */
export function bytesMatch(file: ParamFile, got: { bytes: number; sha256?: string }): boolean {
  if (got.bytes <= 0) return false;
  if (file.bytes !== undefined && got.bytes !== file.bytes) return false;
  if (file.sha256 !== undefined && got.sha256?.toLowerCase() !== file.sha256.toLowerCase()) return false;
  return true;
}
