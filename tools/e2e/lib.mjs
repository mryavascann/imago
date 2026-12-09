// Shared helpers for the Sepolia end-to-end probe scripts.
// Secrets: the deployer key is read from the repo-root .env via process.loadEnvFile and is never logged or written.
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "..", "..");
export const ROOT_ENV = join(REPO_ROOT, ".env");
export const PROBE_ARTIFACT = join(REPO_ROOT, "contracts", "artifacts", "contracts", "Probe.sol", "Probe.json");
export const DEPLOYMENT_FILE = join(HERE, "deployments", "sepolia.json");
export const MEASUREMENTS_DIR = join(REPO_ROOT, "docs", "measurements");
export const SEPOLIA_CHAIN_ID = 11155111n;
export const EXPLORER = "https://sepolia.etherscan.io";

export const SDK_PACKAGES = {
  stable: { pkg: "zama-sdk-stable", npm: "@zama-fhe/sdk@3.9.2" },
  alpha: { pkg: "zama-sdk-alpha", npm: "@zama-fhe/sdk@4.0.0-alpha.15" },
};

const FALLBACK_RPCS = [
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://1rpc.io/sepolia",
  "https://sepolia.gateway.tenderly.co",
];

let envLoaded = false;
export function loadEnv() {
  if (envLoaded) return;
  if (existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV);
  envLoaded = true;
}

/** Returns the first RPC (env override first) that answers eth_chainId with Sepolia. */
export async function connectProvider() {
  loadEnv();
  const candidates = process.env.SEPOLIA_RPC_URL ? [process.env.SEPOLIA_RPC_URL, ...FALLBACK_RPCS] : FALLBACK_RPCS;
  const errors = [];
  for (const url of candidates) {
    const provider = new ethers.JsonRpcProvider(url, Number(SEPOLIA_CHAIN_ID), { staticNetwork: true });
    try {
      const net = await withTimeout(provider.send("eth_chainId", []), 10_000);
      if (BigInt(net) !== SEPOLIA_CHAIN_ID) throw new Error(`wrong chain ${net}`);
      return { provider, rpcUrl: url };
    } catch (err) {
      errors.push(`${url}: ${shortError(err)}`);
      provider.destroy();
    }
  }
  throw new Error(`No Sepolia RPC reachable:\n${errors.join("\n")}`);
}

/** Wallet for the deployer key. The key is held only inside the ethers Wallet object; never log it. */
export function deployerWallet(provider) {
  loadEnv();
  const pk = process.env.DEPLOYER_PRIVATE_KEY;
  if (!pk) throw new Error("DEPLOYER_PRIVATE_KEY missing from repo-root .env");
  const wallet = new ethers.Wallet(pk.startsWith("0x") ? pk : `0x${pk}`, provider);
  const expected = process.env.DEPLOYER_ADDRESS;
  if (expected && ethers.getAddress(expected) !== wallet.address) {
    throw new Error(`Key does not match DEPLOYER_ADDRESS (${expected})`);
  }
  return wallet;
}

/**
 * Wallet for another Sepolia-only test key in the repo-root .env (e.g. "PLAYER2_PRIVATE_KEY").
 * The key is held only inside the ethers Wallet object; never log it.
 */
export function envWallet(name, provider) {
  loadEnv();
  const pk = process.env[name];
  if (!pk) throw new Error(`${name} missing from repo-root .env (create it with contracts/scripts/new-wallet.mjs)`);
  return new ethers.Wallet(pk.startsWith("0x") ? pk : `0x${pk}`, provider);
}

/** Replaces every library placeholder of `artifact.bytecode` with the given addresses ({ "file": { "Lib": addr } }). */
export function linkBytecode(artifact, addresses) {
  let code = artifact.bytecode.slice(2);
  for (const [file, libs] of Object.entries(artifact.linkReferences ?? {})) {
    for (const [name, refs] of Object.entries(libs)) {
      const addr = addresses[file]?.[name];
      if (!addr) throw new Error(`no address for ${file}:${name}`);
      const bare = ethers.getAddress(addr).slice(2).toLowerCase();
      for (const { start, length } of refs) {
        if (length !== 20) throw new Error("unexpected link length");
        code = code.slice(0, start * 2) + bare + code.slice((start + length) * 2);
      }
    }
  }
  if (code.includes("__$")) throw new Error("unlinked placeholder left");
  return "0x" + code;
}

export function deployerAddress() {
  loadEnv();
  const a = process.env.DEPLOYER_ADDRESS;
  if (!a) throw new Error("DEPLOYER_ADDRESS missing from repo-root .env");
  return ethers.getAddress(a);
}

export function loadProbeArtifact() {
  const art = JSON.parse(readFileSync(PROBE_ARTIFACT, "utf8"));
  return { abi: art.abi, bytecode: art.bytecode };
}

export function loadDeployment() {
  if (!existsSync(DEPLOYMENT_FILE)) throw new Error(`No deployment at ${DEPLOYMENT_FILE}; run deploy-probe.mjs first`);
  return JSON.parse(readFileSync(DEPLOYMENT_FILE, "utf8"));
}

export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n", "utf8");
}

/**
 * Builds a ZamaSDK for Sepolia from one SDK line.
 * `signer` is an ethers Signer (Wallet) connected to a provider; for encrypt-only checks any Wallet works.
 */
export async function makeSdk(line, { signer, rpcUrl }) {
  const meta = SDK_PACKAGES[line];
  if (!meta) throw new Error(`unknown sdk line ${line}`);
  const core = await import(meta.pkg);
  const { createConfig } = await import(`${meta.pkg}/ethers`);
  const { node } = await import(`${meta.pkg}/node`);
  const { sepolia } = await import(`${meta.pkg}/chains`);
  const chain = { ...sepolia, network: rpcUrl };
  const config = createConfig({
    chains: [chain],
    signer,
    storage: core.memoryStorage,
    relayers: { [chain.id]: node() },
  });
  const sdk = new core.ZamaSDK(config);
  return { sdk, core, chain, meta };
}

export function shortError(err) {
  if (!err) return String(err);
  const parts = [];
  if (err.name && err.name !== "Error") parts.push(err.name);
  if (err.code !== undefined) parts.push(`[${err.code}]`);
  parts.push(err.shortMessage ?? err.message ?? String(err));
  let c = err.cause;
  let depth = 0;
  while (c && depth < 3) {
    parts.push(`<- ${c.name ?? ""}${c.code !== undefined ? `[${c.code}]` : ""} ${c.message ?? String(c)}`);
    c = c.cause;
    depth++;
  }
  return redact(parts.join(" ").slice(0, 2000));
}

/** Defensive: strip every test-wallet private key from .env (any *_PRIVATE_KEY) from a text. */
export function redact(text) {
  let out = text;
  for (const [k, pk] of Object.entries(process.env)) {
    if (!k.endsWith("_PRIVATE_KEY") || !pk) continue;
    const bare = pk.replace(/^0x/i, "").toLowerCase();
    if (bare.length >= 32) out = out.split(bare).join("<redacted>").split(bare.toUpperCase()).join("<redacted>");
  }
  return out;
}

export function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(`timeout after ${ms} ms`)), ms)))]).finally(() =>
    clearTimeout(t),
  );
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const secondsSince = (t0) => Number(((performance.now() - t0) / 1000).toFixed(3));

export function stats(values) {
  const v = values.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { n: 0, min: null, median: null, max: null };
  const mid = Math.floor(v.length / 2);
  const median = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  return { n: v.length, min: v[0], median: Number(median.toFixed(3)), max: v[v.length - 1] };
}

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}
