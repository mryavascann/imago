// DEV ONLY. `/api/publish` and `/api/reveal` on the dev server, so the relayed calls can be tried end to end in
// `vite dev`: the handlers of the Vercel functions (api/_lib/publish.js, api/_lib/reveal.js) with their real
// dependencies (api/_lib/relayDeps.js), the gas key read on the server from the repo-root .env (DRIP_PRIVATE_KEY),
// parsed into a local object and passed to makeRelayDeps only. The game is the one of deployments/sepolia.json. The key
// never reaches the browser, a response or a log line. It answers only loopback clients.
// `apply: "serve"`: a production build never loads this plugin (production uses the real functions in api/).
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const MAX_BODY = 16_384;

type Reply = { status: number; body: unknown };
type HandlerModule = { handlePost: (text: string, deps: unknown) => Promise<Reply> };
type DepsModule = { makeRelayDeps: (env: Record<string, string | undefined>, config: unknown) => unknown; readConfig: () => unknown };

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

export function devRelay(name: "publish" | "reveal", envFile: string): Plugin {
  let loaded: Promise<{ h: HandlerModule; deps: unknown }> | null = null;
  const lib = new URL("../api/_lib/", import.meta.url);
  const load = () =>
    (loaded ??= (async () => {
      const h = (await import(/* @vite-ignore */ new URL(`${name}.js`, lib).href)) as HandlerModule;
      const m = (await import(/* @vite-ignore */ new URL("relayDeps.js", lib).href)) as DepsModule;
      const key = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")).DRIP_PRIVATE_KEY : undefined;
      return { h, deps: m.makeRelayDeps({ DRIP_PRIVATE_KEY: key }, m.readConfig()) };
    })());

  return {
    name: `imago-dev-${name}`,
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(`/api/${name}`, (req: IncomingMessage, res: ServerResponse) => {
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
