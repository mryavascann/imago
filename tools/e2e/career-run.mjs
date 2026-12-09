// One full free-play career on Sepolia with two real wallets, against whatever the contract pre-selects.
// Usage: node career-run.mjs [--resume <record.json>] [--drain-max <battles>] [--skip-reveal]
//   Phase 1  player 2 (PLAYER2) hatches and plays 1 battle (a player-owned sealed hatchling enters the pool).
//   Phase 2  player 1 (deployer) hatches and plays its whole career (6 battles unless it flees): every battle carries
//            the previous battle's settlement (public decryption + KMS proof); evolution as soon as the gate opens,
//            guesses from sign-reader.mjs; final `settle` (retires the creature). Negative checks run on the way.
//   Phase 3  player 2 finishes its career (settle -> retired).
//   Phase 4  (only with --drain-max N > 0) player 2 hatches more creatures and plays up to N more battles, only while
//            some seed that player 1 fought is still active (seeds retire after 4 defences).
//   Phase 5  revealDice for every battle whose two creatures are retired.
//   Every tx: function, hash, estimate, gasUsed, seconds to 1 confirmation. Every battle: encrypt seconds, receipt ->
//   settlement values public-decrypted with proof, receipt -> challenger's private view user-decrypted (in parallel),
//   attempts, decoded view. Record: docs/measurements/career-sepolia-alpha-<time>.json (rewritten after every step).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, envWallet, EXPLORER, makeSdk, MEASUREMENTS_DIR, parseArgs, secondsSince, shortError, writeJson } from "./lib.mjs";
import { assertValidSetup, decodeRevert, encryptSetup, eventsNamed, GAME_ADDRESS, GAME_IFACE, NO_EVOLVE, pickHandle, retrying, Session } from "./game-lib.mjs";
import { readSigns } from "./sign-reader.mjs";
import { MODES, viewFor } from "../../packages/rules/src/index.js";

// Fixed setups ([Power, Armor, Speed, Vitality], focus), used in order of the creature's battle number.
const P1_SETUPS = [
  [[4, 4, 4, 4], 0],
  [[3, 3, 6, 4], 1],
  [[5, 2, 5, 4], 2],
  [[4, 3, 4, 5], 3],
  [[6, 2, 4, 4], 0],
  [[5, 3, 4, 4], 1],
];
const P2_SETUPS = [
  [[8, 0, 8, 0], 2],
  [[2, 6, 2, 6], 1],
  [[6, 2, 6, 2], 0],
  [[4, 4, 4, 4], 3],
  [[7, 1, 7, 1], 2],
  [[3, 5, 3, 5], 1],
];
for (const [s, f] of [...P1_SETUPS, ...P2_SETUPS]) assertValidSetup(s, f); // valid by construction; checked anyway

const args = parseArgs(process.argv.slice(2));
const drainMax = Number(args["drain-max"] ?? 0);
const FREE = MODES.free;

const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
const p1Wallet = deployerWallet(provider);
const p2Wallet = envWallet("PLAYER2_PRIVATE_KEY", provider);
const strangerWallet = ethers.Wallet.createRandom().connect(provider); // ephemeral, never stored, no funds
const P1 = { name: "P1", wallet: p1Wallet, setups: P1_SETUPS, ...(await makeSdk("alpha", { signer: p1Wallet, rpcUrl })) };
const P2 = { name: "P2", wallet: p2Wallet, setups: P2_SETUPS, ...(await makeSdk("alpha", { signer: p2Wallet, rpcUrl })) };
const STRANGER = { name: "stranger", wallet: strangerWallet, ...(await makeSdk("alpha", { signer: strangerWallet, rpcUrl })) };
const core = P1.core;

const resumed = args.resume ? JSON.parse(readFileSync(args.resume, "utf8")) : null;
const record = resumed ?? {
  kind: "career-run",
  sdk: "alpha",
  package: P1.meta.npm,
  at: new Date().toISOString(),
  node: process.version,
  rpcUrl,
  game: GAME_ADDRESS,
  players: { P1: p1Wallet.address, P2: p2Wallet.address, stranger: strangerWallet.address },
  creatures: {},
  battles: [],
  txs: [],
  negative: {},
  phases: [],
};
const outFile = args.resume ?? join(MEASUREMENTS_DIR, `career-sepolia-alpha-${record.at.replace(/[:.]/g, "-")}.json`);
session.txs = record.txs;
const save = () => writeJson(outFile, record);
record.balancesBefore ??= {
  P1: (await provider.getBalance(p1Wallet.address)).toString(),
  P2: (await provider.getBalance(p2Wallet.address)).toString(),
};
console.log(`rpc ${rpcUrl}  game ${GAME_ADDRESS}\nP1 ${p1Wallet.address} ${ethers.formatEther(record.balancesBefore.P1)} ETH\nP2 ${p2Wallet.address} ${ethers.formatEther(record.balancesBefore.P2)} ETH\nrecord ${outFile}`);

