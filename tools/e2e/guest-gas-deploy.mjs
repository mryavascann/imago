// Deploys GuestGas (the gas drip for guest players) to Sepolia, funds it, gives the drip key a little gas, and
// writes the address into api/config.json and a record into deployments/sepolia-guest-gas.json.
//
//   node guest-gas-deploy.mjs [--v2] [--no-config] [--fund 0.1] [--dripper-gas 0.03] [--force]
//
// The dripper is the address of DRIP_PRIVATE_KEY in the repo-root .env (the key the /api/drip function uses on
// Vercel); only its ADDRESS is used here. Re-running without --force only tops up: it sends `--fund` ETH more to the
// recorded contract. Sepolia only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, envWallet, EXPLORER, HERE, parseArgs, REPO_ROOT, secondsSince, writeJson } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const FUND = ethers.parseEther(String(args.fund ?? "0.1"));
const DRIPPER_GAS = ethers.parseEther(String(args["dripper-gas"] ?? "0.03"));
// `--v2` deploys GuestGasV2 (top-ups for a guest whose gas ran low; record sepolia-guest-gas-v2.json);
// `--no-config` leaves api/config.json alone (switch the function over in a separate step).
const NAME = args.v2 ? "GuestGasV2" : "GuestGas";
const RECORD = join(HERE, "deployments", args.v2 ? "sepolia-guest-gas-v2.json" : "sepolia-guest-gas.json");
const API_CONFIG = join(REPO_ROOT, "api", "config.json");
const ARTIFACT = join(REPO_ROOT, "contracts", "artifacts", "contracts", "guest", `${NAME}.sol`, `${NAME}.json`);

const { provider, rpcUrl } = await connectProvider();
const { chainId } = await provider.getNetwork();
if (chainId !== 11155111n) throw new Error(`Refusing: chain ${chainId} is not Sepolia.`);
const deployer = deployerWallet(provider);
const dripper = envWallet("DRIP_PRIVATE_KEY", provider).address; // the address only
const { abi, bytecode } = JSON.parse(readFileSync(ARTIFACT, "utf8"));
console.log(`rpc ${rpcUrl}\ndeployer ${deployer.address} (${ethers.formatEther(await provider.getBalance(deployer.address))} ETH)\ndripper ${dripper}`);

let record = existsSync(RECORD) && !args.force ? JSON.parse(readFileSync(RECORD, "utf8")) : null;
if (!record) {
  const factory = new ethers.ContractFactory(abi, bytecode, deployer);
  const t0 = performance.now();
  const contract = await factory.deploy(dripper);
  const tx = contract.deploymentTransaction();
  console.log(`deploy tx ${EXPLORER}/tx/${tx.hash}`);
  const receipt = await tx.wait(1);
  record = {
    network: "sepolia",
    chainId: 11155111,
    contract: NAME,
    address: await contract.getAddress(),
    dripper,
    txHash: tx.hash,
    block: receipt.blockNumber,
    gasUsed: receipt.gasUsed.toString(),
    confirmSeconds: secondsSince(t0),
    deployer: deployer.address,
    timestamp: new Date().toISOString(),
    funding: [],
  };
  writeJson(RECORD, record);
  console.log(`${NAME} deployed at ${record.address} (block ${record.block}, gasUsed ${record.gasUsed})`);
}
const guestGas = new ethers.Contract(record.address, abi, provider);
if ((await guestGas.dripper()) !== dripper) throw new Error("The recorded contract's dripper is not the DRIP key's address.");

async function send(to, value, label) {
  if (value === 0n) return;
  const tx = await deployer.sendTransaction({ to, value });
  await tx.wait(1);
  record.funding.push({ label, to, wei: value.toString(), txHash: tx.hash, timestamp: new Date().toISOString() });
  writeJson(RECORD, record);
  console.log(`${label}: sent ${ethers.formatEther(value)} ETH to ${to} (${EXPLORER}/tx/${tx.hash})`);
}
await send(record.address, FUND, "fund contract");
const dripperBalance = await provider.getBalance(dripper);
if (dripperBalance < DRIPPER_GAS) await send(dripper, DRIPPER_GAS - dripperBalance, "dripper gas");

if (!args["no-config"]) {
  const config = JSON.parse(readFileSync(API_CONFIG, "utf8"));
  config.guestGas = record.address;
  writeJson(API_CONFIG, config);
}

const block = await provider.getBlock("latest");
const [amount, reason] = await guestGas.quote({ from: dripper, maxFeePerGas: block.baseFeePerGas * 2n + 1_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n });
console.log(`contract balance ${ethers.formatEther(await provider.getBalance(record.address))} ETH · dripper balance ${ethers.formatEther(await provider.getBalance(dripper))} ETH`);
console.log(`base fee ${ethers.formatUnits(block.baseFeePerGas, "gwei")} gwei · quote: ${ethers.formatEther(amount)} ETH per drip, reason ${reason} (0 = open)`);
console.log(`${args["no-config"] ? "api/config.json left as it is" : `api/config.json guestGas = ${record.address}`}\n${EXPLORER}/address/${record.address}`);
provider.destroy();
