// Deploys Probe to Sepolia once and records it in deployments/sepolia.json.
// Usage: node deploy-probe.mjs [--force]   (refuses to redeploy when a deployment file exists unless --force)
import { existsSync } from "node:fs";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, DEPLOYMENT_FILE, EXPLORER, loadProbeArtifact, parseArgs, secondsSince, writeJson } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
if (existsSync(DEPLOYMENT_FILE) && !args.force) {
  console.error(`Deployment already recorded at ${DEPLOYMENT_FILE}. Use --force to deploy again.`);
  process.exit(1);
}

const { provider, rpcUrl } = await connectProvider();
const wallet = deployerWallet(provider);
const { abi, bytecode } = loadProbeArtifact();
const factory = new ethers.ContractFactory(abi, bytecode, wallet);

const balanceBefore = await provider.getBalance(wallet.address);
console.log(`rpc ${rpcUrl}\ndeployer ${wallet.address}\nbalance before ${ethers.formatEther(balanceBefore)} ETH`);

const deployTx = await factory.getDeployTransaction();
const gasEstimate = await provider.estimateGas({ ...deployTx, from: wallet.address });
const fee = await provider.getFeeData();
console.log(`eth_estimateGas(deploy) = ${gasEstimate}  (max cost ~${ethers.formatEther(gasEstimate * (fee.maxFeePerGas ?? 0n))} ETH at maxFeePerGas)`);

const t0 = performance.now();
const contract = await factory.deploy({ gasLimit: (gasEstimate * 12n) / 10n });
const tx = contract.deploymentTransaction();
console.log(`deploy tx ${tx.hash}\n${EXPLORER}/tx/${tx.hash}`);
const receipt = await tx.wait(1);
const address = await contract.getAddress();
const balanceAfter = await provider.getBalance(wallet.address);

const record = {
  network: "sepolia",
  chainId: 11155111,
  contract: "Probe",
  address,
  txHash: tx.hash,
  block: receipt.blockNumber,
  gasEstimate: gasEstimate.toString(),
  gasUsed: receipt.gasUsed.toString(),
  effectiveGasPrice: receipt.gasPrice?.toString(),
  costWei: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(),
  confirmSeconds: secondsSince(t0),
  deployer: wallet.address,
  timestamp: new Date().toISOString(),
};
writeJson(DEPLOYMENT_FILE, record);
console.log(`Probe deployed at ${address} (block ${receipt.blockNumber}, gasUsed ${receipt.gasUsed}, ${record.confirmSeconds}s)`);
console.log(`${EXPLORER}/address/${address}`);
console.log(`balance after ${ethers.formatEther(balanceAfter)} ETH (spent ${ethers.formatEther(balanceBefore - balanceAfter)} ETH)`);
console.log(`written ${DEPLOYMENT_FILE}`);
provider.destroy();