const settlements = new Map(); // battleId -> { cleartexts, proof, values }

// ------------------------------------------------------------------------------------------------------------
// Decryption
// ------------------------------------------------------------------------------------------------------------

/** Settlement handles of a battle (at our newest block), public decryption with proof, decoded in contract order. */
async function decryptSettlement(player, battleId, { evolved }) {
  const handles = [...(await session.read("settlementHandles", battleId))];
  const res = await retrying(core, `settlement ${battleId}`, () => player.sdk.decryption.decryptPublicValues(handles));
  if (!res.ok) return { res };
  const cleartexts = res.value.abiEncodedClearValues;
  const proof = res.value.decryptionProof;
  const types = evolved ? ["bool", "bool", "bool", "bool", "uint8"] : ["bool", "bool"];
  const decoded = ethers.AbiCoder.defaultAbiCoder().decode(types, cleartexts).map((x) => (typeof x === "bigint" ? Number(x) : x));
  const fromMap = handles.map((h) => {
    const v = pickHandle(res.value.clearValues, h);
    return typeof v === "bigint" ? Number(v) : v;
  });
  const orderOk = JSON.stringify(decoded) === JSON.stringify(fromMap);
  const values = { winner: decoded[0], valid: decoded[1], ...(evolved ? { radiant: decoded[2], elementRight: decoded[3], element: decoded[4] } : {}) };
  const s = { cleartexts, proof, values, handles, orderOk, proofBytes: (proof.length - 2) / 2 };
  settlements.set(battleId, s);
  return { res, s };
}

async function userDecryptView(player, h) {
  const handles = [...h.shared, h.own[0], h.own[1]];
  return retrying(core, `${player.name} view`, () => player.sdk.decryption.decryptValues([...new Set(handles)].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))));
}

function viewFromMap(map, h) {
  const n = (x) => Number(pickHandle(map, x));
  return { hitView: h.shared.slice(0, 6).map(n), flags: n(h.shared[6]), barsA: n(h.own[0]), extraA: n(h.own[1]) };
}

/** Expects a decryption to fail; tries for `seconds` (so a transient refusal is not mistaken for a block). */
async function expectDecryptFailure(label, fn, seconds = 12) {
  const r = await retrying(core, label, fn, { maxSeconds: seconds, interval: 1.5, quiet: true });
  const out = { refused: !r.ok, attempts: r.attempts, seconds: r.seconds, firstError: r.firstError, lastError: r.lastError ?? null, decryptedValue: r.ok ? String(Object.values(r.value?.clearValues ?? r.value ?? {})) : undefined };
  console.log(`  NEG ${label}: ${out.refused ? "refused" : "DECRYPTED (unexpected)"} after ${out.attempts} attempts: ${(out.lastError ?? "").slice(0, 200)}`);
  return out;
}

/** Expects a call to revert (eth_call at our newest block). */
async function expectRevert(label, contractFn, params) {
  const out = {};
  try {
    await contractFn.staticCall(...params, { blockTag: session.head || "latest" });
    out.reverted = false;
  } catch (err) {
    out.reverted = true;
    out.error = decodeRevert(err);
  }
  try {
    const g = await contractFn.estimateGas(...params);
    out.estimateGas = Number(g);
  } catch (err) {
    out.estimateError = decodeRevert(err);
  }
  console.log(`  NEG ${label}: ${out.reverted ? `reverts ${out.error}` : "DID NOT REVERT"}; estimateGas: ${out.estimateError ?? out.estimateGas}`);
  return out;
}

// ------------------------------------------------------------------------------------------------------------
// Career driver
// ------------------------------------------------------------------------------------------------------------

