// Seeds an ImagoGame deployment on Sepolia with fixed, hand-chosen setups from a seeds file.
// Usage: node seed-pool.mjs [--deployment m1|m2|rc] [--file seeds/test-seeds.json] [--count N] [--check] [--force]
//   --file seeds/test-stock.json   first-game stock seeds: the file's "kind" (1) is sent with hatchSeedKind(1, ...)
//   Kind 0 (pool seed, default) uses hatchSeed.
//   Every entry is validated (sum 16, each stat 0..8, focus 0..3, present in VALID_SETUPS, known owner key) BEFORE
//   anything is encrypted; if any entry is invalid nothing is sent (an invalid seed would be popped on-chain).
//   --check: validate only. Writes deployments/sepolia-seeds[-<deployment>][-stock].json (seed ids) and
//   docs/measurements/seed-pool-*.json.
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { ethers } from "ethers";
import { connectProvider, envWallet, EXPLORER, HERE, loadEnv, makeSdk, MEASUREMENTS_DIR, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertValidSetup, DEPLOYMENT_NAME, encryptSetup, eventsNamed, GAME_ADDRESS, Session } from "./game-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const SEEDS_FILE = args.file ? resolve(args.file) : join(HERE, "seeds", "test-seeds.json");
const spec = JSON.parse(readFileSync(SEEDS_FILE, "utf8"));
const kind = Number(spec.kind ?? 0);
if (![0, 1].includes(kind)) throw new Error(`seed kind ${kind}: only 0 (pool) and 1 (first-game stock) can be created`);
if (kind !== 0 && DEPLOYMENT_NAME === "m1") throw new Error("m1 has no seed kinds");
const OUT_FILE = join(HERE, "deployments", `sepolia-seeds${DEPLOYMENT_NAME === "m1" ? "" : `-${DEPLOYMENT_NAME}`}${kind === 1 ? "-stock" : ""}.json`);

// ---- 1. validate everything first ----
// --count N: only the first N entries of the file (e.g. a small first-game stock that runs out)
const seeds = args.count ? spec.seeds.slice(0, Number(args.count)) : spec.seeds;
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
console.log(`${basename(SEEDS_FILE)}: ${seeds.length} seed setups valid (kind ${kind}): ${seeds.map((s) => `${s.name} ${s.setup.join("-")} f${s.focus}`).join(", ")}`);
if (args.check) process.exit(0);
if (existsSync(OUT_FILE) && !args.force) {
  console.error(`Seeds already recorded in ${OUT_FILE}; use --force to hatch another set.`);
  process.exit(1);
}

// ---- 2. encrypt + hatchSeed / hatchSeedKind, one wallet at a time ----
const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
const owners = [...new Set(seeds.map((s) => s.owner))];
const wallets = Object.fromEntries(owners.map((o) => [o, envWallet(o, provider)]));
const balancesBefore = Object.fromEntries(await Promise.all(owners.map(async (o) => [o, (await provider.getBalance(wallets[o].address)).toString()])));
console.log(`rpc ${rpcUrl}  deployment ${DEPLOYMENT_NAME}  game ${GAME_ADDRESS}`);
for (const o of owners) console.log(`  ${o.replace("_PRIVATE_KEY", "")} ${wallets[o].address}  ${ethers.formatEther(balancesBefore[o])} ETH`);

const useKind = kind !== 0;
const record = { kind: "seed-pool", deployment: DEPLOYMENT_NAME, seedKind: kind, file: basename(SEEDS_FILE), count: seeds.length, at: new Date().toISOString(), rpcUrl, game: GAME_ADDRESS, seeds: [], balancesBefore };
const sdks = {};
try {
  for (const s of seeds) {
    const w = wallets[s.owner];
    sdks[s.owner] ??= await makeSdk("alpha", { signer: w, rpcUrl });
    const { sdk } = sdks[s.owner];
    assertValidSetup(s.setup, s.focus, s.name); // re-checked right before encrypting
    const enc = await encryptSetup(sdk, w, s.setup, s.focus);
    const [method, params] = useKind ? ["hatchSeedKind", [kind, enc.handles, enc.proof]] : ["hatchSeed", [enc.handles, enc.proof]];
    const { rec, events } = await session.send(w, `${method}${useKind ? `(${kind})` : ""} ${s.name}`, method, params, { extra: { encryptSeconds: enc.seconds } });
    const id = Number(eventsNamed(events, "Hatched")[0].args.id);
    record.seeds.push({ ...s, owner: s.owner.replace("_PRIVATE_KEY", ""), ownerAddress: w.address, id, tx: rec.tx, block: rec.block, gasEstimate: rec.gasEstimate, gasUsed: rec.gasUsed, encryptSeconds: enc.seconds, confirmSeconds: rec.confirmSeconds });
    console.log(`  ${s.name} -> creature ${id}  ${EXPLORER}/tx/${rec.tx}`);
  }
  const counts = await session.read("poolCounts");
  record.poolCounts = { unevolved: Number(counts.unevolved), evolved: Number(counts.evolved), seeds: Number(counts.seeds), players: Number(counts.players) };
  if (DEPLOYMENT_NAME !== "m1") record.stock = (await session.read("getStock")).map(Number);
  console.log(`pool ${JSON.stringify(record.poolCounts)}${record.stock ? `  stock ${record.stock.join(",")}` : ""}`);
} catch (err) {
  record.fatal = shortError(err);
  console.error(`FATAL: ${record.fatal}`);
}
record.txs = session.txs;
record.balancesAfter = Object.fromEntries(await Promise.all(owners.map(async (o) => [o, (await provider.getBalance(wallets[o].address)).toString()])));
const rawFile = join(MEASUREMENTS_DIR, `seed-pool-sepolia${DEPLOYMENT_NAME === "m1" ? "" : `-${DEPLOYMENT_NAME}`}${kind === 1 ? "-stock" : ""}-${record.at.replace(/[:.]/g, "-")}.json`);
writeJson(rawFile, record);
console.log(`written ${rawFile}`);
if (!record.fatal) writeJson(OUT_FILE, { game: GAME_ADDRESS, kind, at: record.at, seeds: record.seeds.map(({ name, id, owner, ownerAddress, setup, focus, tx, block }) => ({ name, id, owner, ownerAddress, setup, focus, tx, block })) });
for (const o of Object.values(sdks)) o.sdk.terminate?.();
provider.destroy();
process.exit(record.fatal ? 1 : 0);
