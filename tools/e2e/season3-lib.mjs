// Shared helpers for the SeasonVaultV3 Sepolia scripts (season3-deploy.mjs, season3-run.mjs, season3-close.mjs).
// Reuses season2-lib.mjs (pinned reads, public proofs, own-balance decryption, the deployed parameters) and
// season-lib.mjs (token addresses, the recording sender). Keys come only from lib.mjs (deployerWallet / envWallet);
// nothing here prints or writes a key. Only a TRIAL instance exists for V3 (record:
// tools/e2e/deployments/sepolia-season3-trial.json); deployments/sepolia.json is never touched.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE, REPO_ROOT, writeJson } from "./lib.mjs";

export { at, bump, ethers, FAUCET, GAME, GAME_ABI, ownBalance, publicProof, V2_PARAMS } from "./season2-lib.mjs";

export const TRIAL_FILE = join(HERE, "deployments", "sepolia-season3-trial.json");
export const V3_ART = JSON.parse(readFileSync(join(REPO_ROOT, "contracts", "artifacts", "contracts", "season", "SeasonVaultV3.sol", "SeasonVaultV3.json"), "utf8"));

/** The deployed token's transfer-and-call (cUSDTMock implementation 0xae37b998…, Zama's port of OZ 0.5.3). */
export const TRANSFER_AND_CALL = "confidentialTransferAndCall(address,bytes32,bytes,bytes)";
export const CUSDT_CALL_ABI = [
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)",
];

export function loadRecord() {
  return existsSync(TRIAL_FILE) ? JSON.parse(readFileSync(TRIAL_FILE, "utf8")) : null;
}

export function saveRecord(rec) {
  writeJson(TRIAL_FILE, rec);
}