async function hatch(player) {
  const { rec, events } = await session.send(player.wallet, `${player.name} hatch`, "hatch", [1]);
  const id = Number(eventsNamed(events, "Hatched")[0].args.id);
  const sel = eventsNamed(events, "OpponentSelected")[0];
  rec.creature = id;
  console.log(`  ${player.name} hatched creature ${id}; first opponent ${sel.args.opponent} arena ${sel.args.arena}`);
  save();
  return id;
}

/** The career after applying the pending result (the contract does this at the start of the next battle). */
function afterPending(c, s) {
  let { wins, hearts } = c;
  if (s && s.values.valid) {
    if (s.values.winner) wins++;
    else if (c.battlesPlayed > FREE.protectedBattles && hearts > 0) hearts--;
  }
  const evolved = c.evolvedAt !== 0;
  const fled = hearts === 0 && !evolved;
  const over = fled || c.battlesPlayed >= 6 || (s && !s.values.valid);
  const gateOpen = !evolved && !over && c.battlesPlayed + 1 < FREE.evolutionDeadline && wins >= FREE.gateWins;
  return { wins, hearts, fled, over, gateOpen };
}

const kindOf = async (id) => ((await session.creature(id)).seed ? "seed" : "player");

/**
 * Plays `player`'s creature until its career is over (final settle included) or `maxBattles` battles were sent.
 * `hooks` run negative checks at chosen points.
 */
