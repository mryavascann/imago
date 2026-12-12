// SeasonVaultV3 (trial) on Sepolia: the steps a test wallet takes (resumable from the run record; a re-run never
// drips, buys or confirms twice). Keys only through lib.mjs; nothing prints a key.
//   node season3-run.mjs --step check                                   read-only: wallets, ETH, first games, cUSDT
//   node season3-run.mjs --step treasury --sponsor 100 --reserve 60     deployer mints/wraps, fundReserve, sponsor, confirm
//   node season3-run.mjs --step fund --player PLAYER2_PRIVATE_KEY --amount 10
//                                                                       deployer mints USDTMock and wraps cUSDT TO the wallet
//   node season3-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY     ONE player transaction: encrypt the price for
//                                                                       the token, token.confidentialTransferAndCall(vault,
//                                                                       …); then the proof and confirm (anyone)
//   node season3-run.mjs --step ticket-op --player PLAYER6_PRIVATE_KEY  the operator route (setOperator + buyTicket), as V2
//   node season3-run.mjs --step refused --player PLAYER9_PRIVATE_KEY [--amount <units>]
//                                                                       transfer-and-call that must NOT become a ticket (no
//                                                                       cUSDT, or a wrong amount): proof false, the token's
//                                                                       own events show what moved and what came back, the
//                                                                       wallet's balance is unchanged, confirm deletes it
//   node season3-run.mjs --step standing [--season n]                   every ticket's standing (late rule) vs the plain sum
//   node season3-run.mjs --step balances --label before                 every trial wallet's decrypted cUSDT balance
// Careers are played with: node free-play-run.mjs --deployment final --player <NAME> --battles <k>
import { connectProvider, deployerWallet, envWallet, makeSdk, parseArgs, secondsSince, shortError, writeJson } from "./lib.mjs";
import { assertSepolia, CUSDT, CUSDT_ABI, FAUCET_ART, measurementFile, parseLogs, send, USDT, USDT_ABI } from "./season-lib.mjs";
import { at, bump, CUSDT_CALL_ABI, ethers, FAUCET, GAME, GAME_ABI, loadRecord, ownBalance, publicProof, saveRecord, TRANSFER_AND_CALL, V3_ART } from "./season3-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const step = String(args.step ?? "");
const NAMES = ["DEPLOYER", "PLAYER2", "PLAYER3", "PLAYER4", "PLAYER5", "PLAYER6", "PLAYER7", "PLAYER8", "PLAYER9"];
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const rec = loadRecord();
if (!rec?.vault && step !== "check") throw new Error("no trial V3 vault: run season3-deploy.mjs first");
const vault = rec?.vault ? new ethers.Contract(rec.vault.address, V3_ART.abi, provider) : null;
const token = new ethers.Contract(CUSDT, [...CUSDT_ABI, ...CUSDT_CALL_ABI], provider);
const faucet = new ethers.Contract(FAUCET, FAUCET_ART.abi, provider);
const game = new ethers.Contract(GAME, GAME_ABI, provider);
const out = { kind: `season3-${step}`, at: new Date().toISOString(), rpcUrl, vault: rec?.vault?.address ?? null, txs: [] };
const outFile = measurementFile(`season3-${step}`);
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

/** User-decrypts handles the wallet is allowed on (0n for the zero handle). */
async function decryptOwn(sdk, handles) {
  const real = handles.filter((h) => BigInt(h) !== 0n);
  const values = {};
  if (real.length) {
    for (let k = 0; ; k++) {
      try {
        const r = await sdk.decryption.decryptValues(real.map((h) => ({ encryptedValue: h, contractAddress: CUSDT })));
        for (const h of real) values[h] = BigInt(r[Object.keys(r).find((x) => x.toLowerCase() === h.toLowerCase())]);
        break;
      } catch (err) {
        if (k >= 30) throw err;
        await new Promise((res) => setTimeout(res, 2000));
      }
    }
  }
  return handles.map((h) => (BigInt(h) === 0n ? 0n : values[h]));
}

