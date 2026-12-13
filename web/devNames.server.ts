// DEV ONLY. `/api/names` on the dev server, so names can be tried end to end in `vite dev`: the handlers of the Vercel
// function (api/_lib/names.js) with its creature view (read-only, the game of deployments/sepolia.json) and a store in
// memory instead of Upstash (api/_lib/namesStore.js: the same operations; names last until the dev server stops). No
// environment variable is read. It answers only loopback clients and logs nothing.
// `apply: "serve"`: a production build never loads this plugin (production uses the real function in api/).
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

export const DEV_NAMES_PATH = "/api/names";
const MAX_BODY = 2048;

type Reply = { status: number; body: unknown; cache?: string };
type HandlerModule = {
  handleGet: (search: string, deps: unknown) => Promise<Reply>;
  handlePost: (text: string, ip: string, deps: unknown) => Promise<Reply>;
};
type EntryModule = { makeDeps: (env: Record<string, string | undefined>, config: unknown, over: { store: unknown }) => unknown };
type StoreModule = { memoryStore: () => unknown };
type DepsModule = { readConfig: () => unknown };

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

export function devNames(): Plugin {
  let loaded: Promise<{ h: HandlerModule; deps: unknown }> | null = null;
  const api = new URL("../api/", import.meta.url);
  const load = () =>
    (loaded ??= (async () => {
      const h = (await import(/* @vite-ignore */ new URL("_lib/names.js", api).href)) as HandlerModule;
      const s = (await import(/* @vite-ignore */ new URL("_lib/namesStore.js", api).href)) as StoreModule;
      const r = (await import(/* @vite-ignore */ new URL("_lib/relayDeps.js", api).href)) as DepsModule;
      const e = (await import(/* @vite-ignore */ new URL("names.js", api).href)) as EntryModule;
      return { h, deps: e.makeDeps({}, r.readConfig(), { store: s.memoryStore() }) };
    })());

  return {
    name: "imago-dev-names",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(DEV_NAMES_PATH, (req: IncomingMessage, res: ServerResponse) => {
        const reply = ({ status, body, cache }: Reply) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", cache ?? "no-store");
          res.end(JSON.stringify(body));
        };
        if (!loopback(req) || (req.method !== "GET" && req.method !== "POST")) return reply({ status: 403, body: { ok: false, reason: "localhost only" } });
        void (async () => {
          try {
            const { h, deps } = await load();
            // the middleware sees the path after its mount point: only the query is left
            const search = (req.url ?? "").includes("?") ? (req.url ?? "").slice((req.url ?? "").indexOf("?")) : "";
            reply(req.method === "GET" ? await h.handleGet(search, deps) : await h.handlePost(await readBody(req), "127.0.0.1", deps));
          } catch {
            loaded = null;
            reply({ status: 503, body: { ok: false, reason: "failed, try again" } });
          }
        })();
      });
    },
  };
}
