// DEV ONLY. `/api/settle` on the dev server, so the relayed settle can be tried end to end in `vite dev`: the same
// handlers as the Vercel function (api/_lib/settle.js through makeDeps in api/settle.js), with the gas key read on the
// server from the repo-root .env (DRIP_PRIVATE_KEY), parsed into a local object and passed to makeDeps only. The game
// is the one of deployments/sepolia.json. The key never reaches the browser, a response or a log line. It answers only
// loopback clients.
// `apply: "serve"`: a production build never loads this plugin (production uses the real function in api/).
import { existsSync, readFileSync, statSync } from "node:fs";
import { parseEnv } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

export const DEV_SETTLE_PATH = "/api/settle";
const MAX_BODY = 8192;

type Reply = { status: number; body: unknown };
type SettleModule = {
  makeDeps: (env: Record<string, string | undefined>, config?: unknown, abi?: unknown) => unknown;
  readConfig: () => { rpcUrls?: string[]; game?: string };
};
type HandlerModule = { ABI: unknown; handlePost: (text: string, deps: unknown) => Promise<Reply> };

function loopback(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? "";
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (c) => {
      s += c;
      if (s.length > MAX_BODY) s = s.slice(0, MAX_BODY + 1);
    });
    req.on("end", () => resolve(s.length > MAX_BODY ? "" : s));
    req.on("error", () => resolve(""));
  });
}

export function devSettle(envFile: string): Plugin {
  let loaded: Promise<{ h: HandlerModule; deps: unknown }> | null = null;
  let loadedVersion = "";
  const apiDir = new URL("../api/", import.meta.url);
  // the files' own versions in the URLs: an edited function is picked up at the next request
  const version = () => ["_lib/settle.js", "settle.js", "config.json"].map((rel) => statSync(new URL(rel, apiDir)).mtimeMs).join("-");
  const load = () => {
    const v = version();
    if (loaded && v === loadedVersion) return loaded;
    loadedVersion = v;
    return (loaded = (async () => {
      const h = (await import(/* @vite-ignore */ `${new URL("_lib/settle.js", apiDir).href}?v=${v}`)) as HandlerModule;
      const m = (await import(/* @vite-ignore */ `${new URL("settle.js", apiDir).href}?v=${v}`)) as SettleModule;
      const key = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")).DRIP_PRIVATE_KEY : undefined;
      return { h, deps: m.makeDeps({ DRIP_PRIVATE_KEY: key }, m.readConfig(), h.ABI) };
    })());
  };

  return {
    name: "imago-dev-settle",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(DEV_SETTLE_PATH, (req: IncomingMessage, res: ServerResponse) => {
        const reply = ({ status, body }: Reply) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(body));
        };
        if (!loopback(req) || req.method !== "POST") return reply({ status: 403, body: { ok: false, reason: "localhost only" } });
        void (async () => {
          try {
            const { h, deps } = await load();
            reply(await h.handlePost(await readBody(req), deps));
          } catch {
            loaded = null;
            reply({ status: 503, body: { ok: false, reason: "unavailable" } });
          }
        })();
      });
    },
  };
}
