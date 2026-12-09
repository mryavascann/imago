// Prints the markdown tables of the "Game on Sepolia (ImagoGame)" section from the raw records.
// Usage: node career-report.mjs --career <career.json> [--seeds <seed-pool.json>] [--split <gas-split.json>]...
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { EXPLORER, parseArgs, stats } from "./lib.mjs";

const argv = process.argv.slice(2);
const args = parseArgs(argv);
const career = JSON.parse(readFileSync(args.career, "utf8"));
const seeds = args.seeds ? JSON.parse(readFileSync(args.seeds, "utf8")) : { txs: [] };
const splitFiles = argv.flatMap((a, i) => (a === "--split" ? [argv[i + 1]] : []));
const split = Object.assign({}, ...splitFiles.map((f) => JSON.parse(readFileSync(f, "utf8")).txs));
const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US"));
const s3 = (x) => (x == null ? "–" : x.toFixed(2));
const range = (v) => {
  const st = stats(v);
  if (!st.n) return "–";
  return st.min === st.max ? fmt(st.min) : `${fmt(st.min)} – ${fmt(st.max)}`;
};

// ---- gas per function kind ----
const kind = (t) => {
  if (t.function === "battle") {
    const evo = /\+ evolve/.test(t.label);
    const settles = /settles/.test(t.label);
    return `battle${evo ? " + evolve" : ""}${settles ? " + settle prev" : " (no previous battle)"}`;
  }
  if (t.function === "settle") return "settle (final; retires)";
  return t.function;
};
const all = [...seeds.txs, ...career.txs];
const groups = new Map();
for (const t of all) {
  const k = kind(t);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(t);
}
console.log("| Function | n | eth_estimateGas | gasUsed | new slots | state gas (est.) | execution gas (est.) | execution % of 2^24 |");
console.log("|---|---|---|---|---|---|---|---|");
for (const [k, ts] of groups) {
  const sp = ts.map((t) => split[t.tx]).filter((x) => x?.newSlots != null);
  console.log(`| \`${k}\` | ${ts.length} | ${range(ts.map((t) => t.gasEstimate))} | ${range(ts.map((t) => t.gasUsed))} | ${sp.length ? range(sp.map((x) => x.newSlots)) : "–"} | ${sp.length ? range(sp.map((x) => x.stateGas)) : "–"} | ${sp.length ? range(sp.map((x) => x.executionGas)) : "–"} | ${sp.length ? range(sp.map((x) => x.executionPctOfCap)) + "%" : "–"} |`);
}

// ---- timings ----
const p1 = career.battles.filter((b) => b.player === "P1");
const allB = career.battles;
const row = (name, f, set = allB) => {
  const st = stats(set.map(f));
  return `| ${name} | ${st.n} | ${s3(st.min)} / ${s3(st.median)} / ${s3(st.max)} |`;
};
console.log("\n| Step (seconds) | n | min / median / max |\n|---|---|---|");
console.log(row("Encrypt setup (5 values, 1 proof)", (b) => b.encryptSeconds));
console.log(row("`battle` submit → receipt (1 conf.)", (b) => b.confirmSeconds));
console.log(row("Receipt → settlement values public-decrypted with proof", (b) => b.publicDecrypt?.secondsFromReceipt));
console.log(row("Receipt → own private view user-decrypted (9 handles)", (b) => b.userDecrypt?.secondsFromReceipt));
console.log(row("Receipt → both", (b) => b.secondsReceiptToBoth));
console.log(row("**Click → result**", (b) => b.clickToResultSeconds));
console.log(row("All txs: submit → receipt", (t) => t.confirmSeconds, career.txs));
console.log(`\nattempts public: ${allB.map((b) => b.publicDecrypt?.attempts).join(",")}  user: ${allB.map((b) => b.userDecrypt?.attempts).join(",")}`);
console.log(`P1 click→result per battle: ${p1.map((b) => b.clickToResultSeconds).join(", ")}`);

// ---- cost ----
const sum = (ts) => ts.reduce((s, t) => s + BigInt(t.costWei), 0n);
const p1txs = career.txs.filter((t) => t.from.toLowerCase() === career.players.P1.toLowerCase());
const p1Career = p1txs.filter((t) => !/revealDice/.test(t.label));
console.log(`\nP1 career txs (hatch..final settle): ${p1Career.length}, gas ${fmt(p1Career.reduce((s, t) => s + t.gasUsed, 0))}, cost ${ethers.formatEther(sum(p1Career))} ETH`);
console.log(`gas prices (gwei): ${[...new Set(career.txs.map((t) => ethers.formatUnits(t.effectiveGasPrice, "gwei")))].sort().slice(0, 3).join(", ")} ... ${[...new Set(career.txs.map((t) => ethers.formatUnits(t.effectiveGasPrice, "gwei")))].sort().slice(-1)}`);
const g = p1Career.reduce((s, t) => s + t.gasUsed, 0);
for (const gw of ["0.001", "1", "10"]) console.log(`  at ${gw} gwei: ${ethers.formatEther(BigInt(g) * ethers.parseUnits(gw, "gwei"))} ETH`);
console.log(`all txs in record: ${career.txs.length}, cost ${ethers.formatEther(sum(career.txs))} ETH; seeds: ${seeds.txs.length} txs, ${ethers.formatEther(sum(seeds.txs))} ETH`);

// ---- ordered tx list ----
console.log("\n| # | From | Function | Tx | estimate | gasUsed | confirm s |\n|---|---|---|---|---|---|---|");
for (const t of career.txs) {
  const who = t.from.toLowerCase() === career.players.P1.toLowerCase() ? "P1" : "P2";
  console.log(`| ${t.n} | ${who} | ${t.label.replace(/^P[12] /, "")} | [\`${t.tx.slice(0, 10)}…\`](${EXPLORER}/tx/${t.tx}) | ${fmt(t.gasEstimate)} | ${fmt(t.gasUsed)} | ${t.confirmSeconds} |`);
}

// ---- battles ----
console.log("\n| Battle id | Who | No. | Opponent | Arena | Setup / focus | Evolve | Result | Public s / tries | View s / tries | Click→result s |\n|---|---|---|---|---|---|---|---|---|---|---|");
for (const b of allB) {
  const v = b.settlement?.values;
  const evo = b.evolve ? `guess ${b.evolve.guessElement}/${b.evolve.guessAffinity} → ${v?.radiant ? "Radiant" : v?.elementRight ? "Plain" : "Scarred"} (element ${v?.element})` : b.evolvedBefore ? "(evolved)" : "–";
  console.log(`| ${b.battleId} | ${b.player}#${b.creature} | ${b.battleNo} | ${b.defenderKind} #${b.defender} | ${b.arena} | ${b.setup.join("-")} f${b.focus} | ${evo} | ${v?.winner === true ? "win" : v?.winner === false ? "loss" : "?"} | ${b.publicDecrypt?.secondsFromReceipt} / ${b.publicDecrypt?.attempts} | ${b.userDecrypt?.secondsFromReceipt} / ${b.userDecrypt?.attempts} | ${b.clickToResultSeconds} |`);
}
