/// <reference types="vitest/config" />
import { cpSync, createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { devWallet } from "./devWallet.server.ts";
import { devDrip } from "./devDrip.server.ts";
import { devConfirm } from "./devConfirm.server.ts";
import { devSettle } from "./devSettle.server.ts";
import { devRelay } from "./devRelay.server.ts";
import { devNames } from "./devNames.server.ts";

const WEB_DIR = fileURLToPath(new URL(".", import.meta.url));
/** Repo-root `assets/` (art + manifest written by tools/art/prepare-art.mjs). Served at /art/ in dev, copied to dist/art/ on build. */
const ASSETS_DIR = resolve(WEB_DIR, "..", "assets");
const ART_PREFIX = "/art/";

/** Cross-origin isolation headers (needed for multi-threaded encryption). VITE_ISOLATION=off disables them. */
const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".json": "application/json",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  // the entry screen's clip slot (assets/intro/, not delivered yet)
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

/**
 * Makes the repo-root `assets/` folder available to the app without duplicating it in git:
 * - dev server: a middleware serves `/art/<path>` straight from `assets/`;
 * - build: `assets/` is copied into `dist/art/` (so `vite preview` and static hosts serve it too).
 */
function imagoArt(): Plugin {
  let outDir = "dist";
  let isBuild = false;
  return {
    name: "imago-art",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === "build";
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0] ?? "";
        if (!url.startsWith(ART_PREFIX)) return next();
        const rel = normalize(decodeURIComponent(url.slice(ART_PREFIX.length)));
        const file = join(ASSETS_DIR, rel);
        if (!file.startsWith(ASSETS_DIR + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          return res.end("not found");
        }
        res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
        res.setHeader("Cache-Control", "no-cache");
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      if (!isBuild || !existsSync(ASSETS_DIR)) return;
      cpSync(ASSETS_DIR, join(outDir, "art"), {
        recursive: true,
        filter: (src) => !src.includes(`${sep}scripts`),
      });
    },
  };
}

/** Repo-root deployment record of the game contract, written by the deploy script. */
const DEPLOYMENT_FILE = resolve(WEB_DIR, "..", "deployments", "sepolia.json");
const DEPLOYMENT_MODULE = "virtual:imago-deployment";

/**
 * Exposes `deployments/sepolia.json` to the app at build time as `virtual:imago-deployment`.
 * Only the public fields are copied. A missing or broken file does not fail the build: the module exports an
 * `error` string instead, and the app shows it on screen.
 */
function imagoDeployment(): Plugin {
  const resolvedId = "\0" + DEPLOYMENT_MODULE;
  return {
    name: "imago-deployment",
    resolveId: (id) => (id === DEPLOYMENT_MODULE ? resolvedId : null),
    load(id) {
      if (id !== resolvedId) return null;
      if (existsSync(DEPLOYMENT_FILE)) this.addWatchFile(DEPLOYMENT_FILE);
      const out = (deployment: unknown, error: string | null) =>
        `export const deployment = ${JSON.stringify(deployment)};\nexport const deploymentError = ${JSON.stringify(error)};\n`;
      if (!existsSync(DEPLOYMENT_FILE)) return out(null, "deployments/sepolia.json is missing: the game contract has not been deployed yet.");
      try {
        const d = JSON.parse(readFileSync(DEPLOYMENT_FILE, "utf8")) as Record<string, unknown>;
        const pick = { chainId: d.chainId, game: d.game, battleLib: d.battleLib, careerLib: d.careerLib, exitLib: d.exitLib, deployBlock: d.deployBlock, deployedAt: d.deployedAt, commit: d.commit, seasonVault: d.seasonVault, seasonFaucet: d.seasonFaucet, seasonToken: d.seasonToken, seasonDeployBlock: d.seasonDeployBlock, seasonVaultKind: d.seasonVaultKind, seasonNumberOffset: d.seasonNumberOffset, seasonEarlier: d.seasonEarlier, seasonLastIndex: d.seasonLastIndex, seasonNextOpensAt: d.seasonNextOpensAt };
        return out(pick, null);
      } catch (err) {
        return out(null, `deployments/sepolia.json could not be read: ${(err as Error).message}`);
      }
    },
  };
}

/** Strings that only the dev wallet contains: a production build that carries any of them fails. */
export const DEV_WALLET_MARKERS = ["__dev-wallet", "imago.devwallet"];

/** Build guard: the dev wallet (dev server only) must leave no trace in the output. */
function noDevWallet(): Plugin {
  return {
    name: "imago-no-dev-wallet",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const [file, chunk] of Object.entries(bundle)) {
        const text = chunk.type === "chunk" ? chunk.code : typeof chunk.source === "string" ? chunk.source : "";
        const hit = DEV_WALLET_MARKERS.find((m) => text.includes(m));
        if (hit) this.error(`The production build contains the dev wallet ("${hit}" in ${file}).`);
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, WEB_DIR, "VITE_"), ...process.env };
  const isolation = (env.VITE_ISOLATION ?? "on").toLowerCase() !== "off";
  const headers = isolation ? ISOLATION_HEADERS : {};
  return {
    plugins: [react(), imagoArt(), imagoDeployment(), devWallet(resolve(WEB_DIR, "..", ".env")), devDrip(resolve(WEB_DIR, "..", ".env")), devConfirm(resolve(WEB_DIR, "..", ".env")), devSettle(resolve(WEB_DIR, "..", ".env")), devRelay("publish", resolve(WEB_DIR, "..", ".env")), devRelay("reveal", resolve(WEB_DIR, "..", ".env")), devNames(), noDevWallet()],
    server: { port: 5173, strictPort: true, headers },
    preview: { port: 4173, strictPort: true, headers },
    // The SDK spawns its encrypt worker with `new URL("./encrypt.worker.js", import.meta.url)`;
    // pre-bundling would move the module away from that file, so keep it out of the optimizer.
    optimizeDeps: { exclude: ["@zama-fhe/sdk"] },
    worker: { format: "es" },
    build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 4096 },
    test: {
      environment: "node",
      include: ["src/**/*.test.ts"],
    },
  };
});
