// DEV ONLY. `/api/drip` on the dev server, so guest play can be tried end to end in `vite dev`: the same handlers as
// the Vercel function (api/_lib/drip.js through makeDeps in api/drip.js), with the drip key read on the server from
// the repo-root .env (DRIP_PRIVATE_KEY), parsed into a local object and passed to makeDeps only. The key never
// reaches the browser, a response or a log line. It answers only loopback clients.
// `apply: "serve"`: a production build never loads this plugin (production uses the real function in api/).
import { existsSync, readFileSync, statSync } from "node:fs";
import { parseEnv } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

export const DEV_DRIP_PATH = "/api/drip";

type Reply = { status: number; body: unknown };
type DripModule = { makeDeps: (env: Record<string, string | undefined>) => unknown };
type HandlerModule = { handleGet: (deps: unknown) => Promise<Reply>; handlePost: (text: string, deps: unknown) => Promise<Reply> };

function loopback(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? "";
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (c) => {
      s += c;
      if (s.length > 1024) s = s.slice(0, 1025);
    });
    req.on("end", () => resolve(s.length > 1024 ? "" : s));
    req.on("error", () => resolve(""));
  });
}

export function devDrip(envFile: string): Plugin {
  // the handlers and their dependencies, loaded once (null deps: "not configured", as in production)
  let loaded: Promise<{ h: HandlerModule; deps: unknown }> | null = null;
  const load = () =>
    (loaded ??= (async () => {
      const apiDir = new URL("../api/", import.meta.url);
      // the file's own version in the URL: a dev server restart picks up an edited function (Node caches modules)
      const fresh = (rel: string) => {
        const u = new URL(rel, apiDir);
        return `${u.href}?v=${statSync(u).mtimeMs}`;
      };
      const h = (await import(/* @vite-ignore */ fresh("_lib/drip.js"))) as HandlerModule;
      const m = (await import(/* @vite-ignore */ fresh("drip.js"))) as DripModule;
      const key = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")).DRIP_PRIVATE_KEY : undefined;
      return { h, deps: m.makeDeps({ DRIP_PRIVATE_KEY: key }) };
    })());

  return {
    name: "imago-dev-drip",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(DEV_DRIP_PATH, (req: IncomingMessage, res: ServerResponse) => {
        const reply = ({ status, body }: Reply) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(body));
        };
        if (!loopback(req) || (req.method !== "GET" && req.method !== "POST")) return reply({ status: 403, body: { ok: false, reason: "localhost only" } });
        void (async () => {
          try {
            const { h, deps } = await load();
            reply(req.method === "GET" ? await h.handleGet(deps) : await h.handlePost(await readBody(req), deps));
          } catch {
            loaded = null;
            reply({ status: 503, body: { ok: false, open: false, reason: "unavailable" } });
          }
        })();
      });
    },
  };
}
