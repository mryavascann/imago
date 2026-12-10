#!/usr/bin/env node
// Keeps a same-origin copy of the network's FHE public parameters (public key + CRS) in web/public/fhe/.
//
// The SDK otherwise downloads them on the first encryption from the relayer's bucket, which can be very slow on some
// routes (a 4.5 MB CRS at a few KB/s). Serving the same public bytes from our own origin makes the first encryption
// fast. They are public data, announced by `<relayer>/v2/keyurl`.
//
// What it does (run before every build, and by hand with `pnpm --filter @imago/web fhe-params`):
// 1. reads `<relayer>/v2/keyurl` (the ids and URLs the relayer announces now);
// 2. if the committed copy (manifest.json + files) already has those ids and its files are intact: nothing to do;
// 3. otherwise downloads both objects, checks their size, writes them under content-hashed names and rewrites
//    manifest.json, then removes the files it no longer lists.
// It never fails the build: on any error the committed copy stays as it is. At runtime the app compares the
// manifest ids with keyurl again and uses the copy only when they match (see src/fhe/params.ts), and the SDK then
// checks the bytes against the KMSGeneration contract on chain.
//
// Options: --strict (exit 1 on failure), --check (report only, never download).
// Env: VITE_RELAYER_URL (default https://relayer.testnet.zama.org), FHE_PARAMS_TIMEOUT_MS (per download, default 240000),
//      FHE_PARAMS_SKIP=1 (do nothing).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "public", "fhe");
const MANIFEST = join(OUT_DIR, "manifest.json");
const RELAYER = (process.env.VITE_RELAYER_URL || "https://relayer.testnet.zama.org").replace(/\/+$/, "");
const DOWNLOAD_TIMEOUT_MS = Number(process.env.FHE_PARAMS_TIMEOUT_MS || 240_000);
const strict = process.argv.includes("--strict");
const checkOnly = process.argv.includes("--check");

const log = (msg) => console.log(`[fhe-params] ${msg}`);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fetchWithTimeout(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error(`timed out after ${Math.round(ms / 1000)} s`)), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return new Uint8Array(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

/** The current key and CRS as announced by the relayer (same fields the SDK reads). */
async function readKeyUrl() {
  const raw = await fetchWithTimeout(`${RELAYER}/v2/keyurl`, 20_000);
  const json = JSON.parse(new TextDecoder().decode(raw));
  const info = json?.response?.fheKeyInfo?.[0]?.fhePublicKey;
  const crs = json?.response?.crs?.["2048"];
  if (!info?.dataId || !info?.urls?.[0] || !crs?.dataId || !crs?.urls?.[0]) throw new Error("unexpected keyurl response");
  return { publicKey: { id: String(info.dataId), url: info.urls[0] }, crs: { id: String(crs.dataId), url: crs.urls[0] } };
}

function readManifest() {
  if (!existsSync(MANIFEST)) return null;
  try {
    return JSON.parse(readFileSync(MANIFEST, "utf8"));
  } catch {
    return null;
  }
}

/** The committed file is present and has the recorded size and hash. */
function intact(entry) {
  if (!entry?.file) return false;
  const file = join(OUT_DIR, entry.file);
  if (!existsSync(file)) return false;
  const bytes = readFileSync(file);
  return bytes.length === entry.bytes && sha256(bytes) === entry.sha256;
}

async function download(kind, source) {
  const t0 = Date.now();
  const bytes = await fetchWithTimeout(source.url, DOWNLOAD_TIMEOUT_MS);
  if (bytes.length === 0) throw new Error(`${kind}: empty download`);
  const hash = sha256(bytes);
  const file = `${kind}-${hash.slice(0, 16)}.bin`;
  writeFileSync(join(OUT_DIR, `${file}.tmp`), bytes);
  log(`${kind}: ${bytes.length} bytes in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { id: source.id, sourceUrl: source.url, file, bytes: bytes.length, sha256: hash };
}

async function main() {
  if (process.env.FHE_PARAMS_SKIP === "1") return log("skipped (FHE_PARAMS_SKIP=1)");
  const current = readManifest();
  const announced = await readKeyUrl();
  const same =
    current &&
    current.relayerUrl === RELAYER &&
    current.publicKey?.id === announced.publicKey.id &&
    current.crs?.id === announced.crs.id &&
    intact(current.publicKey) &&
    intact(current.crs);
  if (same) return log(`up to date (key ${short(announced.publicKey.id)}, CRS ${short(announced.crs.id)})`);
  if (checkOnly) {
    log("the committed copy does not match what the relayer announces now: run without --check to refresh it");
    if (strict) process.exitCode = 1;
    return;
  }

  log(`refreshing from ${RELAYER} (key ${short(announced.publicKey.id)}, CRS ${short(announced.crs.id)})`);
  mkdirSync(OUT_DIR, { recursive: true });
  const [publicKey, crs] = await Promise.all([download("publicKey", announced.publicKey), download("crs2048", announced.crs)]);
  for (const e of [publicKey, crs]) renameSync(join(OUT_DIR, `${e.file}.tmp`), join(OUT_DIR, e.file));
  const manifest = {
    note: "Public FHE parameters of the network, copied from the relayer's keyurl by web/scripts/fetch-fhe-params.mjs.",
    relayerUrl: RELAYER,
    fetchedAt: new Date().toISOString(),
    publicKey,
    crs: { ...crs, capacity: 2048 },
  };
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
  for (const f of readdirSync(OUT_DIR)) {
    if (f.endsWith(".bin") && f !== publicKey.file && f !== crs.file) unlinkSync(join(OUT_DIR, f));
    if (f.endsWith(".tmp")) unlinkSync(join(OUT_DIR, f));
  }
  log(`wrote ${publicKey.file}, ${crs.file} and manifest.json`);
}

function short(id) {
  return id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}

main().catch((err) => {
  for (const f of existsSync(OUT_DIR) ? readdirSync(OUT_DIR) : []) if (f.endsWith(".tmp")) unlinkSync(join(OUT_DIR, f));
  log(`could not refresh (${err?.message ?? err}); keeping the committed copy${readManifest() ? "" : " (none: the app will use the relayer's download)"}`);
  if (strict) process.exitCode = 1;
});