async function playCareer(player, id, { maxBattles = 6, hooks = {} } = {}) {
  let sent = 0;
  for (;;) {
    const c = await session.creature(id);
    if (c.status !== "Active") break;
    const pendingId = c.lastBattle && !c.lastBattleSettled ? c.lastBattle : 0;
    let s = pendingId ? settlements.get(pendingId) : null;
    if (pendingId && !s) {
      const b = record.battles.find((x) => x.battleId === pendingId);
      s = (await decryptSettlement(player, pendingId, { evolved: !!b?.evolve })).s;
      if (!s) throw new Error(`settlement of ${pendingId} not decryptable`);
    }
    const next = afterPending(c, s);
    if (next.over) {
      if (pendingId) {
        await session.send(player.wallet, `${player.name} settle battle ${pendingId} (final)`, "settle", [pendingId, s.cleartexts, s.proof], { extra: { battleId: pendingId } });
        const after = await session.creature(id);
        if (after.status === "Active") await session.send(player.wallet, `${player.name} retire ${id}`, "retire", [id]);
      }
      break;
    }
    if (sent >= maxBattles) break;

    // opponent still there?
    let opp = c.opponent;
    if (opp === 0 || (await session.creature(opp)).status !== "Active") {
      console.log(`  ${player.name} creature ${id}: opponent ${opp} unavailable -> rematch`);
      const { events } = await session.send(player.wallet, `${player.name} rematch ${id}`, "rematch", [id]);
      opp = Number(eventsNamed(events, "OpponentSelected")[0].args.opponent);
    }

    const battleNo = c.battlesPlayed + 1;
    const [setup, focus] = player.setups[battleNo - 1];
    assertValidSetup(setup, focus, `${player.name} battle ${battleNo}`);
    let evo = NO_EVOLVE;
    let signs = null;
    if (next.gateOpen) {
      const obs = record.battles.filter((b) => b.creature === id && b.view && !b.evolve && !(b.evolvedBefore)).map((b) => ({ setup: b.setup, focus: b.focus, arena: b.arena, view: b.view }));
      signs = readSigns(obs);
      evo = { evolve: true, guessElement: signs.best.element, guessAffinity: signs.best.affinity };
      console.log(`  ${player.name} gate open before battle ${battleNo}: evolving with guesses element ${evo.guessElement}, affinity ${evo.guessAffinity} (reader p=${signs.best.p}, from ${obs.length} battles)`);
    }

    const enc = await encryptSetup(player.sdk, player.wallet, setup, focus);
    const params = [id, enc.handles, enc.proof, evo, s?.cleartexts ?? "0x", s?.proof ?? "0x"];
    if (hooks.beforeBattle) await hooks.beforeBattle({ c, pendingId, s, enc, evo });

    let est;
    try {
      est = (await session.estimate(player.wallet, "battle", params, { tries: 4 })).gas;
    } catch (err) {
      if (!/NoOpponent/.test(err.reason ?? "")) throw err;
      console.log(`  NoOpponent on estimate -> rematch`);
      await session.send(player.wallet, `${player.name} rematch ${id}`, "rematch", [id]);
      est = (await session.estimate(player.wallet, "battle", params)).gas;
    }
    const { rec, receipt, tReceipt, events } = await session.send(player.wallet, `${player.name} battle ${battleNo}${evo.evolve ? " + evolve" : ""}${pendingId ? ` (settles ${pendingId})` : ""}`, "battle", params, {
      estimate: est,
      extra: { encryptSeconds: enc.seconds, settlesBattle: pendingId || null },
    });
    sent++;
    const fought = eventsNamed(events, "BattleFought")[0].args;
    const hEv = eventsNamed(events, "BattleHandles")[0].args;
    const bid = Number(fought.battleId);
    const h = { winner: hEv.winner, shared: [...hEv.shared], own: [...hEv.own], setup: [...hEv.setup], dice: [...hEv.dice] };
    const defender = Number(fought.defender);
    const b = {
      creature: id,
      player: player.name,
      battleId: bid,
      battleNo: Number(fought.battleNo),
      defender,
      defenderKind: await kindOf(defender),
      defenderSetupBattle: Number(fought.defenderSetup),
      defenderEvolved: fought.defenderEvolved,
      arena: Number(fought.arena),
      setup,
      focus,
      evolve: evo.evolve ? { guessElement: evo.guessElement, guessAffinity: evo.guessAffinity, reader: signs } : null,
      evolvedBefore: c.evolvedAt !== 0,
      settledInThisTx: pendingId || null,
      settledEvent: eventsNamed(events, "BattleSettled").map((e) => ({ battleId: Number(e.args.battleId), challengerWins: e.args.challengerWins, wins: Number(e.args.wins), hearts: Number(e.args.hearts) })),
      evolutionSettledEvent: eventsNamed(events, "EvolutionSettled").map((e) => ({ id: Number(e.args.id), evoClass: Number(e.args.evoClass), element: Number(e.args.element), form: Number(e.args.form), cardX2: Number(e.args.cardX2) })),
      retiredInTx: eventsNamed(events, "Retired").map((e) => ({ id: Number(e.args.id), reason: Number(e.args.reason) })),
      nextOpponent: eventsNamed(events, "OpponentSelected").map((e) => ({ opponent: Number(e.args.opponent), arena: Number(e.args.arena) }))[0] ?? null,
      tx: rec.tx,
      txIndex: rec.n,
      gasEstimate: rec.gasEstimate,
      gasUsed: rec.gasUsed,
      encryptSeconds: enc.seconds,
      confirmSeconds: rec.confirmSeconds,
      handles: h,
    };
    console.log(`  battle ${bid}: ${player.name}#${id} (battle ${b.battleNo}) vs ${b.defenderKind} #${defender}, arena ${b.arena}`);

    // (a) settlement values with proof and (b) the challenger's private view, in parallel from the receipt
    const [pub, usr] = await Promise.all([decryptSettlement(player, bid, { evolved: evo.evolve }), userDecryptView(player, h)]);
    const fromReceipt = (r) => (r.ok ? Number(((r.doneAt - tReceipt) / 1000).toFixed(3)) : null);
    b.publicDecrypt = { ok: pub.res.ok, attempts: pub.res.attempts, secondsFromReceipt: fromReceipt(pub.res), firstError: pub.res.firstError, errors: pub.res.errors, error: pub.res.error };
    b.userDecrypt = { ok: usr.ok, attempts: usr.attempts, secondsFromReceipt: fromReceipt(usr), handles: 9, firstError: usr.firstError, errors: usr.errors, error: usr.error };
    b.secondsReceiptToBoth = pub.res.ok && usr.ok ? Math.max(b.publicDecrypt.secondsFromReceipt, b.userDecrypt.secondsFromReceipt) : null;
    b.clickToResultSeconds = b.secondsReceiptToBoth == null ? null : Number((enc.seconds + rec.confirmSeconds + b.secondsReceiptToBoth).toFixed(3));
    if (pub.s) {
      b.settlement = { values: pub.s.values, orderOk: pub.s.orderOk, proofBytes: pub.s.proofBytes };
    }
    if (usr.ok) {
      b.view = viewFromMap(usr.value, h);
      b.decodedView = viewFor({ ...b.view, barsB: 0, attunedShownB: 0 }, "challenger");
    }
    const won = b.settlement?.values.winner;
    console.log(`    result: ${won === true ? "WIN" : won === false ? "LOSS" : "?"} valid=${b.settlement?.values.valid}${evo.evolve ? ` radiant=${b.settlement?.values.radiant} elementRight=${b.settlement?.values.elementRight} element=${b.settlement?.values.element}` : ""}  public ${b.publicDecrypt.secondsFromReceipt}s/${pub.res.attempts}  view ${b.userDecrypt.secondsFromReceipt}s/${usr.attempts}  click->result ${b.clickToResultSeconds}s`);
    if (b.view) console.log(`    view ${JSON.stringify(b.view)} first=${b.decodedView.challengerFirst} strikes=${b.decodedView.strikes} bars=${b.decodedView.bars} effect=${b.decodedView.effectiveness} attuned=${b.decodedView.attunedShown}`);
    record.battles.push(b);
    save();
    if (hooks.afterBattle) await hooks.afterBattle({ b, h, battleNo: b.battleNo, receipt });
    save();
  }
  return session.creature(id);
}

