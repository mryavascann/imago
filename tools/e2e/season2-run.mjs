// SeasonVaultV2 on Sepolia: the steps a test wallet takes (resumable from the run record; a re-run never drips, buys
// or confirms twice). Keys only through lib.mjs; nothing prints a key. Every step takes --instance trial (default) or
// --instance public (record: deployments/sepolia-season2.json).
//   node season2-run.mjs --step check                                  read-only: wallets, ETH, first games, cUSDT
//   node season2-run.mjs --step treasury --sponsor 100 --reserve 60    deployer mints/wraps, fundReserve, sponsor, confirm
//   node season2-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY    drip (if never), operator, buyTicket, proof, confirm
//   node season2-run.mjs --step noticket --player PLAYER9_PRIVATE_KEY  a wallet without cUSDT: ticket bought, proof false, deleted
//   node season2-run.mjs --step late --player PLAYER5_PRIVATE_KEY --creature <id> --deployment final
//                                                                      one more battle of an existing creature AFTER the end
//   node season2-run.mjs --step standing                               every ticket: standing (late rule) vs the plain sum
//   node season2-run.mjs --step balances --label before                every trial wallet's decrypted cUSDT balance
// Careers are played with: node free-play-run.mjs --deployment final --player <NAME> --battles <k>
import { ethers } from "ethers";
import { connectProvider, deployerWallet, envWallet, makeSdk, parseArgs, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, CUSDT, CUSDT_ABI, measurementFile, parseLogs, send, USDT, USDT_ABI, FAUCET_ART } from "./season-lib.mjs";
import { at, bump, FAUCET, GAME, GAME_ABI, INSTANCE, loadRecord, ownBalance, publicProof, saveRecord, V2_ART } from "./season2-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const step = String(args.step ?? "");
const NAMES = ["DEPLOYER", "PLAYER2", "PLAYER3", "PLAYER4", "PLAYER5", "PLAYER6", "PLAYER7", "PLAYER8", "PLAYER9"];
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const rec = loadRecord();
if (!rec?.vault && step !== "check") throw new Error(`no ${INSTANCE} vault: run season2-deploy.mjs --instance ${INSTANCE} first`);
const vault = rec?.vault ? new ethers.Contract(rec.vault.address, V2_ART.abi, provider) : null;
const token = new ethers.Contract(CUSDT, CUSDT_ABI, provider);
const faucet = new ethers.Contract(FAUCET, FAUCET_ART.abi, provider);
const game = new ethers.Contract(GAME, GAME_ABI, provider);
const out = { kind: `season2-${step}`, at: new Date().toISOString(), rpcUrl, vault: rec?.vault?.address ?? null, txs: [] };
const outFile = measurementFile(`season2-${step}`);
const fail = (m) => {
  throw new Error(m);
};
const short = (keyName) => keyName.replace("_PRIVATE_KEY", "");
function walletFor(keyName) {
  if (!/^[A-Z0-9_]+_PRIVATE_KEY$/.test(keyName)) fail("give --player <NAME>_PRIVATE_KEY");
  return keyName === "DEPLOYER_PRIVATE_KEY" ? deployerWallet(provider) : envWallet(keyName, provider);
}
const sent = async (contract, label, method, params) => {
  const r = await send(out.txs, contract, label, method, params);
  bump(r.receipt);
  return r;
};
async function season() {
  const c = await at(vault, "currentSeason");
  return { open: c.open, season: Number(c.season), start: Number(c.start), end: Number(c.end) };
}

/** Confirms a deposit with its public proof; returns the cleartext. */
async function confirmDeposit(sdk, from, label, depositId, expect) {
  const d = await at(vault, "getDeposit", depositId);
  const p = await publicProof(sdk, [d.paid]);
  const paid = Boolean(p.values[0]);
  if (expect !== undefined && paid !== expect) fail(`${label}: proof says paid=${paid}, expected ${expect}`);
  const { rec: x } = await sent(vault.connect(from), `${label} confirm(${depositId})`, "confirm", [depositId, p.cleartexts, p.proof]);
  return { paid, proofSeconds: p.seconds, attempts: p.attempts, tx: x.tx, gasUsed: x.gasUsed };
}

