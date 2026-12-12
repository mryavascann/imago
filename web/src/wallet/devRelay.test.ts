// The dev server's /api/publish and /api/reveal exist only in `vite dev`: a serve-only plugin that calls the Vercel
// functions' own handlers, reads the gas key on the server, answers loopback only and never logs.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("dev relay middleware", () => {
  const server = read("../../devRelay.server.ts");

  it("is a serve-only, loopback-only plugin wired in the Vite config for both functions", () => {
    expect(server).toMatch(/apply: "serve"/);
    expect(server).toMatch(/loopback\(req\)/);
    const config = read("../../vite.config.ts");
    for (const name of ["publish", "reveal"]) expect(config).toContain(`devRelay("${name}", resolve(WEB_DIR, "..", ".env"))`);
  });

  it("uses the functions' own handlers and never logs or answers with the key", () => {
    expect(server).toContain("_lib/relayDeps.js");
    expect(server).toMatch(/makeRelayDeps\(\{ DRIP_PRIVATE_KEY: key \}, m\.readConfig\(\)\)/);
    expect(server).not.toMatch(/console\./);
    const code = server.replace(/^\s*\/\/.*$/gm, "");
    expect(code.match(/\bkey\b/g)?.length).toBe(2);
    for (const line of code.split("\n").filter((l) => /reply\(|res\.end|setHeader/.test(l))) expect(line).not.toMatch(/\bkey\b/i);
  });

  it("no browser module imports it", () => {
    expect(read("../main.tsx")).not.toMatch(/devRelay/);
  });
});