// ------------------------------------------------------------------------------------------------------------
// Negative checks (player 1)
// ------------------------------------------------------------------------------------------------------------

async function natureChecks(id) {
  const ch = await session.read("getCreatureHandles", id);
  const element = ch.nature.element;
  const affinity = ch.nature.affinity;
  record.negative.ownNatureUserDecrypt = await expectDecryptFailure("P1 user-decrypts own nature (element, affinity) before evolution", () =>
    P1.sdk.decryption.decryptValues([element, affinity].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))),
  );
  record.negative.ownNaturePublicDecrypt = await expectDecryptFailure("public decryption of P1's nature before evolution", () => P1.sdk.decryption.decryptPublicValues([element, affinity]));
  record.negative.ownNatureHandles = { element, affinity };
  save();
}

const p1Hooks = {
  async beforeBattle({ c, pendingId, s, enc, evo }) {
    if (pendingId && !record.negative.battleWithoutSettling) {
      // same encrypted input, previous battle NOT settled (empty cleartexts and proof)
      record.negative.battleWithoutSettling = await expectRevert(`battle ${c.battlesPlayed + 1} without settling battle ${pendingId}`, session.as(P1.wallet).battle, [c.id ?? c.id, enc.handles, enc.proof, evo, "0x", "0x"]);
      // and with a tampered settlement (winner flipped)
      const t = tamper(s);
      record.negative.battleWithWrongSettlement = await expectRevert(`battle ${c.battlesPlayed + 1} with a wrong settlement of ${pendingId}`, session.as(P1.wallet).battle, [c.id, enc.handles, enc.proof, evo, t, s.proof]);
      save();
    }
  },
  async afterBattle({ b, h, battleNo }) {
    if (battleNo === 1) {
      const s = settlements.get(b.battleId);
      if (s) {
        record.negative.settleWrongCleartext = await expectRevert(`settle(${b.battleId}) with the winner flipped`, session.as(P1.wallet).settle, [b.battleId, tamper(s), s.proof]);
        record.negative.settleWrongCleartext.tampered = "winner bit flipped, same proof";
      }
      record.negative.strangerViewUserDecrypt = await expectDecryptFailure(`stranger ${STRANGER.wallet.address} user-decrypts P1's private view of battle ${b.battleId}`, () =>
        STRANGER.sdk.decryption.decryptValues([...h.shared, h.own[0], h.own[1]].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))),
      );
      record.negative.p2OwnOfP1 = b.defenderKind === "player"
        ? await expectDecryptFailure(`P2 (defender owner) user-decrypts P1's own bars/extra of battle ${b.battleId}`, () => P2.sdk.decryption.decryptValues([h.own[0], h.own[1]].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))))
        : "battle 1 defender is a seed; not applicable";
    }
    if (battleNo === 2 && b.settledInThisTx) {
      const prev = b.settledInThisTx;
      const s = settlements.get(prev);
      record.negative.secondSettlement = await expectRevert(`settle(${prev}) again after battle ${b.battleId} settled it`, session.as(P1.wallet).settle, [prev, s.cleartexts, s.proof]);
    }
  },
};

function tamper(s) {
  const types = s.handles.length === 5 ? ["bool", "bool", "bool", "bool", "uint8"] : ["bool", "bool"];
  const vals = ethers.AbiCoder.defaultAbiCoder().decode(types, s.cleartexts).map((x) => x);
  vals[0] = !vals[0];
  return ethers.AbiCoder.defaultAbiCoder().encode(types, vals);
}

