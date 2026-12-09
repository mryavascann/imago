// Prints the deployer balance and the latest block gas limit on Sepolia.
import { ethers } from "ethers";
import { connectProvider, deployerAddress } from "./lib.mjs";

const { provider, rpcUrl } = await connectProvider();
const address = deployerAddress();
const [balance, block, fee] = await Promise.all([provider.getBalance(address), provider.getBlock("latest"), provider.getFeeData()]);
console.log(`rpc            ${rpcUrl}`);
console.log(`deployer       ${address}`);
console.log(`balance        ${ethers.formatEther(balance)} ETH`);
console.log(`latest block   ${block.number}  gasLimit ${block.gasLimit}  baseFee ${ethers.formatUnits(block.baseFeePerGas ?? 0n, "gwei")} gwei`);
console.log(`maxFeePerGas   ${ethers.formatUnits(fee.maxFeePerGas ?? 0n, "gwei")} gwei`);
provider.destroy();
