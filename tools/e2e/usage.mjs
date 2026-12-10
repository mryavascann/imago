// Counts what has happened on the deployed game, straight from its events (no keys, public RPC):
//
//   node usage.mjs            prints the numbers and the README line
//
// Eggs hatched by players (seeds and tutorial rivals are not counted), the wallets that hatched them, battles
// settled on-chain (each with its KMS-signed result), careers finished, and careers published for verification.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { REPO_ROOT } from "./lib.mjs";

const dep = JSON.parse(readFileSync(join(REPO_ROOT, "deployments", "sepolia.json"), "utf8"));
const abi = JSON.parse(readFileSync(join(REPO_ROOT, "deployments", "abi", "ImagoGame.json"), "utf8"));
const RPCS = ["https://ethereum-sepolia-rpc.publicnode.com", "https://1rpc.io/sepolia", "https://sepolia.gateway.tenderly.co"];
const STEP = 9000;

async function count(rpc) {
  const provider = new ethers.JsonRpcProvider(rpc, 11155111, { staticNetwork: true });
  const game = new ethers.Contract(dep.game, abi.abi ?? abi, provider);
  const head = await provider.getBlockNumber();
  const players = new Map(); // creature id -> owner
  const settled = new Set();
  const retired = new Set();
  const published = new Set();
  for (let from = Number(dep.deployBlock); from <= head; from += STEP) {
    const to = Math.min(head, from + STEP - 1);
    const [h, s, r, p] = await Promise.all([
      game.queryFilter(game.filters.Hatched(), from, to),
      game.queryFilter(game.filters.BattleSettled(), from, to),
      game.queryFilter(game.filters.Retired(), from, to),
      game.queryFilter(game.filters.CreaturePublished(), from, to),
    ]);
    for (const e of h) if (!e.args.seed) players.set(Number(e.args.id), e.args.owner.toLowerCase());
    for (const e of s) settled.add(Number(e.args[0]));
    for (const e of r) retired.add(Number(e.args.id));
    for (const e of p) published.add(Number(e.args.id));
  }
  const block = await provider.getBlock(head);
  provider.destroy();
  const ids = [...players.keys()];
  return {
    block: head,
    date: new Date(Number(block.timestamp) * 1000).toISOString().slice(0, 10),
    eggs: ids.length,
    wallets: new Set(players.values()).size,
    battles: settled.size,
    finished: ids.filter((id) => retired.has(id)).length,
    published: ids.filter((id) => published.has(id)).length,
  };
}

let out = null;
let lastError = null;
for (const rpc of RPCS) {
  try {
    out = await count(rpc);
    break;
  } catch (e) {
    lastError = e;
  }
}
if (!out) throw lastError;
console.log(JSON.stringify({ game: dep.game, ...out }, null, 2));
console.log(
  `\nREADME line:\nOn Sepolia so far (block ${out.block}, ${out.date}): ${out.eggs} eggs hatched by ${out.wallets} wallets · ${out.battles} battles settled · ${out.finished} careers finished, ${out.published} published for verification.`,
);