// ------------------------------------------------------------------------------------------------------------
// Run
// ------------------------------------------------------------------------------------------------------------

const phase = (name) => {
  record.phases.push({ name, at: new Date().toISOString() });
  console.log(`\n== ${name}`);
  save();
};

try {
  if (!record.creatures.P2) {
    phase("P2 hatches and plays battle 1");
    record.creatures.P2 = await hatch(P2);
    await playCareer(P2, record.creatures.P2, { maxBattles: 1 });
  }
  if (!record.creatures.P1) {
    phase("P1 hatches");
    record.creatures.P1 = await hatch(P1);
    await natureChecks(record.creatures.P1);
  }
  phase("P1 career");
  const p1 = await playCareer(P1, record.creatures.P1, { hooks: p1Hooks });
  record.p1Final = p1;
  console.log(`P1 final: ${JSON.stringify(p1)}`);
  save();

  phase("P2 finishes its career");
  record.p2Final = await playCareer(P2, record.creatures.P2);
  save();

  if (drainMax > 0) {
    phase(`drain: P2 plays up to ${drainMax} more battles while seeds P1 fought are active`);
    record.creatures.P2extra ??= [];
    let left = drainMax;
    const targets = () => [...new Set(record.battles.filter((b) => b.player === "P1" && b.defenderKind === "seed").map((b) => b.defender))];
    for (;;) {
      const active = [];
      for (const t of targets()) if ((await session.creature(t)).status === "Active") active.push(t);
      record.drainTargetsActive = active;
      if (!active.length || left <= 0) break;
      let id = record.creatures.P2extra.at(-1);
      if (!id || (await session.creature(id)).status !== "Active") {
        try {
          id = await hatch(P2);
        } catch (err) {
          console.log(`  drain hatch failed: ${shortError(err)}`);
          break;
        }
        record.creatures.P2extra.push(id);
      }
      const before = record.battles.length;
      await playCareer(P2, id, { maxBattles: 1 });
      left -= record.battles.length - before;
      if (record.battles.length === before && (await session.creature(id)).status === "Active") break;
    }
  }

  if (!args["skip-reveal"]) {
    phase("revealDice where both creatures are retired");
    record.reveal = [];
    const ids = [...new Set(record.battles.map((b) => b.battleId))].sort((a, b) => a - b);
    for (const bid of ids) {
      const bt = await session.read("getBattle", bid);
      const cs = await session.creature(Number(bt.challenger));
      const ds = await session.creature(Number(bt.defender));
      const entry = { battleId: bid, challenger: cs.id, defender: ds.id, challengerStatus: cs.status, defenderStatus: ds.status };
      if (bt.diceRevealed) entry.result = "already revealed";
      else if (cs.status === "Retired" && ds.status === "Retired") {
        const { rec } = await session.send(P1.wallet, `revealDice ${bid}`, "revealDice", [bid], { extra: { battleId: bid } });
        entry.result = "revealed";
        entry.tx = rec.tx;
      } else {
        entry.result = "pending (not both retired)";
        entry.estimate = await session.estimate(P1.wallet, "revealDice", [bid], { tries: 1 }).then((x) => Number(x.gas)).catch((e) => e.reason);
      }
      console.log(`  battle ${bid}: ${entry.result}`);
      record.reveal.push(entry);
      save();
    }
  }
} catch (err) {
  record.fatal = shortError(err);
  console.error(`FATAL: ${record.fatal}\n${err.stack?.split("\n").slice(0, 4).join("\n")}`);
}

record.balancesAfter = {
  P1: (await provider.getBalance(p1Wallet.address)).toString(),
  P2: (await provider.getBalance(p2Wallet.address)).toString(),
};
record.spentWei = { P1: (BigInt(record.balancesBefore.P1) - BigInt(record.balancesAfter.P1)).toString(), P2: (BigInt(record.balancesBefore.P2) - BigInt(record.balancesAfter.P2)).toString() };
save();
console.log(`\nP1 balance ${ethers.formatEther(record.balancesAfter.P1)} ETH (spent ${ethers.formatEther(record.spentWei.P1)}), P2 ${ethers.formatEther(record.balancesAfter.P2)} ETH (spent ${ethers.formatEther(record.spentWei.P2)})`);
console.log(`record ${outFile}`);
for (const p of [P1, P2, STRANGER]) p.sdk.terminate?.();
provider.destroy();
process.exit(record.fatal ? 1 : 0);
