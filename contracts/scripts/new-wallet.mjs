// Creates a brand-new Sepolia-only test wallet and writes its private key straight into the
// repository root .env. The key is never printed; only the public address is shown.
// Refuses to run if a key is already present, so an existing wallet is never overwritten.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Wallet } from "ethers";

const name = process.argv[2] ?? "DEPLOYER_PRIVATE_KEY";
if (!/^[A-Z][A-Z0-9_]*_PRIVATE_KEY$/.test(name)) {
  console.error("Variable name must look like SOMETHING_PRIVATE_KEY.");
  process.exit(1);
}
const envPath = fileURLToPath(new URL("../../.env", import.meta.url));
const current = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
const line = new RegExp(`^${name}=(.*)$`, "m");
const found = current.match(line);
if (found && found[1].trim() !== "") {
  console.error(`${name} is already set in .env. Nothing was changed.`);
  process.exit(1);
}

const wallet = Wallet.createRandom();
const entry = `${name}=${wallet.privateKey}`;
const addressName = name.replace(/_PRIVATE_KEY$/, "_ADDRESS");
let next = found ? current.replace(line, entry) : `${current}${current && !current.endsWith("\n") ? "\n" : ""}${entry}\n`;
next = next.replace(new RegExp(`^${addressName}=.*\n?`, "m"), "");
next += `${addressName}=${wallet.address}\n`;
writeFileSync(envPath, next, { encoding: "utf8", mode: 0o600 });

console.log(`New Sepolia-only test wallet created. Address: ${wallet.address}`);
console.log(`Private key written to .env as ${name} (not shown).`);
