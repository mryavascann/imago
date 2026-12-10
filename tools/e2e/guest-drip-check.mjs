// Runs the /api/drip handlers locally (the same code Vercel runs) against the deployed GuestGas on Sepolia:
// GET (is guest play open?), then one real drip to a fresh throwaway address, then the refusals for the same
// address. The drip key is taken from the repo-root .env by the helper and is never printed.
//
//   node guest-drip-check.mjs
import { ethers } from "ethers";
import { connectProvider, EXPLORER, loadEnv } from "./lib.mjs";
import { makeDeps } from "../../api/drip.js";
import { handleGet, handlePost } from "../../api/_lib/drip.js";

loadEnv();
const deps = makeDeps(process.env);
if (!deps) throw new Error("drip function is not configured (key or api/config.json address missing)");
const lines = [];
deps.log = (l) => lines.push(l);
const { provider } = await connectProvider();

console.log("GET  ", JSON.stringify((await handleGet(deps)).body));
const guest = ethers.Wallet.createRandom().address; // a throwaway address; its key is discarded
const t0 = performance.now();
const post = await handlePost(JSON.stringify({ address: guest }), deps);
console.log("POST ", post.status, JSON.stringify(post.body), `to ${guest}`);
if (post.body.ok) {
  const receipt = await provider.waitForTransaction(post.body.tx, 1, 120_000);
  const balance = await provider.getBalance(guest);
  console.log(`mined in ${((performance.now() - t0) / 1000).toFixed(1)} s · gasUsed ${receipt.gasUsed} · guest balance ${ethers.formatEther(balance)} ETH · ${EXPLORER}/tx/${post.body.tx}`);
  const again = await handlePost(JSON.stringify({ address: guest }), deps);
  console.log("AGAIN", again.status, JSON.stringify(again.body));
}
const bad = await handlePost(JSON.stringify({ address: guest, extra: 1 }), deps);
console.log("EXTRA", bad.status, JSON.stringify(bad.body));
console.log("log lines:", JSON.stringify(lines));
provider.destroy();
