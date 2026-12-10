// The dev server's /api/drip exists only in `vite dev`: a serve-only plugin that calls the same handlers as the Vercel
// function, reads the drip key on the server, answers loopback only and never logs.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("dev drip middleware", () => {
  it("is a serve-only plugin wired in the Vite config", () => {
    const server = read("../../devDrip.server.ts");
    expect(server).toMatch(/apply: "serve"/);
    expect(server).toMatch(/loopback\(req\)/);
    expect(read("../../vite.config.ts")).toMatch(/devDrip\(resolve\(WEB_DIR, "\.\.", "\.env"\)\)/);
  });

  it("uses the function's own handlers and never logs or answers with the key", () => {
    const server = read("../../devDrip.server.ts");
    expect(server).toContain('_lib/drip.js');
    expect(server).toContain('"drip.js"');
    expect(server).toMatch(/makeDeps\(\{ DRIP_PRIVATE_KEY: key \}, undefined, h\.ABI\)/);
    expect(server).not.toMatch(/console\./);
    // the key goes to makeDeps only: no reply is built from it
    const code = server.replace(/^\s*\/\/.*$/gm, "");
    expect(code.match(/\bkey\b/g)?.length).toBe(2);
    for (const line of code.split("\n").filter((l) => /reply\(|res\.end|setHeader/.test(l))) expect(line).not.toMatch(/\bkey\b/i);
  });

  it("no browser module imports it", () => {
    expect(read("../main.tsx")).not.toMatch(/devDrip/);
  });
});
