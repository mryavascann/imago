// Deploys a SeasonVaultV3 to Sepolia, and (public only) publishes it to the site.
//
//   node season3-deploy.mjs [--instance trial] [--first-length <s>] [--length <s>] [--genesis <unix> | --round <s>]
//       the TRIAL vault: defaults first season 1500 s, later seasons 480 s, genesis = the next multiple of --round
//       (default 300 s) at least 180 s away. Record: tools/e2e/deployments/sepolia-season3-trial.json.
//
//   node season3-deploy.mjs --instance public --genesis <unix | ISO with zone> [--first-length <s>] [--length <s>]
//       the PUBLIC vault (the one the live site switches to). Every constructor parameter except the clock is read
//       from the public V2 vault 0xd230a1CD… on chain (price, careers, maxTickets, paidBps, seedPerSeason, the bands
//       and weights, game, token) and checked against its record sepolia-season2.json; treasury = the deployer (also
//       V2's treasury). Genesis is required and must be in the future; lengths default to 86400 s each (say them
//       explicitly anyway). Record: tools/e2e/deployments/sepolia-season3.json. The site does not see it yet.
//
//   node season3-deploy.mjs --instance public --publish --i-know-season-0-is-paid
//       writes into deployments/sepolia.json exactly: seasonVault (the V3), seasonDeployBlock (its block),
//       seasonVaultKind "call", seasonNumberOffset 1, seasonEarlier [{ vault: <V2>, deployBlock: <V2's block>,
//       numberOffset: 0 }]; and REMOVES seasonLastIndex and seasonNextOpensAt (the V2 vault's entry limit, which
//       kept the site from selling V2 seasons after Season 0); seasonFaucet and seasonToken stay. Refuses unless the flag is given AND a chain read
//       shows the V2 vault's season 0 finalized with every paid rank paid.
//
//   --instance rehearsal: the same code path as public, its own record sepolia-season3-rehearsal.json, and
//       `--publish-to <path>` instead of `--publish`: the keys go into a COPY of deployments/sepolia.json at <path>
//       (made from the real file if <path> does not exist; never the real file). `--gate-vault <address>` (rehearsal
//       only) runs the season-0-paid check on another vault (e.g. the rehearsal vault itself once its season 0 is
//       closed), since the real V2 season 0 is still open while rehearsing.
//
// Re-running a deploy does not deploy again (use --force to replace a rehearsal or public record before publishing).
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { connectProvider, deployerWallet, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, CUSDT, link, measurementFile } from "./season-lib.mjs";
import {
  at,
  ethers,
  FAUCET,
  GAME,
  INSTANCE,
  isRootDeployment,
  loadRecord,
  parseTime,
  PUBLIC_PATH,
  RECORD_FILE,
  ROOT_DEPLOYMENT,
  saveRecord,
  season0Paid,
  V2_PARAMS,
  V2_PUBLIC,
  v2PublicConstructor,
  V3_ART,
} from "./season3-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const publishing = Boolean(args.publish || args["publish-to"]);
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const deployer = deployerWallet(provider);
const out = { kind: `season3-${publishing ? "publish" : "deploy"}-${INSTANCE}`, instance: INSTANCE, at: new Date().toISOString(), rpcUrl, txs: [] };
const outFile = measurementFile(`season3-${publishing ? "publish" : "deploy"}-${INSTANCE}`);
const done = (m) => Object.assign(new Error(m), { done: true });
const str = (p) => ({ ...p, price: p.price.toString(), seedPerSeason: p.seedPerSeason.toString() });
/** The V2 vault's entry limit keys (web: seasonLastIndex, seasonNextOpensAt): --publish removes them. */
const REMOVED_KEYS = ["seasonLastIndex", "seasonNextOpensAt"];

