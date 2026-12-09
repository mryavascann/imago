// Prints the markdown tables of the "First game on Sepolia (ImagoGame M2)" section from the raw records.
// Usage: node first-game-report.mjs --run <first-game.json>... [--seeds <seed-pool.json>]... [--backups <backups.json>] [--free <free-play.json>]...
//                                   [--split <*.gas-split.json>]...
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { EXPLORER, stats } from "./lib.mjs";

const argv = process.argv.slice(2);
const many = (flag) => argv.flatMap((a, i) => (a === flag ? [argv[i + 1]] : []));
const load = (f) => JSON.parse(readFileSync(f, "utf8"));
const runs = many("--run").map(load);
const seeds = many("--seeds").map(load);
const backups = many("--backups").map(load);
const free = many("--free").map(load);
const split = Object.assign({}, ...many("--split").map((f) => load(f).txs));
const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US"));
const s2 = (x) => (x == null ? "–" : Number(x).toFixed(2));
const range = (v) => {
  const st = stats(v);
  if (!st.n) return "–";
  return st.min === st.max ? fmt(st.min) : `${fmt(st.min)} – ${fmt(st.max)}`;
};
const CAP = 16_777_216;

// ---- gas per kind ----
const kind = (t) => {
  const l = t.label;
  if (t.function === "hatch") return /hatch\(0\)/.test(l) ? "`hatch(0)` (first game: creature + 2 tutorial seeds)" : "`hatch(1)` (free play)";
  if (t.function === "hatchSeed") return "`hatchSeed` (pool seed)";
  if (t.function === "hatchSeedKind") return "`hatchSeedKind(1, …)` (first-game stock seed)";
  if (t.function === "battle" && /free play/.test(l)) return /settles/.test(l) ? "`battle` free play + settle prev" : "`battle` free play, first battle";
  if (t.function === "settle" && /free play/.test(l)) return "`settle` free play (not final)";
  if (t.function === "battle" && t.defenderKind) {
    // rc records: rival kind and what else the transaction did
    const parts = [`\`battle\` vs ${t.defenderKind}${t.defenderKind === "minted" ? (t.mintedRivalDrawnHere ? " (drawn in this tx)" : " (drawn earlier)") : ""}`];
    if (/\+ evolve/.test(l)) parts.push("evolve");
    if (/end-of-life/.test(l)) parts.push("end-of-life guesses");
    if (t.mintsNextRival) parts.push("mint next rival");
    if (/settles/.test(l)) parts.push("settle prev");
    return parts.join(" + ");
  }
  if (t.function === "battle") {
    if (/vs tutorial1/.test(l)) return "`battle` 1 vs tutorial seed (no previous battle)";
    if (/vs tutorial2/.test(l)) return "`battle` 2 vs tutorial seed + settle 1";
    if (/end-of-life/.test(l)) return "`battle` 6 vs stock seed + end-of-life guesses + settle 5";
    if (/\+ evolve/.test(l)) return "`battle` vs stock seed + evolve + settle prev";
    if (/vs stock/.test(l)) return "`battle` 3–6 vs stock seed + settle prev";
    return "`battle` (free play, first battle)";
  }
  if (t.function === "settle") return "`settle` final (first game: retires 7 creatures, opens 6 dice)";
  if (t.function === "publish") return "`publish` (one chunk, ≤ 50 handles)";
  if (t.function === "battle") return "`battle` (free play)";
  return `\`${t.function}\``;
};
const all = [...seeds.flatMap((s) => s.txs), ...runs.flatMap((r) => r.txs), ...backups.flatMap((b) => b.txs), ...free.flatMap((f) => f.txs)];
const groups = new Map();
for (const t of all) {
  const k = kind(t);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(t);
}
console.log("| Transaction | n | eth_estimateGas | gasUsed | total % of 2^24 | new slots | state gas (est.) | execution gas (est.) | execution % of 2^24 |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const [k, ts] of groups) {
  const sp = ts.map((t) => split[t.tx]).filter((x) => x?.newSlots != null);
  console.log(`| ${k} | ${ts.length} | ${range(ts.map((t) => t.gasEstimate))} | ${range(ts.map((t) => t.gasUsed))} | ${range(ts.map((t) => Number(((t.gasUsed / CAP) * 100).toFixed(1))))}% | ${sp.length ? range(sp.map((x) => x.newSlots)) : "–"} | ${sp.length ? range(sp.map((x) => x.stateGas)) : "–"} | ${sp.length ? range(sp.map((x) => x.executionGas)) : "–"} | ${sp.length ? range(sp.map((x) => x.executionPctOfCap)) + "%" : "–"} |`);
}

