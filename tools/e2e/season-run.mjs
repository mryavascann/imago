// Sepolia trial of the season loop on the TRIAL SeasonVault (season-deploy.mjs): faucet -> operator -> ticket ->
// public-decryption proof -> confirm -> play -> close -> prizes in encrypted balances, and a wallet without tokens
// that cannot get a ticket. Every step is resumable from tools/e2e/deployments/sepolia-season-trial.json: a re-run
// never drips, buys or confirms twice.
// Usage (from tools/e2e):
//   node season-run.mjs --step check                                   read-only: players, balances, season clock
//   node season-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY      drip, operator, ticket, proof, confirm
//   node season-run.mjs --step noticket --player PLAYER6_PRIVATE_KEY    operator, ticket without tokens, proof false, confirm
//   node season-run.mjs --step standing                                 standing of every ticket vs the game's scoreX2
//   node season-run.mjs --step close --season 0                         ranking, closeSeason, prizes checked by user decryption
// Play between `ticket` and `close` with: node free-play-run.mjs --deployment final --player <NAME> --battles <k>
import { ethers } from "ethers";
import { connectProvider, deployerWallet, envWallet, makeSdk, parseArgs, secondsSince, shortError, sleep, writeJson } from "./lib.mjs";
import { assertSepolia, CUSDT, CUSDT_ABI, FAUCET_ART, GAME, GAME_ABI, link, loadRecord, measurementFile, parseLogs, saveRecord, send, VAULT_ART } from "./season-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const step = String(args.step ?? "");
const KNOWN = {
  PLAYER2: "0xBEE462bf16f85c1A283Fd53993B998EEcD58C505",
  PLAYER3: "0x83Cb0DC3c1731B6f47c03a7A29374bF6E3c84C53",
  PLAYER4: "0x51f867B129AcFa90cB7AfC9627b72cC27b027393",
  PLAYER5: "0x1003b3D8D365d2955B458992C09d601F6B76247D",
  DEPLOYER: "0x34F7AfcF693e0F28F244fD2F145D2EAB78f74484",
};

const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const game = new ethers.Contract(GAME, GAME_ABI, provider);
const token = new ethers.Contract(CUSDT, CUSDT_ABI, provider);
const rec = loadRecord();
const vault = rec?.vault ? new ethers.Contract(rec.vault.address, VAULT_ART.abi, provider) : null;
const faucet = rec?.faucet ? new ethers.Contract(rec.faucet.address, FAUCET_ART.abi, provider) : null;
const out = { kind: `season-run-${step}`, at: new Date().toISOString(), rpcUrl, txs: [] };
const outFile = measurementFile(`season-${step}`);
const fail = (m) => {
  throw new Error(m);
};

function walletFor(name) {
  if (!/^[A-Z0-9_]+_PRIVATE_KEY$/.test(name)) fail("give --player <NAME>_PRIVATE_KEY");
  return name === "DEPLOYER_PRIVATE_KEY" ? deployerWallet(provider) : envWallet(name, provider);
}

/** Public decryption of one handle with its KMS proof, retried until the relayer has it (and timed). */
async function publicProof(sdk, handle, { maxSeconds = 300 } = {}) {
  const t0 = performance.now();
  let attempts = 0;
  let lastErr;
  for (;;) {
    attempts++;
    try {
      const r = await sdk.decryption.decryptPublicValues([handle]);
      const key = Object.keys(r.clearValues).find((k) => k.toLowerCase() === handle.toLowerCase());
      return { value: Boolean(r.clearValues[key]), cleartexts: r.abiEncodedClearValues, proof: r.decryptionProof, seconds: secondsSince(t0), attempts };
    } catch (err) {
      lastErr = err;
      if (secondsSince(t0) > maxSeconds) throw new Error(`public decryption of ${handle}: ${shortError(lastErr)}`);
      if (attempts % 5 === 1) console.log(`    public decryption attempt ${attempts}: ${shortError(err).slice(0, 120)}`);
      await sleep(2000);
    }
  }
}