/** The five keys, written into `target` (the real file for public, a copy for rehearsal). */
async function publish(target) {
  const rec = loadRecord();
  if (!rec?.vault) throw new Error(`no ${INSTANCE} V3 vault to publish: deploy it first`);
  // 1. the gate: the flag AND a chain read of season 0 on the V2 vault (rehearsal: optionally another vault)
  const gateVault = INSTANCE === "rehearsal" && args["gate-vault"] ? ethers.getAddress(String(args["gate-vault"])) : V2_PUBLIC;
  const gate = await season0Paid(provider, gateVault);
  out.gate = { flag: Boolean(args["i-know-season-0-is-paid"]), ...gate };
  console.log(`  gate: season 0 of ${gateVault}: finalized ${gate.finalized}, ranked ${gate.ranked}, paid ${gate.paidDone}/${gate.paidTotal}, phase ${gate.phase}`);
  if (!args["i-know-season-0-is-paid"]) throw new Error("refusing to publish: give --i-know-season-0-is-paid (and close and pay Season 0 on V2 first)");
  if (!gate.ok) throw new Error(`refusing to publish: season 0 of ${gateVault} is not finalized with every paid rank paid (${JSON.stringify(gate)})`);
  // 2. the V3 vault on chain is the one recorded, with the recorded clock and V2's economics
  const v3 = new ethers.Contract(rec.vault.address, V3_ART.abi, provider);
  const v2c = await v2PublicConstructor(provider);
  const [genesis, firstLength, length, price, token, treasury, reserve] = await Promise.all(["genesis", "firstLength", "length", "price", "token", "treasury", "reserve"].map((m) => at(v3, m)));
  if (Number(genesis) !== rec.params.genesis || Number(firstLength) !== rec.params.firstLength || Number(length) !== rec.params.length) throw new Error("the V3 clock on chain differs from its record");
  if (BigInt(price) !== v2c.params.price || token.toLowerCase() !== v2c.token.toLowerCase() || treasury.toLowerCase() !== deployer.address.toLowerCase()) throw new Error("the V3 vault on chain does not match V2's economics or the deployer as treasury");
  out.reserve = reserve.toString();
  if (BigInt(reserve) === 0n) console.log("  warning: the V3 reserve is 0 (run season3-run.mjs --step treasury --reserve N first)");
  // 3. the file
  const root = JSON.parse(readFileSync(target, "utf8"));
  if (String(root.seasonToken ?? "").toLowerCase() !== CUSDT.toLowerCase() || String(root.seasonFaucet ?? "").toLowerCase() !== FAUCET.toLowerCase()) throw new Error(`${target}: seasonToken / seasonFaucet are not cUSDT / the faucet the V3 vault uses`);
  if (String(root.seasonVault).toLowerCase() === V2_PUBLIC.toLowerCase() && root.seasonDeployBlock !== v2c.deployBlock) throw new Error(`${target}: seasonDeployBlock ${root.seasonDeployBlock} is not V2's block ${v2c.deployBlock}`);
  if (![V2_PUBLIC.toLowerCase(), rec.vault.address.toLowerCase()].includes(String(root.seasonVault).toLowerCase())) throw new Error(`${target}: seasonVault ${root.seasonVault} is neither the V2 vault nor this V3 vault`);
  const before = { ...root };
  Object.assign(root, {
    seasonVault: rec.vault.address,
    seasonDeployBlock: rec.vault.block,
    seasonVaultKind: "call",
    seasonNumberOffset: 1,
    seasonEarlier: [{ vault: V2_PUBLIC, deployBlock: v2c.deployBlock, numberOffset: 0 }],
  });
  // the V2 vault's entry limit (its last enterable season, and when the next one opens) ends with the switch
  for (const k of REMOVED_KEYS) delete root[k];
  writeFileSync(target, JSON.stringify(root, null, 2) + "\n", "utf8");
  out.target = target;
  out.changed = Object.keys(root).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(root[k]));
  out.written = Object.fromEntries(out.changed.map((k) => [k, root[k]]));
  out.removed = REMOVED_KEYS.filter((k) => k in before);
  rec.published = [...(rec.published ?? []), { at: out.at, target: INSTANCE === "public" ? "deployments/sepolia.json" : target, gate: out.gate, keys: out.written, removed: out.removed }];
  saveRecord(rec);
  console.log(`  published ${rec.vault.address} (block ${rec.vault.block}) into ${target}; keys changed: ${out.changed.join(", ") || "none"}; keys removed: ${out.removed.join(", ") || "none"}`);
}