// ---- timings ----
const battles = runs.flatMap((r) => r.battles);
const row = (name, f, set = battles) => {
  const st = stats(set.map(f));
  return `| ${name} | ${st.n} | ${s2(st.min)} / ${s2(st.median)} / ${s2(st.max)} |`;
};
console.log("\n| Step (seconds) | n | min / median / max |\n|---|---|---|");
console.log(row("Encrypt setup (5 values, 1 proof)", (b) => b.encryptSeconds));
console.log(row("`battle` submit → receipt (1 confirmation)", (b) => b.confirmSeconds));
console.log(row("Receipt → settlement values public-decrypted with proof", (b) => b.publicDecrypt?.secondsFromReceipt));
console.log(row("Receipt → own private view user-decrypted (m2: 9 handles; rc: 2)", (b) => b.userDecrypt?.secondsFromReceipt));
console.log(row("**Click → result** (encrypt + submit→receipt + receipt→both)", (b) => b.clickToResultSeconds));
console.log(row("Click → result, wall clock incl. eth_estimateGas", (b) => b.clickToResultWallSeconds));
console.log(row("eth_estimateGas before `battle`", (b) => b.estimateSeconds));
const finals = runs.map((r) => r.txs.find((t) => t.function === "settle")).filter(Boolean);
console.log(row("Final `settle` submit → receipt", (t) => t.confirmSeconds, finals));
const chunks = runs.flatMap((r) => r.publish?.chunks ?? []);
console.log(row("`publish`: public decryption with proof (per chunk)", (c) => c.decryptSeconds, chunks));
console.log(row("`publish` submit → receipt", (c) => c.confirmSeconds, chunks));
console.log(row("Chain-only verification (logs + engine)", (r) => r.verification?.seconds, runs));
for (const r of runs) console.log(`run ${r.player.key} (#${r.creature}): click→result per battle ${r.battles.map((b) => b.clickToResultSeconds).join(", ")}; wall clock ${JSON.stringify(r.wallClock ?? "n/a (paused)")}`);

// ---- per run: battles, cost, txs ----
for (const r of runs) {
  console.log(`\n### ${r.player.key} creature ${r.creature} (${r.mode})`);
  console.log("| Battle id | No. | Rival | Arena | Setup / focus | Evolution | Result | Hearts after | Public s / tries | View s / tries | Click→result s |\n|---|---|---|---|---|---|---|---|---|---|---|");
  const settledHearts = (bid) => [...r.battles.flatMap((b) => b.settledEvent ?? []), ...(r.finalSettle?.battleSettled ?? [])].find((e) => e.battleId === bid);
  for (const b of r.battles) {
    const v = b.settlement?.values;
    const cls = v?.radiant ? "Radiant" : v?.elementRight ? "Plain" : "Scarred";
    const evo = b.evolve ? `evolve, guess ${b.evolve.guessElement}/${b.evolve.guessAffinity} → ${cls} (element ${v?.element})` : b.endOfLifeGuesses ? `end-of-life guess ${b.endOfLifeGuesses.guessElement}/${b.endOfLifeGuesses.guessAffinity} → ${cls} (element ${v?.element})` : b.evolvedBefore ? "(evolved)" : "–";
    const se = settledHearts(b.battleId);
    console.log(`| ${b.battleId} | ${b.battleNo} | ${b.defenderKind} #${b.defender} | ${b.arena} | ${b.setup.join("-")} f${b.focus} | ${evo} | ${v?.winner === true ? "win" : v?.winner === false ? "loss" : "?"} | ${se ? se.hearts : "–"} | ${b.publicDecrypt?.secondsFromReceipt} / ${b.publicDecrypt?.attempts} | ${b.userDecrypt?.secondsFromReceipt} / ${b.userDecrypt?.attempts} | ${b.clickToResultSeconds} |`);
  }
  const mine = r.txs.filter((t) => t.from.toLowerCase() === r.player.address.toLowerCase());
  const gas = mine.reduce((s, t) => s + t.gasUsed, 0);
  const wei = mine.reduce((s, t) => s + BigInt(t.costWei), 0n);
  console.log(`\ntxs ${mine.length} ${JSON.stringify(r.summary?.byFunction)}; signatures ${JSON.stringify(r.signatures)}; gas ${fmt(gas)}; cost ${ethers.formatEther(wei)} ETH; gas prices ${[...new Set(mine.map((t) => ethers.formatUnits(t.effectiveGasPrice, "gwei")))].join(", ")} gwei`);
  for (const gw of ["0.001", "1", "10"]) console.log(`  at ${gw} gwei: ${ethers.formatEther(BigInt(gas) * ethers.parseUnits(gw, "gwei"))} ETH`);
  console.log("\n| # | Function | Tx | estimate | gasUsed | confirm s |\n|---|---|---|---|---|---|");
  for (const t of mine) console.log(`| ${t.n} | ${t.label} | [\`${t.tx.slice(0, 10)}…\`](${EXPLORER}/tx/${t.tx}) | ${fmt(t.gasEstimate)} | ${fmt(t.gasUsed)} | ${t.confirmSeconds} |`);
  const ver = r.verification;
  if (ver) {
    console.log(`\nverification: ${ver.summary}; career ${ver.careerOk ? "match" : "DIFFER"} ${JSON.stringify(ver.careerChecks)}`);
    for (const x of ver.battles) console.log(`  ${x.battleId} ${x.defenderKind} weak ${JSON.stringify(x.seedWeakening)} engine ${x.engineWins} settled ${x.settledWins} noWeak ${x.engineWinsWithoutWeakening ?? "-"} view ${x.viewMatchesOwnersDecryption ?? "-"}`);
  }
}