try {
  if (step === "check") {
    out.wallets = {};
    for (const n of NAMES) {
      let w;
      try {
        w = walletFor(`${n}_PRIVATE_KEY`);
      } catch (e) {
        out.wallets[n] = { missing: true };
        continue;
      }
      const ids = [...(await game.creaturesOf(w.address))].map(Number);
      out.wallets[n] = {
        address: w.address,
        eth: ethers.formatEther(await provider.getBalance(w.address)),
        firstGameOpen: await game.firstGameOpen(w.address),
        creatures: ids.length,
        cusdtHandle: (await token.confidentialBalanceOf(w.address)) !== ethers.ZeroHash,
        dripped: await faucet.claimed(w.address),
      };
    }
    if (vault) {
      out.season = await season();
      out.reserve = (await vault.reserve()).toString();
    }
    console.log(JSON.stringify(out, null, 2));
  } else if (step === "treasury") {
    const d = deployerWallet(provider);
    const sponsor = BigInt(args.sponsor ?? 0) * 1_000_000n;
    const reserve = BigInt(args.reserve ?? 0) * 1_000_000n;
    rec.funding ??= {};
    const t = rec.funding;
    const { sdk } = await makeSdk("alpha", { signer: d, rpcUrl });
    const usdt = new ethers.Contract(USDT, USDT_ABI, d);
    if (!t.wrapped) {
      const need = sponsor + reserve + 3_000_000n; // + one ticket's worth
      await sent(usdt, `USDTMock mint ${need}`, "mint", [d.address, need]);
      const allowance = await at(usdt, "allowance", d.address, CUSDT);
      if (allowance !== 0n) await sent(usdt, "USDTMock approve(cUSDT, 0)", "approve", [CUSDT, 0n]);
      await sent(usdt, "USDTMock approve(cUSDT)", "approve", [CUSDT, need]);
      await sent(token.connect(d), "cUSDT wrap(deployer)", "wrap", [d.address, need]);
      t.wrapped = need.toString();
      saveRecord(rec);
    }
    if (!(await at(token, "isOperator", d.address, rec.vault.address))) {
      await sent(token.connect(d), "deployer setOperator(vault, +6h)", "setOperator", [rec.vault.address, Math.floor(Date.now() / 1000) + 6 * 3600]);
    }
    if (reserve > 0n && !t.reserve) {
      const { receipt, rec: x } = await sent(vault.connect(d), `fundReserve(${reserve})`, "fundReserve", [reserve]);
      const id = Number(parseLogs(vault, receipt).find((e) => e.name === "Deposited").args.depositId);
      t.reserve = { deposit: id, tx: x.tx, gasUsed: x.gasUsed, confirm: await confirmDeposit(sdk, d, "reserve", id, true) };
      saveRecord(rec);
    }
    if (sponsor > 0n && !t.sponsor) {
      const s = await season();
      if (!s.open) fail("sponsor needs an open season (wait for genesis)");
      const { receipt, rec: x } = await sent(vault.connect(d), `sponsor(${sponsor})`, "sponsor", [sponsor]);
      const id = Number(parseLogs(vault, receipt).find((e) => e.name === "Deposited").args.depositId);
      t.sponsor = { season: s.season, deposit: id, tx: x.tx, gasUsed: x.gasUsed, confirm: await confirmDeposit(sdk, d, "sponsor", id, true) };
      saveRecord(rec);
    }
    out.treasury = t;
    out.reserveNow = (await at(vault, "reserve")).toString();
    const s = await season();
    out.seasonInfo = Object.fromEntries(Object.entries((await at(vault, "seasonInfo", s.season)).toObject()).map(([k, v]) => [k, v.toString()]));
    console.log(JSON.stringify({ reserve: out.reserveNow, season: s.season, pool: out.seasonInfo.pool, seed: out.seasonInfo.seed }, null, 2));
  } else if (step === "ticket" || step === "noticket") {
    const keyName = String(args.player ?? "");
    const w = walletFor(keyName);
    const n = short(keyName);
    rec.wallets ??= {};
    const r = (rec.wallets[n] ??= { address: w.address });
    const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
    const s = await season();
    if (!s.open) fail("no open season");
    if (step === "ticket" && n !== "DEPLOYER" && !(await at(faucet, "claimed", w.address))) {
      const { rec: x } = await sent(faucet.connect(w), `${n} drip`, "drip", []);
      r.drip = { tx: x.tx, gasUsed: x.gasUsed };
      saveRecord(rec);
    }
    if (!r.buy) {
      r.balanceBefore = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
      const price = BigInt(rec.params.price);
      if (step === "noticket" && BigInt(r.balanceBefore) >= price) fail(`${n} holds ${r.balanceBefore} cUSDT units: pick a wallet without tokens`);
      if (step === "ticket" && BigInt(r.balanceBefore) < price) fail(`${n} holds only ${r.balanceBefore} cUSDT units and cannot drip again`);
    }
    let t = await at(vault, "ticketOf", s.season, w.address);
    if (Number(t.state) === 0 && !r.done?.[s.season]) {
      if (!(await at(token, "isOperator", w.address, rec.vault.address))) {
        const { rec: x } = await sent(token.connect(w), `${n} setOperator(vault, +6h)`, "setOperator", [rec.vault.address, Math.floor(Date.now() / 1000) + 6 * 3600]);
        r.operator = { tx: x.tx, gasUsed: x.gasUsed };
      }
      if (r.buy && r.buy.season !== s.season) (r.earlier ??= []).push({ buy: r.buy, confirm: r.confirm, final: r.final }); // a later season's ticket
      const { rec: x, receipt } = await sent(vault.connect(w), `${n} buyTicket`, "buyTicket", []);
      const ev = parseLogs(vault, receipt).find((e) => e.name === "Deposited");
      r.buy = { season: s.season, tx: x.tx, gasUsed: x.gasUsed, depositId: Number(ev.args.depositId), order: Number(ev.args.order), startIndex: Number(ev.args.startIndex), at: Date.now() };
      saveRecord(rec);
      t = await at(vault, "ticketOf", s.season, w.address);
    }
    if (Number(t.state) === 1) {
      r.confirm = await confirmDeposit(sdk, w, n, Number(t.depositId), step === "ticket");
      r.proofSecondsFromBuy = r.buy?.at ? Number(((Date.now() - r.buy.at) / 1000).toFixed(1)) : null;
      (r.done ??= {})[s.season] = true;
      saveRecord(rec);
    }
    t = await at(vault, "ticketOf", s.season, w.address);
    const list = [...(await at(vault, "ticketList", s.season))];
    r.final = { season: s.season, state: ["None", "Pending", "Confirmed"][Number(t.state)], inTicketList: list.includes(w.address) };
    if (step === "ticket") r.balanceAfter = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
    saveRecord(rec);
    out.wallet = r;
    console.log(`    ${n}: ticket ${r.final.state}, listed ${r.final.inTicketList}${r.balanceAfter ? `, cUSDT ${Number(r.balanceAfter) / 1e6}` : ""}`);
    if (step === "noticket" && (r.final.state !== "None" || r.final.inTicketList)) fail("an unpaid wallet kept a ticket");
    if (step === "ticket" && r.final.state !== "Confirmed") fail("ticket not confirmed");
  } else if (step === "late") {
    const { encryptSetup, NO_EVOLVE, eventsNamed } = await import("./game-lib.mjs");
    const keyName = String(args.player ?? "");
    const w = walletFor(keyName);
    const id = Number(args.creature);
    const s0 = rec.params;
    const end = Number(s0.genesis) + Number(s0.firstLength); // season 0's end
    const now = (await provider.getBlock("latest")).timestamp;
    if (now < end) fail(`season 0 ends at ${end} (in ${end - now}s): a late battle must come after it`);
    const c = await at(game, "getCreature", id);
    if (c.owner !== w.address) fail(`creature ${id} is not ${short(keyName)}'s`);
    const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
    const before = await at(vault, "standing", 0, w.address);
    const enc = await encryptSetup(sdk, w, [4, 4, 4, 4], 1);
    const pending = Number(await at(game, "pendingBattle", id));
    if (pending) fail(`creature ${id} has an unsettled battle ${pending}; settle it first`);
    const { receipt, rec: x } = await sent(game.connect(w), `${short(keyName)} late battle (creature ${id})`, "battle", [id, enc.handles, enc.proof, NO_EVOLVE, "0x", "0x"]);
    void eventsNamed;
    const after = await at(vault, "standing", 0, w.address);
    const lastActive = Number((await at(game, "getCreature", id)).lastActive);
    out.late = { creature: id, tx: x.tx, gasUsed: x.gasUsed, block: receipt.blockNumber, end, lastActive, standingBefore: { scoreX2: Number(before.scoreX2), played: before.played }, standingAfter: { scoreX2: Number(after.scoreX2), played: after.played } };
    rec.late = out.late;
    saveRecord(rec);
    console.log(JSON.stringify(out.late, null, 2));
  } else if (step === "balances") {
    // every trial wallet's own cUSDT balance, user-decrypted with its own permit; stored under --label
    const label = String(args.label ?? "now");
    const names = Object.keys(rec.wallets ?? {});
    if (!names.includes("DEPLOYER")) names.push("DEPLOYER");
    out.balances = {};
    for (const n of names) {
      const w = walletFor(`${n}_PRIVATE_KEY`);
      const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
      out.balances[n] = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
      sdk.terminate?.();
    }
    (rec.balances ??= {})[label] = { at: new Date().toISOString(), ...out.balances };
    saveRecord(rec);
    console.log(JSON.stringify(out.balances));
  } else if (step === "standing") {
    const sIdx = Number(args.season ?? 0);
    const { end } = await (async () => ({ end: Number((await at(vault, "seasonWindow", sIdx)).end) }))();
    out.standings = [];
    for (const wAddr of [...(await at(vault, "ticketList", sIdx))]) {
      const st = await at(vault, "standing", sIdx, wAddr);
      const creatures = [];
      let plain = 0;
      for (const id of [...st.creatures].map(Number)) {
        const c = await at(game, "getCreature", id);
        plain += Number(c.scoreX2);
        creatures.push({ id, scoreX2: Number(c.scoreX2), battles: Number(c.battlesPlayed), evo: Number(c.evoClass), lastActive: Number(c.lastActive), late: Number(c.lastActive) >= end, settled: c.lastBattleSettled });
      }
      const name = Object.entries(rec.wallets ?? {}).find(([, v]) => v.address.toLowerCase() === wAddr.toLowerCase())?.[0] ?? wAddr;
      out.standings.push({ name, wallet: wAddr, scoreX2: Number(st.scoreX2), withoutLateRule: plain, radiant: Number(st.radiant), scarred: Number(st.scarred), played: st.played, unsettled: Number(st.unsettled), creatures });
    }
    console.log(JSON.stringify(out.standings, null, 2));
  } else {
    fail("unknown --step (check | treasury | ticket | noticket | late | standing)");
  }
} catch (err) {
  out.fatal = shortError(err);
  console.error(`FATAL: ${out.fatal}`);
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
