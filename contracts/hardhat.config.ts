import fhevmPlugin from "@fhevm/hardhat-plugin-v3";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { defineConfig } from "hardhat/config";

// Secrets live in the repository root .env (never committed). Node >= 22 loads it natively.
try {
  process.loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  // No .env yet: local (mock) tests do not need one.
}

const sepoliaUrl = process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const deployerKey = process.env.DEPLOYER_PRIVATE_KEY;

export default defineConfig({
  plugins: [hardhatToolboxMochaEthers, fhevmPlugin],
  networks: {
    sepolia: {
      type: "http",
      chainType: "l1",
      url: sepoliaUrl,
      accounts: deployerKey ? [deployerKey] : [],
    },
  },
  solidity: {
    version: "0.8.27",
    settings: {
      evmVersion: "cancun",
      optimizer: { enabled: true, runs: 800 },
    },
  },
});
