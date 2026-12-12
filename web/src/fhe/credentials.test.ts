// The wallet's decryption permit outlives a locked wallet or an account switch (it is wiped on Disconnect only), and
// lasts 30 days: the SDK's own default would wipe it at every "no account" event and ask for the signature again.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WALLET_CREDENTIALS } from "./sdk";

describe("wallet permit storage", () => {
  it("kept across wallet events, 30 days, the key pair living as long as the permit", () => {
    expect(WALLET_CREDENTIALS.clearCredentialsOnWalletChange).toBe(false);
    expect(WALLET_CREDENTIALS.permitTTL).toBe(30);
    expect(WALLET_CREDENTIALS.transportKeyPairTTL).toBe(30 * 24 * 3600);
  });

  it("is the configuration of the wallet SDK instance", () => {
    const src = readFileSync(fileURLToPath(new URL("./sdk.ts", import.meta.url)), "utf8");
    const wallet = src.slice(src.indexOf("export function getWalletSdk"), src.indexOf("// ---- encryption"));
    expect(wallet).toContain("...WALLET_CREDENTIALS");
  });
});