/** The wallet's own cUSDT balance, user-decrypted with its own permit (0n for an empty handle). */
async function ownBalance(sdk, address) {
  const h = await token.confidentialBalanceOf(address);
  if (BigInt(h) === 0n) return 0n;
  for (let k = 0; ; k++) {
    try {
      const r = await sdk.decryption.decryptValues([{ encryptedValue: h, contractAddress: CUSDT }]);
      const key = Object.keys(r).find((x) => x.toLowerCase() === h.toLowerCase());
      return BigInt(r[key]);
    } catch (err) {
      if (k >= 30) throw err;
      await sleep(2000);
    }
  }
}

let head = 0;
/** A view call pinned to the newest block we sent a transaction in (public RPC nodes lag); retried. */
async function at(contract, method, ...a) {
  for (let k = 0; ; k++) {
    try {
      return await contract[method](...a, { blockTag: head || "latest" });
    } catch (err) {
      if (k >= 20) throw err;
      await sleep(1500);
    }
  }
}
const bump = (receipt) => {
  if (receipt.blockNumber > head) head = receipt.blockNumber;
};

async function seasonNow() {
  const c = await vault.currentSeason();
  return { open: c.open, season: Number(c.season), start: Number(c.start), end: Number(c.end) };
}

/** Buys (if needed) and resolves (if pending) the wallet's ticket in the open season; returns the outcome. */
async function ticketFlow(w, name, sdk, expectPaid) {
  const r = (rec.wallets[name] ??= { address: w.address });
  const s = await seasonNow();
  if (!s.open) fail("no open season");
  let t = await at(vault, "ticketOf", s.season, w.address);
  if (Number(t.state) === 0 && !r.ticketDone?.[s.season]) {
    if (!(await token.isOperator(w.address, rec.vault.address))) {
      const until = Math.floor(Date.now() / 1000) + 3600;
      const { rec: x } = await send(out.txs, token.connect(w), `${name} setOperator(vault, +1h)`, "setOperator", [rec.vault.address, until]);
      r.operatorTx = x.tx;
    }
    const tBuy = performance.now();
    const { rec: x, receipt } = await send(out.txs, vault.connect(w), `${name} buyTicket`, "buyTicket", []);
    bump(receipt);
    const ev = parseLogs(vault, receipt).find((e) => e.name === "Deposited");
    r.buy = { season: s.season, tx: x.tx, gasUsed: x.gasUsed, depositId: Number(ev.args.depositId), paid: ev.args.paid, order: Number(ev.args.order), startIndex: Number(ev.args.startIndex) };
    r.buyReceiptAt = Date.now();
    out.buyToDecryptableStartedAt = tBuy;
    saveRecord(rec);
    t = await at(vault, "ticketOf", s.season, w.address);
  }
  if (Number(t.state) === 1) {
    const depositId = Number(t.depositId);
    const p = await publicProof(sdk, t.paid);
    r.proof = { value: p.value, secondsFromStart: p.seconds, attempts: p.attempts, secondsFromBuyReceipt: r.buyReceiptAt ? Number(((Date.now() - r.buyReceiptAt) / 1000).toFixed(1)) : null };
    console.log(`    paid = ${p.value} (decryptable after ${r.proof.secondsFromBuyReceipt ?? p.seconds}s from the buy receipt, ${p.attempts} attempts)`);
    if (p.value !== expectPaid) fail(`proof says paid=${p.value}, expected ${expectPaid}`);
    const { rec: x, receipt } = await send(out.txs, vault.connect(w), `${name} confirm(${depositId})`, "confirm", [depositId, p.cleartexts, p.proof]);
    bump(receipt);
    const ev = parseLogs(vault, receipt).find((e) => e.name === "Resolved");
    r.confirm = { tx: x.tx, gasUsed: x.gasUsed, paid: ev.args.paid };
    (r.ticketDone ??= {})[s.season] = true;
    saveRecord(rec);
  }
  t = await at(vault, "ticketOf", s.season, w.address);
  const list = [...(await at(vault, "ticketList", s.season))];
  r.final = { season: s.season, state: ["None", "Pending", "Confirmed"][Number(t.state)], inTicketList: list.includes(w.address) };
  saveRecord(rec);
  return r;
}

