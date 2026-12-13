// The dev server's /api/names exists only in `vite dev`: a serve-only plugin around the Vercel function's own handlers
// with a store in memory. It reads no environment variable, answers loopback only and never logs.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("dev names middleware", () => {
  const server = read("../../devNames.server.ts");

  it("is a serve-only, loopback-only plugin wired in the Vite config", () => {
    expect(server).toMatch(/apply: "serve"/);
    expect(server).toMatch(/loopback\(req\)/);
    expect(read("../../vite.config.ts")).toContain("devNames()");
  });

  it("uses the function's own handlers with the store in memory, reads no environment and never logs", () => {
    expect(server).toContain("_lib/names.js");
    expect(server).toMatch(/makeDeps\(\{\}, r\.readConfig\(\), \{ store: s\.memoryStore\(\) \}\)/);
    const code = server.replace(/^\s*\/\/.*$/gm, "");
    expect(code).not.toMatch(/process\.env|\.env\b|parseEnv|console\./);
  });

  it("no browser module imports it, and the function is wired on Vercel with its files", () => {
    expect(read("../main.tsx")).not.toMatch(/devNames/);
    const vercel = JSON.parse(read("../../../vercel.json")) as { functions: Record<string, { includeFiles?: string }> };
    expect(vercel.functions["api/names.js"]?.includeFiles).toContain("deployments/sepolia.json");
  });
});
