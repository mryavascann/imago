// Seeds the ImagoGame pool on Sepolia with the fixed, hand-chosen setups of seeds/test-seeds.json.
// Usage: node seed-pool.mjs [--check] [--force]
//   Every entry is validated (sum 16, each stat 0..8, focus 0..3, present in VALID_SETUPS, known owner key) BEFORE
//   anything is encrypted; if any entry is invalid nothing is sent (an invalid seed would be popped on-chain).
//   --check: validate only. Writes deployments/sepolia-seeds.json (seed ids) and docs/measurements/seed-pool-*.json.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, envWallet, EXPLORER, HERE, loadEnv, makeSdk, MEASUREMENTS_DIR, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertValidSetup, encryptSetup, eventsNamed, GAME_ADDRESS, Session } from "./game-lib.mjs";

const SEEDS_FILE = join(HERE, "seeds", "test-seeds.json");
const OUT_FILE = join(HERE, "deployments", "sepolia-seeds.json");
const args = parseArgs(process.argv.slice(2));

// ---- 1. validate everything first ----
const { seeds } = JSON.parse(readFileSync(SEEDS_FILE, "utf8"));
loadEnv();
const problems = [];
const names = new Set();
for (const s of seeds) {
  try {
    if (!s.name || names.has(s.name)) throw new Error(`missing or duplicate name ${s.name}`);
    names.add(s.name);
    if (!/^SEED\d+_PRIVATE_KEY$/.test(s.owner ?? "")) throw new Error(`owner must name a SEEDn_PRIVATE_KEY, got ${s.owner}`);
    if (!process.env[s.owner]) throw new Error(`${s.owner} is not in .env`);
    assertValidSetup(s.setup, s.focus, s.name);
  } catch (err) {
    problems.push(err.message);
  }
}
if (problems.length) {
  console.error(`Refusing to send anything; invalid entries:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`${seeds.length} seed setups valid: ${seeds.map((s) => `${s.name} ${s.setup.join("-")} f${s.focus}`).join(", ")}`);
if (args.check) process.exit(0);
if (existsSync(OUT_FILE) && !args.force) {
  console.error(`Seeds already recorded in ${OUT_FILE}; use --force to hatch another set.`);
  process.exit(1);
}

// ---- 2. encrypt + hatchSeed, one wallet at a time ----
const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
const owners = [...new Set(seeds.map((s) => s.owner))];
const wallets = Object.fromEntries(owners.map((o) => [o, envWallet(o, provider)]));
const balancesBefore = Object.fromEntries(await Promise.all(owners.map(async (o) => [o, (await provider.getBalance(wallets[o].address)).toString()])));
console.log(`rpc ${rpcUrl}  game ${GAME_ADDRESS}`);
for (const o of owners) console.log(`  ${o.replace("_PRIVATE_KEY", "")} ${wallets[o].address}  ${ethers.formatEther(balancesBefore[o])} ETH`);

const record = { kind: "seed-pool", at: new Date().toISOString(), rpcUrl, game: GAME_ADDRESS, seeds: [], balancesBefore };
const sdks = {};
try {
  for (const s of seeds) {
    const w = wallets[s.owner];
    sdks[s.owner] ??= await makeSdk("alpha", { signer: w, rpcUrl });
    const { sdk } = sdks[s.owner];
    assertValidSetup(s.setup, s.focus, s.name); // re-checked right before encrypting
    const enc = await encryptSetup(sdk, w, s.setup, s.focus);
    const { rec, events } = await session.send(w, `hatchSeed ${s.name}`, "hatchSeed", [enc.handles, enc.proof], { extra: { encryptSeconds: enc.seconds } });
    const id = Number(eventsNamed(events, "Hatched")[0].args.id);
    record.seeds.push({ ...s, owner: s.owner.replace("_PRIVATE_KEY", ""), ownerAddress: w.address, id, tx: rec.tx, block: rec.block, gasEstimate: rec.gasEstimate, gasUsed: rec.gasUsed, encryptSeconds: enc.seconds, confirmSeconds: rec.confirmSeconds });
    console.log(`  ${s.name} -> creature ${id}  ${EXPLORER}/tx/${rec.tx}`);
  }
  const counts = await session.read("poolCounts");
  record.poolCounts = { unevolved: Number(counts.unevolved), evolved: Number(counts.evolved), seeds: Number(counts.seeds), players: Number(counts.players) };
  console.log(`pool ${JSON.stringify(record.poolCounts)}`);
} catch (err) {
  record.fatal = shortError(err);
  console.error(`FATAL: ${record.fatal}`);
}
record.txs = session.txs;
record.balancesAfter = Object.fromEntries(await Promise.all(owners.map(async (o) => [o, (await provider.getBalance(wallets[o].address)).toString()])));
writeJson(join(MEASUREMENTS_DIR, `seed-pool-sepolia-${record.at.replace(/[:.]/g, "-")}.json`), record);
if (!record.fatal) writeJson(OUT_FILE, { game: GAME_ADDRESS, at: record.at, seeds: record.seeds.map(({ name, id, owner, ownerAddress, setup, focus, tx, block }) => ({ name, id, owner, ownerAddress, setup, focus, tx, block })) });
for (const o of Object.values(sdks)) o.sdk.terminate?.();
provider.destroy();
process.exit(record.fatal ? 1 : 0);