try {
  if (publishing) {
    if (INSTANCE === "trial") throw new Error("the trial vault is never published");
    if (INSTANCE === "public") {
      if (args["publish-to"]) throw new Error("public: --publish writes deployments/sepolia.json; --publish-to is for --instance rehearsal");
      if (args["gate-vault"]) throw new Error("public: --gate-vault is not allowed (the gate is the V2 vault)");
      await publish(ROOT_DEPLOYMENT);
    } else {
      if (args.publish) throw new Error("rehearsal: use --publish-to <path> (a copy), not --publish");
      const target = resolve(String(args["publish-to"]));
      if (isRootDeployment(target)) throw new Error("rehearsal: --publish-to must not be deployments/sepolia.json itself");
      if (!existsSync(target)) {
        copyFileSync(ROOT_DEPLOYMENT, target);
        console.log(`  copied deployments/sepolia.json to ${target}`);
      }
      await publish(target);
    }
    throw done("published");
  }

  const rec = loadRecord();
  if (rec?.vault && !(PUBLIC_PATH && args.force && !rec.published)) {
    console.log(`  ${INSTANCE} vault already at ${rec.vault.address} (block ${rec.vault.block})${PUBLIC_PATH ? `; publish it with ${INSTANCE === "public" ? "--publish" : "--publish-to <path>"}` : ""}`);
    out.vault = rec.vault;
    throw done("already deployed");
  }
  const now = (await provider.getBlock("latest")).timestamp;
  let firstLength, length, genesis, params, game, token;
  if (INSTANCE === "trial") {
    firstLength = Number(args["first-length"] ?? 1500);
    length = Number(args.length ?? 480);
    const round = Number(args.round ?? 300);
    genesis = args.genesis != null ? Number(args.genesis) : Math.ceil((now + 180) / round) * round;
    params = V2_PARAMS;
    game = GAME;
    token = CUSDT;
  } else {
    if (args.genesis == null || args.genesis === true) throw new Error(`${INSTANCE}: give --genesis <unix seconds | ISO time with zone> (no default)`);
    genesis = parseTime(args.genesis);
    if (genesis < now + 120) throw new Error(`${INSTANCE}: genesis ${new Date(genesis * 1000).toISOString()} is not at least 2 minutes in the future (chain time ${new Date(now * 1000).toISOString()})`);
    firstLength = Number(args["first-length"] ?? 86400);
    length = Number(args.length ?? 86400);
    if (!(firstLength > 0 && length > 0)) throw new Error("lengths must be positive seconds");
    const v2c = await v2PublicConstructor(provider);
    if (v2c.treasury.toLowerCase() !== deployer.address.toLowerCase()) throw new Error(`V2's treasury ${v2c.treasury} is not the deployer`);
    if (v2c.game.toLowerCase() !== GAME.toLowerCase()) throw new Error(`V2's game ${v2c.game} is not deployments/sepolia.json's game ${GAME}`);
    params = v2c.params;
    game = v2c.game;
    token = v2c.token;
    out.fromV2 = { vault: V2_PUBLIC, deployBlock: v2c.deployBlock, params: str(params), game, token, treasury: v2c.treasury };
    if (INSTANCE === "public") {
      const root = JSON.parse(readFileSync(ROOT_DEPLOYMENT, "utf8"));
      if (root.seasonVaultKind === "call" && !args.force) throw new Error(`deployments/sepolia.json already points at a V3 vault (${root.seasonVault})`);
    }
  }
  const config = { ...params, genesis, firstLength, length };
  console.log(`  deploying SeasonVaultV3 (${INSTANCE}): genesis ${new Date(genesis * 1000).toISOString()}, first season ${firstLength} s, then ${length} s; price ${params.price}, careers ${params.careers}, max ${params.maxTickets}, paid ${params.paidBps} bps, seed ${params.seedPerSeason}`);
  const f = new ethers.ContractFactory(V3_ART.abi, V3_ART.bytecode, deployer);
  const t0 = performance.now();
  const c = await f.deploy(game, token, deployer.address, config); // contract creation: exempt from the 14 M rule (code deposit)
  const receipt = await c.deploymentTransaction().wait(1);
  const address = await c.getAddress();
  const size = (V3_ART.deployedBytecode.length - 2) / 2;
  const vault = { address, tx: receipt.hash, block: receipt.blockNumber, gasUsed: Number(receipt.gasUsed), seconds: Number(((performance.now() - t0) / 1000).toFixed(1)), genesis, genesisUtc: new Date(genesis * 1000).toISOString(), firstLength, length, firstEndUtc: new Date((genesis + firstLength) * 1000).toISOString(), runtimeBytes: size };
  out.txs.push({ label: "SeasonVaultV3 deploy", ...vault });
  out.vault = vault;
  console.log(`  [deploy] SeasonVaultV3 (${INSTANCE}) at ${address}  block ${receipt.blockNumber}  tx ${receipt.hash}  gas ${receipt.gasUsed}  genesis ${vault.genesisUtc}  season 0 ends ${vault.firstEndUtc}`);
  const previous = rec?.vault ? [...(rec.previous ?? []), rec.vault] : undefined;
  saveRecord({ kind: `season3-${INSTANCE}`, chainId: 11155111, game, token, faucet: FAUCET, treasury: deployer.address, params: { ...str(params), genesis, firstLength, length }, ...(out.fromV2 ? { paramsFrom: `public V2 vault ${V2_PUBLIC} (chain reads, checked against sepolia-season2.json)` } : {}), vault, ...(previous ? { previous } : {}), links: { vault: link("address", address) } });
  console.log(`  record ${RECORD_FILE}`);
} catch (err) {
  if (!err.done) {
    out.fatal = shortError(err);
    console.error(`FATAL: ${out.fatal}`);
  }
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
