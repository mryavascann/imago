// SeasonVaultV3 on Sepolia: the steps a test wallet takes (resumable from the run record; a re-run never drips,
// buys or confirms twice). Keys only through lib.mjs; nothing prints a key. Every step takes
// --instance trial (default) | public | rehearsal (the vault and record of season3-lib.mjs).
//   node season3-run.mjs --step check                                   read-only: wallets, ETH, first games, cUSDT
//   node season3-run.mjs --step treasury --reserve 60 [--sponsor 100]   deployer mints/wraps, fundReserve, sponsor, confirm.
//                                                                       The reserve may be funded before genesis; the
//                                                                       sponsor needs an OPEN season: before genesis the
//                                                                       step funds the reserve, skips the sponsor, says
//                                                                       so, and the SAME command must be re-run after
//                                                                       genesis (it does not fund the reserve twice)
//   node season3-run.mjs --step gate                                    read-only: is Season 0 of the public V2 vault
//                                                                       closed and paid? (the check --publish makes)
//   node season3-run.mjs --step verify [--genesis <t>] [--reserve 200]  read-only: the V3 vault against the public V2
//                                                                       vault side by side (every constructor parameter),
//                                                                       the clock, reserve, treasury = deployer, game,
//                                                                       token, runtime code size vs the trial vault's
//   node season3-run.mjs --step before-genesis --player PLAYER2_PRIVATE_KEY
//                                                                       read-only (static calls, no transaction): before
//                                                                       genesis neither route can buy a ticket and the
//                                                                       treasury cannot sponsor (each reverts NoOpenSeason)
//   node season3-run.mjs --step fund --player PLAYER2_PRIVATE_KEY --amount 10
//                                                                       deployer mints USDTMock and wraps cUSDT TO the wallet
//   node season3-run.mjs --step ticket --player PLAYER2_PRIVATE_KEY     ONE player transaction: encrypt the price for
//                                                                       the token, token.confidentialTransferAndCall(vault,
//                                                                       …); then the proof and confirm (anyone)
//   node season3-run.mjs --step ticket-op --player PLAYER6_PRIVATE_KEY  the operator route (setOperator + buyTicket), as V2
//                        [--no-confirm]                                 (either ticket step) leave it pending for
//                                                                       season3-confirm.mjs; re-run to check the end state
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
import { readFileSync } from "node:fs";
import { at, bump, CUSDT_CALL_ABI, ethers, FAUCET, GAME, GAME_ABI, INSTANCE, loadRecord, ownBalance, parseTime, publicProof, saveRecord, season0Paid, TRANSFER_AND_CALL, TRIAL_FILE, V2_ART, V2_PUBLIC, V3_ART, v2PublicConstructor } from "./season3-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const step = String(args.step ?? "");
const NAMES = ["DEPLOYER", "PLAYER2", "PLAYER3", "PLAYER4", "PLAYER5", "PLAYER6", "PLAYER7", "PLAYER8", "PLAYER9"];
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const rec = loadRecord();
if (!rec?.vault && step !== "check" && step !== "gate") throw new Error(`no ${INSTANCE} V3 vault: run season3-deploy.mjs --instance ${INSTANCE} first`);
const vault = rec?.vault ? new ethers.Contract(rec.vault.address, V3_ART.abi, provider) : null;
const token = new ethers.Contract(CUSDT, [...CUSDT_ABI, ...CUSDT_CALL_ABI], provider);
const faucet = new ethers.Contract(FAUCET, FAUCET_ART.abi, provider);
const game = new ethers.Contract(GAME, GAME_ABI, provider);
const out = { kind: `season3-${step}`, instance: INSTANCE, at: new Date().toISOString(), rpcUrl, vault: rec?.vault?.address ?? null, txs: [] };
const outFile = measurementFile(INSTANCE === "trial" ? `season3-${step}` : `season3-${INSTANCE}-${step}`);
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
    // wraps what this record has not wrapped yet (a later run with a larger --sponsor wraps the difference)
    const wrappedSoFar = BigInt(t.wrapped ?? 0);
    if (wrappedSoFar < sponsor + reserve) {
      const need = sponsor + reserve - wrappedSoFar;
      await sent(usdt, `USDTMock mint ${need}`, "mint", [d.address, need]);
      const allowance = await at(usdt, "allowance", d.address, CUSDT);
      if (allowance !== 0n) await sent(usdt, "USDTMock approve(cUSDT, 0)", "approve", [CUSDT, 0n]);
      await sent(usdt, "USDTMock approve(cUSDT)", "approve", [CUSDT, need]);
      await sent(token.connect(d), "cUSDT wrap(deployer)", "wrap", [d.address, need]);
      t.wrapped = (wrappedSoFar + need).toString();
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
      if (!s.open) {
        const g = new Date(Number(await at(vault, "genesis")) * 1000).toISOString();
        out.sponsorPending = { amount: sponsor.toString(), opensAt: g };
        console.log(`  NOTE: sponsor NOT sent: no season is open yet (genesis ${g}). Re-run this same command after genesis;`);
        console.log("        the reserve is not funded twice (the record remembers it).");
      }
    }
    if (sponsor > 0n && !t.sponsor && !out.sponsorPending) {
      const s = await season();
      const { receipt, rec: x } = await sent(vault.connect(d), `sponsor(${sponsor})`, "sponsor", [sponsor]);
      const id = Number(parseLogs(vault, receipt).find((e) => e.name === "Deposited").args.depositId);
      t.sponsor = { season: s.season, deposit: id, tx: x.tx, gasUsed: x.gasUsed, confirm: await confirmDeposit(sdk, d, "sponsor", id, true) };
      saveRecord(rec);
    }
    out.treasury = t;
    out.reserveNow = (await at(vault, "reserve")).toString();
    const s = await season();
    out.seasonInfo = Object.fromEntries(Object.entries((await at(vault, "seasonInfo", s.season)).toObject()).map(([k, v]) => [k, v.toString()]));
    console.log(JSON.stringify({ reserve: out.reserveNow, open: s.open, season: s.season, pool: out.seasonInfo.pool, seed: out.seasonInfo.seed, sponsorPending: out.sponsorPending ?? null }, null, 2));
  } else if (step === "verify") {
    // read-only: the deployed V3 against the public V2 vault, side by side, from chain reads; the clock, reserve,
    // treasury = deployer, and the runtime code size on chain against the trial vault's
    if (INSTANCE === "trial") fail("verify compares a public or rehearsal vault with the public V2 vault");
    const v2c = await v2PublicConstructor(provider);
    const [v3game, v3token, treasury, price, careers, maxTickets, paidBps, seedPerSeason, bands, genesis, firstLength, length, reserve] = await Promise.all(
      ["game", "token", "treasury", "price", "careers", "maxTickets", "paidBps", "seedPerSeason", "bands", "genesis", "firstLength", "length", "reserve"].map((m) => at(vault, m)),
    );
    const w = [...bands.weights].map(Number);
    const deployer = deployerWallet(provider).address;
    const rows = [
      ["price", v2c.params.price.toString(), price.toString()],
      ["careers", v2c.params.careers, Number(careers)],
      ["maxTickets", v2c.params.maxTickets, Number(maxTickets)],
      ["paidBps", v2c.params.paidBps, Number(paidBps)],
      ["podiumWeight", v2c.params.podiumWeight.join("/"), w.slice(0, 3).join("/")],
      ["bandBps", v2c.params.bandBps.join("/"), [...bands.limitsBps].map(Number).join("/")],
      ["bandWeight", v2c.params.bandWeight.join("/"), w.slice(3).join("/")],
      ["seedPerSeason", v2c.params.seedPerSeason.toString(), seedPerSeason.toString()],
      ["game", v2c.game, v3game],
      ["token", v2c.token, v3token],
      ["treasury (= deployer)", v2c.treasury, treasury],
    ].map(([name, v2v, v3v]) => ({ name, v2: String(v2v), v3: String(v3v), same: String(v2v).toLowerCase() === String(v3v).toLowerCase() }));
    const trial = JSON.parse(readFileSync(TRIAL_FILE, "utf8"));
    const size = async (a) => ((await provider.getCode(a)).length - 2) / 2;
    const want = { genesis: args.genesis != null ? parseTime(args.genesis) : rec.params.genesis, firstLength: Number(args["first-length"] ?? rec.params.firstLength), length: Number(args.length ?? rec.params.length) };
    out.verify = {
      vault: rec.vault.address,
      params: rows,
      clock: { genesis: Number(genesis), genesisUtc: new Date(Number(genesis) * 1000).toISOString(), firstLength: Number(firstLength), length: Number(length), expected: want },
      reserve: reserve.toString(),
      treasuryIsDeployer: treasury.toLowerCase() === deployer.toLowerCase(),
      gameIsSiteGame: v3game.toLowerCase() === GAME.toLowerCase(),
      tokenIsCusdt: v3token.toLowerCase() === CUSDT.toLowerCase(),
      codeBytes: { v3: await size(rec.vault.address), trial: await size(trial.vault.address), artifact: (V3_ART.deployedBytecode.length - 2) / 2 },
      currentSeason: await season(),
    };
    for (const r of rows) console.log(`    ${r.name.padEnd(22)} V2 ${r.v2.padEnd(44)} V3 ${r.v3.padEnd(44)} ${r.same ? "same" : "DIFFERENT"}`);
    console.log(JSON.stringify({ clock: out.verify.clock, reserve: out.verify.reserve, treasuryIsDeployer: out.verify.treasuryIsDeployer, gameIsSiteGame: out.verify.gameIsSiteGame, tokenIsCusdt: out.verify.tokenIsCusdt, codeBytes: out.verify.codeBytes, currentSeason: out.verify.currentSeason }, null, 2));
    const c = out.verify.clock;
    if (rows.some((r) => !r.same)) fail("a constructor parameter differs from the public V2 vault");
    if (c.genesis !== want.genesis || c.firstLength !== want.firstLength || c.length !== want.length) fail("the clock on chain differs from the expected one");
    if (!out.verify.treasuryIsDeployer || !out.verify.gameIsSiteGame || !out.verify.tokenIsCusdt) fail("treasury, game or token is not the expected one");
    if (out.verify.codeBytes.v3 !== out.verify.codeBytes.trial || out.verify.codeBytes.v3 !== out.verify.codeBytes.artifact) fail("the runtime code size differs from the trial vault's");
    if (args.reserve != null && BigInt(out.verify.reserve) !== BigInt(args.reserve) * 1_000_000n) fail(`the reserve is ${out.verify.reserve}, expected ${args.reserve} cUSDT`);
    console.log("    VERIFIED");
  } else if (step === "gate") {
    const g = await season0Paid(provider, V2_PUBLIC);
    const v2 = new ethers.Contract(V2_PUBLIC, V2_ART.abi, provider);
    const ranked = [...(await at(v2, "rankedList", 0))];
    const prizes = await Promise.all(ranked.map(async (w) => (await at(v2, "prizeOf", 0, w)).toString()));
    const pl = g.finalized && g.ranked > 0 ? await at(v2, "prizeList", g.ranked, g.pool) : null;
    out.gate = {
      ...g,
      endUtc: new Date(g.end * 1000).toISOString(),
      pendingDeposits: [...(await at(v2, "pendingDeposits", 0))].map(Number),
      uncounted: (await at(v2, "uncounted", 0)).length,
      rankedWallets: ranked,
      prizes,
      prizeList: pl ? [...pl.prizes].map(String) : null,
      prizesMatchPrizeList: pl ? JSON.stringify(prizes.slice(0, pl.prizes.length)) === JSON.stringify([...pl.prizes].map(String)) : null,
      nextToFinalize: Number(await at(v2, "nextToFinalize")),
      reserve: (await at(v2, "reserve")).toString(),
    };
    console.log(JSON.stringify(out.gate, null, 2));
    console.log(g.ok ? "GATE OPEN: V2 Season 0 is finalized and every paid rank is paid" : "GATE CLOSED: V2 Season 0 is not finalized and paid yet");
  } else if (step === "before-genesis") {
    const s = await season();
    const g = Number(await at(vault, "genesis"));
    if (s.open) fail(`season ${s.season} is already open (genesis ${new Date(g * 1000).toISOString()})`);
    const w = walletFor(String(args.player ?? ""));
    const d = deployerWallet(provider);
    const price = BigInt(rec.params.price);
    const expectRevert = async (label, fn) => {
      try {
        await fn();
        return { label, reverted: false };
      } catch (err) {
        const data = [err?.data, err?.info?.error?.data, err?.error?.data, err?.revert?.data].find((x) => typeof x === "string" && x.startsWith("0x"));
        let reason = shortError(err).slice(0, 160);
        if (data) {
          try {
            reason = vault.interface.parseError(data)?.name ?? reason;
          } catch {}
        }
        return { label, reverted: true, reason };
      }
    };
    const { sdk } = await makeSdk("alpha", { signer: w, rpcUrl });
    const enc = await sdk.encrypt({ values: [{ type: "euint64", value: price }], contractAddress: CUSDT, userAddress: w.address });
    out.chain = { now: (await provider.getBlock("latest")).timestamp, genesis: g, currentSeason: s, phase0: Number((await at(vault, "phase", 0)).p) };
    out.calls = [
      await expectRevert(`${short(String(args.player))} buyTicket() [operator route]`, () => vault.connect(w).buyTicket.staticCall()),
      await expectRevert(`${short(String(args.player))} cUSDT.confidentialTransferAndCall(vault, price) [one tx]`, () => token.connect(w)[TRANSFER_AND_CALL].staticCall(rec.vault.address, enc.encryptedValues[0], enc.inputProof, "0x")),
      await expectRevert("treasury sponsor(1 cUSDT)", () => vault.connect(d).sponsor.staticCall(1_000_000n)),
    ];
    for (const c of out.calls) console.log(`    ${c.label}: ${c.reverted ? `reverted (${c.reason})` : "DID NOT REVERT"}`);
    console.log(`    currentSeason.open = ${s.open}, phase(0) = ${out.chain.phase0} (0 = upcoming), genesis in ${g - out.chain.now} s`);
    if (out.calls.some((c) => !c.reverted)) fail("something could be bought before genesis");
    if (out.calls.some((c) => !/NoOpenSeason/.test(c.reason))) console.log("    note: not every revert decoded as NoOpenSeason (the token may wrap the hook's revert)");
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
    if (Number(t.state) === 1 && args["no-confirm"]) {
      // leaves the ticket "waiting for proof", as when a buyer closes the page: season3-confirm.mjs resolves it;
      // re-running this step afterwards (without --no-confirm) checks the final state and the balance
      out.wallet = r;
      console.log(`    ${n} (${r.route}): ticket PENDING (deposit ${Number(t.depositId)}); confirm with season3-confirm.mjs --instance ${INSTANCE}`);
      throw Object.assign(new Error("left pending"), { pending: true });
    }
    if (Number(t.state) === 1) {
      r.confirm = await confirmDeposit(sdk, w, n, Number(t.depositId), true);
      r.proofSecondsFromBuy = r.buy?.at ? Number(((Date.now() - r.buy.at) / 1000).toFixed(1)) : null;
      (r.done ??= {})[s.season] = true;
      saveRecord(rec);
    } else if (Number(t.state) === 2 && !r.done?.[s.season]) {
      r.confirm = { by: "someone else (e.g. season3-confirm.mjs)" };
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
      r.balanceAfterAttempt = (await ownBalance(sdk, token, w.address, CUSDT)).toString(); // before confirm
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
    console.log(`    ${n} refused (${amount} units): ticket ${r.final.state}, listed ${r.final.inTicketList}, moved ${toVault?.amount} / sent back ${back?.amount}, balance ${r.balanceBefore} -> ${r.balanceAfterAttempt ?? "?"} (after the attempt) -> ${r.balanceAfter} (after confirm)`);
    if (r.final.state !== "None" || r.final.inTicketList) fail("a refused payment kept a ticket");
    if (!r.nothingTrapped) fail("something was kept by the vault");
  } else if (step === "move") {
    // a confidential cUSDT transfer between two test wallets (to build a short, non-zero balance, and to give it back):
    //   --player FROM_PRIVATE_KEY --to TO_PRIVATE_KEY (--keep <cUSDT> | --units <n>) --label <name>
    const from = walletFor(String(args.player ?? ""));
    const to = walletFor(String(args.to ?? ""));
    const label = String(args.label ?? "move");
    rec.moves ??= {};
    if (rec.moves[label]?.tx) fail(`move ${label} already sent (${rec.moves[label].tx})`);
    const { sdk } = await makeSdk("alpha", { signer: from, rpcUrl });
    const before = await ownBalance(sdk, token, from.address, CUSDT);
    const units = args.units != null ? BigInt(args.units) : before - BigInt(Math.round(Number(args.keep) * 1e6));
    if (!(units > 0n) || units > before) fail(`cannot move ${units} of ${before} units`);
    const enc = await sdk.encrypt({ values: [{ type: "euint64", value: units }], contractAddress: CUSDT, userAddress: from.address });
    const t2 = new ethers.Contract(CUSDT, ["function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)"], from);
    const { rec: x } = await sent(t2, `${short(String(args.player))} cUSDT.confidentialTransfer(${short(String(args.to))}, ${units})`, "confidentialTransfer(address,bytes32,bytes)", [to.address, enc.encryptedValues[0], enc.inputProof]);
    const after = await ownBalance(sdk, token, from.address, CUSDT);
    rec.moves[label] = { from: short(String(args.player)), to: short(String(args.to)), units: units.toString(), tx: x.tx, gasUsed: x.gasUsed, fromBefore: before.toString(), fromAfter: after.toString() };
    saveRecord(rec);
    out.move = rec.moves[label];
    console.log(`    ${label}: moved ${units} units; ${out.move.from} ${before} -> ${after}`);
    if (before - after !== units) fail("the sender balance did not drop by exactly the amount (short balance on the sender?)");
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
    fail("unknown --step (check | verify | gate | treasury | before-genesis | fund | move | ticket | ticket-op | refused | standing | balances)");
  }
} catch (err) {
  if (!err.pending) {
    out.fatal = shortError(err);
    console.error(`FATAL: ${out.fatal}`);
  }
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