/** The one-transaction ticket: encrypt `amount` for the token (user = wallet), then transfer-and-call to the vault. */
async function transferAndCall(sdk, w, n, amount) {
  const t0 = performance.now();
  const enc = await sdk.encrypt({ values: [{ type: "euint64", value: amount }], contractAddress: CUSDT, userAddress: w.address });
  const encryptSeconds = secondsSince(t0);
  const { rec: x, receipt } = await sent(token.connect(w), `${n} cUSDT.confidentialTransferAndCall(vault, ${amount}) [one tx]`, TRANSFER_AND_CALL, [rec.vault.address, enc.encryptedValues[0], enc.inputProof, "0x"]);
  const ev = parseLogs(vault, receipt).find((e) => e.name === "Deposited");
  const transfers = receipt.logs
    .filter((l) => l.address.toLowerCase() === CUSDT.toLowerCase())
    .map((l) => {
      try {
        return token.interface.parseLog(l);
      } catch {
        return null;
      }
    })
    .filter((e) => e?.name === "ConfidentialTransfer")
    .map((e) => ({ from: e.args.from, to: e.args.to, amount: e.args.amount }));
  return { x, receipt, ev, transfers, encryptSeconds };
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
      const need = sponsor + reserve;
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
  } else if (step === "fund") {
    const d = deployerWallet(provider);
    const w = walletFor(String(args.player ?? ""));
    const n = short(String(args.player));
    const amount = BigInt(Math.round(Number(args.amount ?? 10) * 1e6));
    const usdt = new ethers.Contract(USDT, USDT_ABI, d);
    await sent(usdt, `USDTMock mint ${amount}`, "mint", [d.address, amount]);
    const allowance = await at(usdt, "allowance", d.address, CUSDT);
    if (allowance !== 0n) await sent(usdt, "USDTMock approve(cUSDT, 0)", "approve", [CUSDT, 0n]);
    await sent(usdt, "USDTMock approve(cUSDT)", "approve", [CUSDT, amount]);
    await sent(token.connect(d), `cUSDT wrap(${n}, ${amount})`, "wrap", [w.address, amount]);
    rec.wallets ??= {};
    ((rec.wallets[n] ??= { address: w.address }).funded ??= []).push({ amount: amount.toString(), txs: out.txs.map((t) => t.tx) });
    saveRecord(rec);
  } else if (step === "ticket" || step === "ticket-op") {
    const keyName = String(args.player ?? "");
    const w = walletFor(keyName);
    const n = short(keyName);
    rec.wallets ??= {};
    const r = (rec.wallets[n] ??= { address: w.address });
    const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
    const s = await season();
    if (!s.open) fail("no open season");
    const price = BigInt(rec.params.price);
    let t = await at(vault, "ticketOf", s.season, w.address);
    if (Number(t.state) === 0 && !r.done?.[s.season]) {
      r.balanceBefore = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
      if (BigInt(r.balanceBefore) < price && !(await at(faucet, "claimed", w.address))) {
        const { rec: x } = await sent(faucet.connect(w), `${n} drip`, "drip", []);
        r.drip = { tx: x.tx, gasUsed: x.gasUsed };
        r.balanceBefore = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
      }
      if (BigInt(r.balanceBefore) < price) fail(`${n} holds only ${r.balanceBefore} cUSDT units: run --step fund first`);
      if (step === "ticket") {
        const { x, ev, transfers, encryptSeconds } = await transferAndCall(sdk, w, n, price);
        r.route = "transfer-and-call";
        r.buy = { season: s.season, tx: x.tx, gasUsed: x.gasUsed, gasEstimate: x.gasEstimate, encryptSeconds, txSeconds: x.seconds, depositId: Number(ev.args.depositId), order: Number(ev.args.order), startIndex: Number(ev.args.startIndex), paidHandle: ev.args.paid, playerTransactions: 1, at: Date.now() };
        const [sentAmt, refund] = await decryptOwn(sdk, transfers.map((e) => e.amount));
        r.buy.tokenTransfers = transfers.map((e, i) => ({ from: e.from, to: e.to, amount: [sentAmt, refund][i]?.toString() }));
      } else {
        r.route = "operator";
        let playerTxs = 1;
        if (!(await at(token, "isOperator", w.address, rec.vault.address))) {
          const { rec: x } = await sent(token.connect(w), `${n} setOperator(vault, +6h)`, "setOperator", [rec.vault.address, Math.floor(Date.now() / 1000) + 6 * 3600]);
          r.operator = { tx: x.tx, gasUsed: x.gasUsed };
          playerTxs = 2;
        }
        const { rec: x, receipt } = await sent(vault.connect(w), `${n} buyTicket`, "buyTicket", []);
        const ev = parseLogs(vault, receipt).find((e) => e.name === "Deposited");
        r.buy = { season: s.season, tx: x.tx, gasUsed: x.gasUsed, depositId: Number(ev.args.depositId), order: Number(ev.args.order), startIndex: Number(ev.args.startIndex), playerTransactions: playerTxs, at: Date.now() };
      }
      saveRecord(rec);
      t = await at(vault, "ticketOf", s.season, w.address);
    }
    if (Number(t.state) === 1) {
      r.confirm = await confirmDeposit(sdk, w, n, Number(t.depositId), true);
      r.proofSecondsFromBuy = r.buy?.at ? Number(((Date.now() - r.buy.at) / 1000).toFixed(1)) : null;
      (r.done ??= {})[s.season] = true;
      saveRecord(rec);
    }
    t = await at(vault, "ticketOf", s.season, w.address);
    const list = [...(await at(vault, "ticketList", s.season))];
    r.final = { season: s.season, state: ["None", "Pending", "Confirmed"][Number(t.state)], inTicketList: list.includes(w.address) };
    r.balanceAfter = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
    if (r.balanceBefore && BigInt(r.balanceBefore) - BigInt(r.balanceAfter) !== price) fail(`${n}: balance went ${r.balanceBefore} -> ${r.balanceAfter}, expected -${price}`);
    saveRecord(rec);
    out.wallet = r;
    console.log(`    ${n} (${r.route}): ticket ${r.final.state}, listed ${r.final.inTicketList}, cUSDT ${Number(r.balanceBefore) / 1e6} -> ${Number(r.balanceAfter) / 1e6}`);
    if (r.final.state !== "Confirmed") fail("ticket not confirmed");
  } else if (step === "refused") {
    // --fresh: a throwaway wallet made here (never in .env, its key never leaves this process) that has never held
    // cUSDT, as a first-time visitor of the site; the deployer gives it 0.01 ETH for gas. Single run only.
    const fresh = Boolean(args.fresh);
    let w;
    if (fresh) {
      w = ethers.Wallet.createRandom().connect(provider);
      const tx = await deployerWallet(provider).sendTransaction({ to: w.address, value: ethers.parseEther("0.01") });
      const receipt = await tx.wait(1);
      bump(receipt);
      out.txs.push({ label: "deployer -> fresh wallet 0.01 ETH", tx: tx.hash, gasUsed: Number(receipt.gasUsed) });
    } else w = walletFor(String(args.player ?? ""));
    const n = fresh ? `FRESH_${w.address.slice(2, 8)}` : short(String(args.player));
    if (fresh && (await token.confidentialBalanceOf(w.address)) !== ethers.ZeroHash) fail("fresh wallet has a balance handle");
    rec.refused ??= {};
    const s = await season();
    if (!s.open) fail("no open season");
    const amount = args.amount != null ? BigInt(args.amount) : BigInt(rec.params.price);
    const key = `${n}-${amount}`;
    const r = (rec.refused[key] ??= { wallet: n, address: w.address, amount: amount.toString() });
    const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
    let t = await at(vault, "ticketOf", s.season, w.address);
    if (!r.buy) {
      if (Number(t.state) !== 0) fail(`${n} already has a ticket in season ${s.season}`);
      r.balanceBefore = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
      if (amount === BigInt(rec.params.price) && BigInt(r.balanceBefore) >= amount) fail(`${n} holds ${r.balanceBefore} units: the exact price would buy a real ticket (give --amount or another wallet)`);
      const { x, ev, transfers, encryptSeconds } = await transferAndCall(sdk, w, n, amount);
      const amounts = await decryptOwn(sdk, transfers.map((e) => e.amount));
      r.buy = { season: s.season, tx: x.tx, gasUsed: x.gasUsed, encryptSeconds, depositId: Number(ev.args.depositId), tokenTransfers: transfers.map((e, i) => ({ from: e.from, to: e.to, amount: amounts[i].toString() })) };
      saveRecord(rec);
      t = await at(vault, "ticketOf", s.season, w.address);
    }
    if (Number(t.state) === 1) {
      r.confirm = await confirmDeposit(sdk, w, n, Number(t.depositId), false);
      saveRecord(rec);
    }
    t = await at(vault, "ticketOf", s.season, w.address);
    const list = [...(await at(vault, "ticketList", s.season))];
    r.final = { season: s.season, state: ["None", "Pending", "Confirmed"][Number(t.state)], inTicketList: list.includes(w.address) };
    r.balanceAfter = (await ownBalance(sdk, token, w.address, CUSDT)).toString();
    const [toVault, back] = r.buy.tokenTransfers;
    r.nothingTrapped = r.balanceAfter === r.balanceBefore && toVault?.amount === back?.amount && back?.to.toLowerCase() === w.address.toLowerCase();
    saveRecord(rec);
    out.refused = r;
    console.log(`    ${n} refused (${amount} units): ticket ${r.final.state}, listed ${r.final.inTicketList}, moved ${toVault?.amount} / sent back ${back?.amount}, balance ${r.balanceBefore} -> ${r.balanceAfter}`);
    if (r.final.state !== "None" || r.final.inTicketList) fail("a refused payment kept a ticket");
    if (!r.nothingTrapped) fail("something was kept by the vault");
  } else if (step === "balances") {
    const label = String(args.label ?? "now");
    const names = Object.keys(rec.wallets ?? {});
    for (const x of Object.values(rec.refused ?? {})) if (!x.wallet.startsWith("FRESH_") && !names.includes(x.wallet)) names.push(x.wallet); // a fresh wallet's key is gone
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
    const end = Number((await at(vault, "seasonWindow", sIdx)).end);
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
    fail("unknown --step (check | treasury | fund | ticket | ticket-op | refused | standing | balances)");
  }
} catch (err) {
  out.fatal = shortError(err);
  console.error(`FATAL: ${out.fatal}`);
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
