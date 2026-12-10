// The dev wallet exists only in `vite dev`: the browser side is imported only under import.meta.env.DEV, the server
// side is a serve-only plugin, the key is read on the server, and a production build that still carries any of it fails.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const SRC = fileURLToPath(new URL("..", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = `${dir}/${f}`;
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") ? [p] : [];
  });
}

describe("dev wallet", () => {
  it("is imported by main.tsx only behind import.meta.env.DEV, and nowhere else", () => {
    const main = read("../main.tsx");
    expect(main).toMatch(/if \(import\.meta\.env\.DEV\) void import\("\.\/wallet\/devWallet"\)/);
    const importers = files(SRC).filter((f) => /from ["'][^"']*devWallet["']|import\(["'][^"']*devWallet["']\)/.test(readFileSync(f, "utf8")));
    expect(importers.map((f) => f.replace(/\\/g, "/").split("/src/").pop()!.replace(/^\/+/, ""))).toEqual(["main.tsx"]);
  });

  it("the server side only serves in dev, answers loopback only, refuses other chains and never logs", () => {
    const server = read("../../devWallet.server.ts");
    expect(server).toMatch(/apply: "serve"/);
    expect(server).toMatch(/loopback\(req\)/);
    expect(server).toMatch(/Sepolia only/);
    expect(server).not.toMatch(/console\./);
    // the browser part never sees a key
    expect(read("./devWallet.ts")).not.toMatch(/PRIVATE_KEY|privateKey/);
  });

  it("the build fails if the output still contains the dev wallet", () => {
    const config = read("../../vite.config.ts");
    expect(config).toMatch(/noDevWallet\(\)/);
    expect(config).toMatch(/apply: "build"/);
    for (const marker of ["__dev-wallet", "imago.devwallet"]) {
      expect(config).toContain(`"${marker}"`);
      expect(read("./devWallet.ts")).toContain(marker);
    }
  });
});
