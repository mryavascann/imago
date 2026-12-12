// Saves every event log of the game contract to the site, as a last-resort copy (no keys, public RPCs):
//
//   node snapshot-logs.mjs     writes web/public/history/sepolia-logs.json and sepolia-stats.json
//
// sepolia-stats.json is the careers counted from the same events (finished, published, verifiable 6/6 by the Hall's
// rule) and the distinct wallets that hatched an egg minus the project's own (project-wallets.json), for the entry
// screen's "as of" lines; it is computed by the web's own code (needs web/node_modules).
//
// The site reads its events from the history RPCs (web/src/config.ts LOG_RPC_URLS); when none of them answers, it
// takes the old part of the history from this copy and says so on screen. Run it again right before a release so the
// copy reaches close to the head. The range is the deploy block to head - 64; the output depends only on that range.
// The season vault is not included: the Ranked screen reads no events (web/src/game/season/ has no getContractLogs).
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ethers } from "ethers";
import { REPO_ROOT } from "./lib.mjs";

const dep = JSON.parse(readFileSync(join(REPO_ROOT, "deployments", "sepolia.json"), "utf8"));
const WEB = join(REPO_ROOT, "web");
const OUT = join(WEB, "public", "history", "sepolia-logs.json");
const STATS_OUT = join(WEB, "public", "history", "sepolia-stats.json");
const CHAIN_ID = 11155111;
/** Blocks left out at the head (a reorg there must not end up in the copy). */
const BEHIND = 64;
// the same order as LOG_RPC_URLS in web/src/config.ts, each with the widest window it serves
const RPCS = [
  { url: "https://sepolia.gateway.tenderly.co", windows: [Infinity, 10_000] },
  // its 10,000-block window is refused once a window holds many logs ("response size exceeded")
  { url: "https://11155111.rpc.thirdweb.com", windows: [10_000, 1_000] },
  { url: "https://rpc.sentio.xyz/sepolia", windows: [500] },
  { url: "https://ethereum-sepolia-rpc.publicnode.com", windows: [10_000, 2_000] },
  { url: "https://1rpc.io/sepolia", windows: [1_000] },
];
const CONTRACTS = [{ address: dep.game, fromBlock: Number(dep.deployBlock) }];

const hex = (n) => ethers.toQuantity(n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(provider, method, params) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      return await provider.send(method, params);
    } catch (err) {
      last = err;
      await sleep(1_000 * (i + 1));
    }
  }
  throw last;
}

/** All logs of `address` in [from, to] over one RPC with one window size; throws if any window fails. */
async function scan(provider, address, from, to, window) {
  const out = [];
  for (let a = from; a <= to; ) {
    const b = Math.min(to, window === Infinity ? to : a + window - 1);
    const logs = await send(provider, "eth_getLogs", [{ address, fromBlock: hex(a), toBlock: hex(b) }]);
    for (const l of logs) {
      if (l.removed) continue;
      out.push({ blockNumber: Number(l.blockNumber), transactionHash: l.transactionHash, index: Number(l.logIndex), topics: l.topics, data: l.data });
    }
    a = b + 1;
  }
  return out;
}

function chainOrder(logs) {
  const seen = new Set();
  return logs
    .filter((l) => {
      const k = `${l.blockNumber}:${l.index}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index);
}

async function run() {
  const errors = [];
  for (const { url, windows } of RPCS) {
    const provider = new ethers.JsonRpcProvider(url, CHAIN_ID, { staticNetwork: true, batchMaxCount: 1 });
    try {
      const head = Number(await send(provider, "eth_blockNumber", []));
      const toBlock = head - BEHIND;
      const block = await send(provider, "eth_getBlockByNumber", [hex(toBlock), false]);
      const contracts = {};
      for (const c of CONTRACTS) {
        let logs = null;
        for (const w of windows) {
          try {
            logs = await scan(provider, c.address, c.fromBlock, toBlock, w);
            break;
          } catch (err) {
            errors.push(`${url} (window ${w}): ${String(err?.shortMessage ?? err?.message ?? err).slice(0, 160)}`);
          }
        }
        if (!logs) throw new Error(`no full scan of ${c.address}`);
        contracts[c.address.toLowerCase()] = { fromBlock: c.fromBlock, toBlock, logs: chainOrder(logs) };
      }
      return { url, snapshot: { v: 1, chainId: CHAIN_ID, generatedAt: new Date(Number(block.timestamp) * 1000).toISOString(), contracts } };
    } catch (err) {
      errors.push(`${url}: ${String(err?.shortMessage ?? err?.message ?? err).slice(0, 160)}`);
    } finally {
      provider.destroy();
    }
  }
  throw new Error(`No history RPC served the whole range:\n${errors.join("\n")}`);
}

/**
 * The careers counted from the copy's events by the web's own code (web/src/game/model/careerStats.ts: the Watch
 * page's career rebuild and the Hall's 6/6 rule), loaded through the web's Vite so nothing is ported.
 */
async function careerStats(snapshot) {
  const vite = await import(pathToFileURL(join(WEB, "node_modules", "vite", "dist", "node", "index.js")).href);
  const opts = { root: WEB, configFile: false, logLevel: "error" };
  const { module: m } = await vite.runnerImport(join(WEB, "src", "game", "model", "careerStats.ts"), opts);
  const abi = JSON.parse(readFileSync(join(WEB, "src", "abi", "ImagoGame.json"), "utf8")).abi;
  const c = snapshot.contracts[dep.game.toLowerCase()];
  // the project's own wallets (public addresses, tools/e2e/project-wallets.json) are left out of walletsPlayed
  const project = JSON.parse(readFileSync(join(REPO_ROOT, "tools", "e2e", "project-wallets.json"), "utf8")).wallets.map((w) => w.address);
  return m.statsFromLogs(new ethers.Interface(abi), c.logs, { toBlock: c.toBlock, generatedAt: snapshot.generatedAt }, project);
}

const { url, snapshot } = await run();
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(snapshot));
console.log(`Read from ${url}`);
for (const [address, c] of Object.entries(snapshot.contracts)) console.log(`${address}: blocks ${c.fromBlock}–${c.toBlock}, ${c.logs.length} logs`);
console.log(`Wrote ${OUT} (${(statSync(OUT).size / 1024).toFixed(1)} KiB, block time ${snapshot.generatedAt})`);
const stats = await careerStats(snapshot);
writeFileSync(STATS_OUT, JSON.stringify(stats, null, 2) + "\n");
console.log(`Wrote ${STATS_OUT}: ${stats.careersFinished} finished careers, ${stats.careersPublished} published, ${stats.careersVerifiable} verifiable (6/6)`);
console.log(`  wallets that hatched: ${stats.walletsPlayed + stats.walletsExcluded} distinct, ${stats.walletsExcluded} project wallets left out, ${stats.walletsPlayed} shown`);