try {
  if (step === "check") {
    const now = (await provider.getBlock("latest")).timestamp;
    out.players = {};
    for (const [name, addr] of Object.entries(KNOWN)) {
      const ids = [...(await game.creaturesOf(addr))].map(Number);
      const first = ids.length ? await game.getCreature(ids[0]) : null;
      out.players[name] = {
        address: addr,
        eth: ethers.formatEther(await provider.getBalance(addr)),
        firstGameOpen: await game.firstGameOpen(addr),
        creatures: ids.length,
        firstCreature: ids[0] ?? null,
        firstMode: first ? Number(first.mode) : null,
        firstStatus: first ? ["None", "Active", "Retired"][Number(first.status)] : null,
        cusdtHandle: await token.confidentialBalanceOf(addr),
      };
    }
    out.blockTime = now;
    if (vault) {
      out.season = await seasonNow();
      out.faucetBalanceHandle = await token.confidentialBalanceOf(rec.faucet.address);
    }
    console.log(JSON.stringify(out, null, 2));
  } else if (step === "ticket" || step === "noticket") {
    if (!vault) fail("no trial deployment; run season-deploy.mjs first");
    const name = String(args.player ?? "");
    const w = walletFor(name);
    const short = name.replace("_PRIVATE_KEY", "");
    rec.wallets ??= {};
    const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
    const r = (rec.wallets[short] ??= { address: w.address });
    if (step === "ticket") {
      if (!(await faucet.claimed(w.address))) {
        const { rec: x } = await send(out.txs, faucet.connect(w), `${short} drip`, "drip", []);
        r.drip = { tx: x.tx, gasUsed: x.gasUsed };
        saveRecord(rec);
      }
      r.balanceAfterDrip ??= (await ownBalance(sdk, w.address)).toString();
      console.log(`    ${short} cUSDT ${Number(r.balanceAfterDrip) / 1e6}`);
      saveRecord(rec);
    } else {
      const h = await token.confidentialBalanceOf(w.address);
      if (!r.buy && BigInt(h) !== 0n) fail(`${short} already has a cUSDT balance handle; pick a wallet that never held cUSDT`);
      r.noTokens = true;
    }
    await ticketFlow(w, short, sdk, step === "ticket");
    out.wallet = r;
    console.log(`    ${short}: ticket ${r.final.state}, in ticket list ${r.final.inTicketList}`);
    if (step === "noticket" && (r.final.state !== "None" || r.final.inTicketList)) fail("an unpaid wallet kept a ticket");
    if (step === "ticket" && r.final.state !== "Confirmed") fail("ticket not confirmed");
    sdk.terminate?.();
  } else if (step === "standing") {
    const s = Number(args.season ?? (await seasonNow()).season);
    const list = [...(await vault.ticketList(s))];
    out.standings = [];
    for (const wAddr of list) {
      const st = await vault.standing(s, wAddr);
      const counted = [...st.counted].map(Number);
      let gameSum = 0;
      for (const id of counted) gameSum += Number((await game.getCreature(id)).scoreX2);
      out.standings.push({ wallet: wAddr, scoreX2: Number(st.scoreX2), radiant: Number(st.radiant), scarred: Number(st.scarred), counted, gameScoreX2Sum: gameSum, equal: gameSum === Number(st.scoreX2) });
    }
    console.log(JSON.stringify(out.standings, null, 2));
    if (out.standings.some((x) => !x.equal)) fail("standing differs from the game's scoreX2");
  } else if (step === "close") {
    const s = Number(args.season ?? 0);
    const info = await vault.seasonInfo(s);
    const now = (await provider.getBlock("latest")).timestamp;
    if (now < Number(info.end)) fail(`season ${s} ends at ${Number(info.end)} (in ${Number(info.end) - now}s)`);
    const closer = deployerWallet(provider);
    const list = [...(await vault.ticketList(s))];
    const rows = [];
    for (const wAddr of list) {
      const st = await vault.standing(s, wAddr);
      const t = await vault.ticketOf(s, wAddr);
      rows.push({ wallet: wAddr, score: Number(st.scoreX2), radiant: Number(st.radiant), scarred: Number(st.scarred), order: Number(t.order) });
    }
    rows.sort((a, b) => b.score - a.score || b.radiant - a.radiant || a.scarred - b.scarred || a.order - b.order);
    const ranked = rows.map((r) => r.wallet);
    out.season = s;
    out.ranking = rows;
    out.poolBefore = info.pool.toString();
    out.nextPoolBefore = (await vault.seasonInfo(s + 1)).pool.toString();
    out.treasuryDueBefore = (await vault.treasuryDue()).toString();
    // balances before, each with the wallet's own permit
    const holders = {};
    const nameOf = Object.fromEntries(Object.entries(rec.wallets ?? {}).map(([n, v]) => [v.address.toLowerCase(), n]));
    for (const wAddr of [...ranked.slice(0, 3), closer.address]) {
      const n = wAddr.toLowerCase() === closer.address.toLowerCase() ? "DEPLOYER" : nameOf[wAddr.toLowerCase()];
      if (!n) fail(`no key name for ${wAddr}`);
      const w = n === "DEPLOYER" ? closer : envWallet(`${n}_PRIVATE_KEY`, provider);
      const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
      holders[wAddr.toLowerCase()] = { name: n, sdk, before: await ownBalance(sdk, wAddr) };
    }
    const { rec: x, receipt } = await send(out.txs, vault.connect(closer), `closeSeason(${s}, ${ranked.length} tickets)`, "closeSeason", [s, ranked]);
    bump(receipt);
    const evs = parseLogs(vault, receipt);
    out.close = { tx: x.tx, gasUsed: x.gasUsed };
    out.prizes = evs.filter((e) => e.name === "PrizePaid").map((e) => ({ rank: Number(e.args.rank), wallet: e.args.wallet, amount: e.args.amount.toString() }));
    out.treasury = evs.filter((e) => e.name === "TreasuryPaid").map((e) => ({ to: e.args.treasury, amount: e.args.amount.toString() }));
    out.closed = evs.filter((e) => e.name === "SeasonClosed").map((e) => ({ tickets: Number(e.args.tickets), pool: e.args.pool.toString(), paid: e.args.paid.toString(), carried: e.args.carried.toString() }));
    out.winners = [...(await at(vault, "winners", s))].map((p) => ({ wallet: p.wallet, amount: p.amount.toString() }));
    out.nextPoolAfter = (await at(vault, "seasonInfo", s + 1)).pool.toString();
    out.balances = [];
    await sleep(5000);
    for (const [addr, h] of Object.entries(holders)) {
      const after = await ownBalance(h.sdk, addr);
      const expected = out.prizes.filter((p) => p.wallet.toLowerCase() === addr).reduce((a, p) => a + BigInt(p.amount), 0n) + (addr === closer.address.toLowerCase() ? out.treasury.reduce((a, t) => a + BigInt(t.amount), 0n) : 0n);
      out.balances.push({ name: h.name, wallet: addr, before: h.before.toString(), after: after.toString(), rose: (after - h.before).toString(), expected: expected.toString(), ok: after - h.before === expected });
      h.sdk.terminate?.();
    }
    console.log(JSON.stringify({ prizes: out.prizes, treasury: out.treasury, closed: out.closed, nextPoolBefore: out.nextPoolBefore, nextPoolAfter: out.nextPoolAfter, balances: out.balances }, null, 2));
    (rec.closes ??= {})[s] = { tx: x.tx, gasUsed: x.gasUsed, file: outFile };
    saveRecord(rec);
    if (out.balances.some((b) => !b.ok)) fail("a balance did not rise by exactly its prize");
  } else {
    fail("unknown --step (check | ticket | noticket | standing | close)");
  }
} catch (err) {
  out.fatal = shortError(err);
  console.error(`FATAL: ${out.fatal}`);
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
