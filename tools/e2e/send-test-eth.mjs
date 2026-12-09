// Sends Sepolia test ETH from the project's Sepolia-only test wallet to a tester's address.
// Usage: node send-test-eth.mjs <address> <amount in ETH>
import { JsonRpcProvider, Wallet, formatEther, getAddress, parseEther } from "ethers";

process.loadEnvFile(new URL("../../.env", import.meta.url));
const [toArg, amountArg] = process.argv.slice(2);
const to = getAddress(toArg);
const value = parseEther(amountArg);
const provider = new JsonRpcProvider(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com");
const { chainId } = await provider.getNetwork();
if (chainId !== 11155111n) throw new Error(`Refusing to send: chain ${chainId} is not Sepolia.`);
const wallet = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, provider);
const tx = await wallet.sendTransaction({ to, value });
const receipt = await tx.wait();
console.log(`sent ${formatEther(value)} Sepolia ETH to ${to}`);
console.log(`tx ${tx.hash} status ${receipt.status} block ${receipt.blockNumber}`);
console.log(`recipient balance ${formatEther(await provider.getBalance(to))} · sender balance ${formatEther(await provider.getBalance(wallet.address))}`);
