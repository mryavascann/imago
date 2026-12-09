// One first game (MODE_FIRST_GAME) on Sepolia, played as a lone evaluator would: one fresh wallet, hatch(0), six
// battles (1-2 vs the two tutorial seeds minted in hatch, 3-6 vs reserved first-game stock seeds or, on rc with the
// stock empty, rivals minted by the contract), each battle carrying the previous battle's settlement, the final
// `settle` (retires the player, its six rivals and opens the dice), then `publish` with KMS proofs and the
// chain-only "6/6 verified" from events (first-lib.mjs).
// Usage: node first-game-run.mjs --deployment m2|rc|final --player PLAYER2_PRIVATE_KEY [--no-evolve] [--evolve-at <n>]
//                                [--negative] [--pause-after <battleNo>] [--resume <record.json>] [--setups a|b|c|weak|weak2]
//   default        evolve as soon as the gate opens, with the sign reader's guesses (sign-reader.mjs)
//   --evolve-at n  evolve in battle n (the gate must be open then), with the sign reader's guesses
//   --no-evolve    never evolve; battle 6 carries the sign reader's guesses as end-of-life guesses
//                  (automatic evolution when battle 6 settles)
//   --unlikely-element  evolve with the element the sign reader rates LEAST likely (aims at Scarred); affinity = best
//   --negative     negative checks on the way (each is a staticCall/estimateGas or a refused decryption; no tx)
//   --pause-after  stop after that battle (record saved); continue later with --resume <record>
// rc (packed handles): the settlement is [winner, valid] or [winner, valid, evolution code]; the owner's view is
// two handles (shared euint64 + own euint16), decoded with unpackView / viewFor from @imago/rules.
// The player's own private view of each battle is user-decrypted during the run (as the app shows it, and as input
// for the sign reader); the verification after the career uses only events.
// Record: docs/measurements/first-game-sepolia-<deployment>-<time>.json (rewritten after every step).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, envWallet, EXPLORER, makeSdk, MEASUREMENTS_DIR, parseArgs, secondsSince, shortError, writeJson } from "./lib.mjs";
import { assertValidSetup, decodeRevert, DEPLOYMENT_NAME, encryptSetup, eventsNamed, GAME_ADDRESS, NO_EVOLVE, PACKED, pickHandle, retrying, SEED_KIND_NAME, Session } from "./game-lib.mjs";
import { publishCareer, publishWithWrongCleartext, verifyFromEvents } from "./first-lib.mjs";
import { readSigns } from "./sign-reader.mjs";
import { applyBattle, decodeEvolutionCode, gateStatus, newCareer, unpackView, viewFor } from "../../packages/rules/src/index.js";

const SETUPS = {
  a: [[[5, 3, 4, 4], 2], [[4, 4, 4, 4], 0], [[6, 2, 5, 3], 1], [[4, 3, 4, 5], 3], [[5, 4, 4, 3], 0], [[6, 3, 4, 3], 2]],
  b: [[[4, 4, 4, 4], 1], [[3, 5, 3, 5], 3], [[5, 3, 6, 2], 2], [[6, 2, 4, 4], 0], [[4, 5, 3, 4], 1], [[5, 2, 5, 4], 2]],
  c: [[[3, 4, 4, 5], 3], [[5, 4, 3, 4], 0], [[4, 2, 6, 4], 2], [[6, 3, 3, 4], 0], [[4, 4, 5, 3], 1], [[5, 3, 3, 5], 3]],
  // battles 3-6 deliberately weak (to reach 0 hearts in battle 6). `weak` (final, attempt 1) came from a sampling run
  // whose random generator was degenerate (float overflow), so its "0% wins" was wrong: on-chain it won 3 of 4.
  // `weak2`: the four lowest engine win rates against the 12 stock seeds over 3,000 battles with Math.random natures,
  // arenas and dice (about 15-16% each; losing all four about 50%).
  weak: [[[4, 4, 4, 4], 1], [[3, 5, 3, 5], 3], [[6, 0, 2, 8], 0], [[5, 1, 2, 8], 2], [[6, 1, 1, 8], 1], [[7, 0, 1, 8], 0]],
  weak2: [[[4, 4, 4, 4], 1], [[3, 5, 3, 5], 3], [[6, 0, 4, 6], 3], [[8, 0, 4, 4], 3], [[8, 0, 6, 2], 3], [[8, 0, 2, 6], 3]],
};
for (const list of Object.values(SETUPS)) for (const [s, f] of list) assertValidSetup(s, f);

const args = parseArgs(process.argv.slice(2));
if (DEPLOYMENT_NAME === "m1") throw new Error("the first game needs --deployment m2 (or later)");
const keyName = String(args.player ?? "");
if (!/^[A-Z0-9_]+_PRIVATE_KEY$/.test(keyName)) throw new Error("give --player <NAME>_PRIVATE_KEY");
const noEvolve = !!args["no-evolve"];
const evolveAt = Number(args["evolve-at"] ?? 0);
if (evolveAt && (noEvolve || evolveAt < 1 || evolveAt > 6)) throw new Error("--evolve-at takes 1..6 and excludes --no-evolve");
const negative = !!args.negative;
const unlikelyElement = !!args["unlikely-element"];
if (unlikelyElement && noEvolve) throw new Error("--unlikely-element needs an in-life evolution");
const pauseAfter = Number(args["pause-after"] ?? 0);

const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
session.head = await provider.getBlockNumber();
const wallet = envWallet(keyName, provider);
// count every signature the SDK asks the wallet for (user-decryption permits)
const signatures = { typedData: 0, message: 0 };
for (const [m, k] of [["signTypedData", "typedData"], ["signMessage", "message"]]) {
  const orig = wallet[m].bind(wallet);
  wallet[m] = async (...a) => {
    signatures[k]++;
    return orig(...a);
  };
}
const { sdk, core, meta } = await makeSdk("alpha", { signer: wallet, rpcUrl });

const resumed = args.resume ? JSON.parse(readFileSync(args.resume, "utf8")) : null;
const record = resumed ?? {
  kind: "first-game-run",
  deployment: DEPLOYMENT_NAME,
  game: GAME_ADDRESS,
  sdk: meta.npm,
  at: new Date().toISOString(),
  node: process.version,
  rpcUrl,
  player: { key: keyName.replace("_PRIVATE_KEY", ""), address: wallet.address },
  mode: noEvolve ? "no-evolve (end-of-life guesses in battle 6)" : evolveAt ? `evolve in battle ${evolveAt} (sign reader)` : unlikelyElement ? "evolve when the gate opens, least likely element (aims at Scarred)" : "evolve when the gate opens (sign reader)",
  setups: String(args.setups ?? (noEvolve ? "b" : "a")),
  battles: [],
  txs: [],
  negative: {},
  pauses: [],
  signatures: { typedData: 0, message: 0 },
};
const setups = SETUPS[record.setups];
const outFile = args.resume ?? join(MEASUREMENTS_DIR, `first-game-sepolia-${DEPLOYMENT_NAME}-${record.at.replace(/[:.]/g, "-")}.json`);
session.txs = record.txs;
const sigBase = { ...record.signatures };
const save = () => {
  record.signatures = { typedData: sigBase.typedData + signatures.typedData, message: sigBase.message + signatures.message };
  writeJson(outFile, record);
};
record.balanceBefore ??= (await provider.getBalance(wallet.address)).toString();
console.log(`rpc ${rpcUrl}  deployment ${DEPLOYMENT_NAME}  game ${GAME_ADDRESS}\nplayer ${record.player.key} ${wallet.address} ${ethers.formatEther(record.balanceBefore)} ETH  mode: ${record.mode}\nrecord ${outFile}`);
if (resumed) record.pauses.push({ resumedAt: new Date().toISOString() });

let negSeconds = 0; // time spent in negative checks (subtracted from the wall clock)
const timed = async (fn) => {
  const t = performance.now();
  try {
    return await fn();
  } finally {
    negSeconds += secondsSince(t);
  }
};

// ------------------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------------------

const settlements = new Map();
async function decryptSettlement(bid) {
  const handles = [...(await session.read("settlementHandles", bid))];
  const res = await retrying(core, `settlement ${bid}`, () => sdk.decryption.decryptPublicValues(handles));
  if (!res.ok) return { res };
  const cleartexts = res.value.abiEncodedClearValues;
  const proof = res.value.decryptionProof;
  let values;
  if (PACKED) {
    // [winner, valid] or [winner, valid, evolution code]
    const evo = handles.length === 3;
    const d = ethers.AbiCoder.defaultAbiCoder().decode(evo ? ["bool", "bool", "uint8"] : ["bool", "bool"], cleartexts);
    const code = evo ? decodeEvolutionCode(d[2]) : null;
    values = { winner: d[0], valid: d[1], ...(code ? { code: Number(d[2]), radiant: code.radiant, elementRight: code.elementRight, element: code.element } : {}) };
  } else {
    const evo = handles.length === 5;
    const types = evo ? ["bool", "bool", "bool", "bool", "uint8"] : ["bool", "bool"];
    const d = ethers.AbiCoder.defaultAbiCoder().decode(types, cleartexts).map((x) => (typeof x === "bigint" ? Number(x) : x));
    values = { winner: d[0], valid: d[1], ...(evo ? { radiant: d[2], elementRight: d[3], element: d[4] } : {}) };
  }
  const s = { cleartexts, proof, values, handles: handles.length, proofBytes: (proof.length - 2) / 2 };
  settlements.set(bid, s);
  return { res, s };
}

async function userDecryptView(h) {
  const handles = PACKED ? [h.shared, h.ownChallenger] : [...h.shared, h.own[0], h.own[1]];
  return retrying(core, "view", () => sdk.decryption.decryptValues([...new Set(handles)].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))));
}

/** Handles of a battle from its `BattleHandles` event (rc: one handle per packed value). */
function handlesOf(hEv) {
  if (PACKED) return { winner: hEv.winner, shared: hEv.shared, ownChallenger: hEv.ownChallenger, ownDefender: hEv.ownDefender, setup: hEv.setup, dice: hEv.dice, defenderValid: hEv.defenderValid };
  return { winner: hEv.winner, shared: [...hEv.shared], own: [...hEv.own], setup: [...hEv.setup], dice: [...hEv.dice] };
}

async function expectRevert(label, fn, params) {
  const out = {};
  try {
    await fn.staticCall(...params, { blockTag: session.head || "latest" });
    out.reverted = false;
  } catch (err) {
    out.reverted = true;
    out.error = decodeRevert(err);
  }
  try {
    out.estimateGas = Number(await fn.estimateGas(...params));
  } catch (err) {
    out.estimateError = decodeRevert(err);
  }
  console.log(`  NEG ${label}: ${out.reverted ? `reverts ${out.error}` : "DID NOT REVERT"}; estimateGas: ${out.estimateError ?? out.estimateGas}`);
  return { label, ...out };
}

async function expectDecryptFailure(label, fn, seconds = 12) {
  const r = await retrying(core, label, fn, { maxSeconds: seconds, interval: 1.5, quiet: true });
  const out = { label, refused: !r.ok, attempts: r.attempts, seconds: r.seconds, lastError: r.lastError ?? null };
  console.log(`  NEG ${label}: ${out.refused ? "refused" : "DECRYPTED (unexpected)"} after ${out.attempts} attempts: ${(out.lastError ?? "").slice(0, 180)}`);
  return out;
}

const viewFromMap = (map, h) => {
  if (PACKED) {
    const v = unpackView({ shared: pickHandle(map, h.shared), ownChallenger: pickHandle(map, h.ownChallenger) });
    return { hitView: v.hitView, flags: v.flags, barsA: v.barsA, extraA: v.extraA };
  }
  const n = (x) => Number(pickHandle(map, x));
  return { hitView: h.shared.slice(0, 6).map(n), flags: n(h.shared[6]), barsA: n(h.own[0]), extraA: n(h.own[1]) };
};

/** Mid-career checks on a reserved rival (stock or minted) the player has fought: no pop, no publish, no decryption. */
async function rivalMidCareerChecks(rid, kind) {
  const out = { rival: rid, kind };
  out.pop = await expectRevert(`popSeed(${rid}) on the ${kind} rival mid-career`, session.as(wallet).popSeed, [rid, "0x", "0x"]);
  out.publish = await expectRevert(`publish([${rid}], []) on the ${kind} rival mid-career`, session.as(wallet).publish, [[rid], [], "0x", "0x"]);
  const rh = await session.read("getCreatureHandles", rid);
  const hs = PACKED ? [rh.nature.element, rh.nature.affinity, rh.seedSetup] : [rh.nature.element, rh.nature.affinity];
  out.handles = hs;
  out.publicDecrypt = await expectDecryptFailure(`public decryption of the ${kind} rival ${rid}'s nature + packed setup mid-career`, () => sdk.decryption.decryptPublicValues(hs));
  out.playerUserDecrypt = await expectDecryptFailure(`the player user-decrypts the ${kind} rival ${rid}'s nature + packed setup mid-career`, () =>
    sdk.decryption.decryptValues(hs.map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))),
  );
  return out;
}

// rules career model fed with the settled results (to decide the gate as the app does)
function modelFrom(battles) {
  let m = newCareer("firstGame");
  for (const b of battles) {
    if (!b.settlement) break;
    m = applyBattle(m, { won: b.settlement.values.winner, evolution: b.evolve ? (b.settlement.values.radiant ? "radiant" : b.settlement.values.elementRight ? "plain" : "scarred") : undefined });
  }
  return m;
}

// ------------------------------------------------------------------------------------------------------------
// run
// ------------------------------------------------------------------------------------------------------------

try {
  if (!record.creature) {
    const open = await session.read("firstGameOpen", wallet.address);
    const owned = (await session.read("creaturesOf", wallet.address)).map(Number);
    record.precondition = { firstGameOpen: open, creaturesOf: owned };
    if (!open || owned.length) throw new Error(`${wallet.address} is not fresh on this contract (firstGameOpen ${open}, creatures ${owned})`);
    record.t0 = new Date().toISOString();
    record.tStartPerf = performance.now();
    const { rec, events } = await session.send(wallet, "hatch(0) first game", "hatch", [0]);
    const id = Number(eventsNamed(events, "Hatched").find((e) => e.args.owner === wallet.address).args.id);
    const kinds = eventsNamed(events, "SeedKind").map((e) => ({ id: Number(e.args.id), kind: SEED_KIND_NAME[Number(e.args.kind)], player: Number(e.args.player) }));
    const sel = eventsNamed(events, "OpponentSelected")[0];
    record.creature = id;
    record.tutorials = kinds;
    rec.creature = id;
    const c = await session.creature(id);
    record.afterHatch = { hearts: c.hearts, mode: c.mode, opponent: c.opponent, candidates: c.candidates, arena: Number(sel.args.arena), hatchedEvents: eventsNamed(events, "Hatched").map((e) => ({ id: Number(e.args.id), owner: e.args.owner, seed: e.args.seed })) };
    console.log(`  hatched first-game creature ${id}; tutorial seeds ${kinds.map((k) => `${k.id} (${k.kind})`).join(", ")}; battle 1 vs ${c.opponent} arena ${sel.args.arena}; hearts ${c.hearts}`);
    save();

    if (negative) {
      await timed(async () => {
        record.negative.secondFirstGame = await expectRevert("second hatch(0) from the same wallet", session.as(wallet).hatch, [0]);
        record.negative.popTutorial = await expectRevert(`popSeed(${id + 1}) on the active reserved tutorial seed`, session.as(wallet).popSeed, [id + 1, "0x", "0x"]);
        const ch = await session.read("getCreatureHandles", id);
        record.negative.ownNatureUserDecrypt = await expectDecryptFailure("owner user-decrypts its own nature right after hatch", () =>
          sdk.decryption.decryptValues([ch.nature.element, ch.nature.affinity].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))),
        );
        record.negative.ownNaturePublicDecrypt = await expectDecryptFailure("public decryption of the creature's nature right after hatch", () => sdk.decryption.decryptPublicValues([ch.nature.element, ch.nature.affinity]));
        const t1 = await session.read("getCreatureHandles", id + 1);
        const t1Handles = PACKED ? [t1.nature.element, t1.seedSetup] : [t1.nature.element, t1.seedSetup[4]];
        record.negative.tutorialSetupPublicDecrypt = await expectDecryptFailure(`public decryption of tutorial seed 1's nature and ${PACKED ? "packed setup (focus)" : "focus"}`, () => sdk.decryption.decryptPublicValues(t1Handles));
        const pools = { unevolved: (await session.read("getPool", false)).map(Number), evolved: (await session.read("getPool", true)).map(Number), stock: (await session.read("getStock")).map(Number) };
        record.negative.tutorialsOutsidePools = { pools, tutorialsListed: [id + 1, id + 2].filter((t) => [...pools.unevolved, ...pools.evolved, ...pools.stock].includes(t)) };
        console.log(`  NEG tutorial seeds in any pool/stock: ${record.negative.tutorialsOutsidePools.tutorialsListed.length ? "YES (unexpected)" : "no"}`);
        save();
      });
    }
  }
  const id = record.creature;

  // ---- battles ----
  for (;;) {
    const c = await session.creature(id);
    if (c.status !== "Active") break;
    const pendingId = c.lastBattle && !c.lastBattleSettled ? c.lastBattle : 0;
    let s = pendingId ? settlements.get(pendingId) : null;
    if (pendingId && !s) {
      s = (await decryptSettlement(pendingId)).s;
      if (!s) throw new Error(`settlement of ${pendingId} not decryptable`);
      const b = record.battles.find((x) => x.battleId === pendingId);
      if (b && !b.settlement) b.settlement = { values: s.values, proofBytes: s.proofBytes };
    }
    if (c.battlesPlayed >= 6) {
      // ---- final settle: retires the player, its six rivals, opens the dice ----
      const { rec, events, tReceipt } = await session.send(wallet, `settle battle ${pendingId} (final)`, "settle", [pendingId, s.cleartexts, s.proof], { extra: { battleId: pendingId } });
      record.finalSettle = {
        tx: rec.tx,
        gasUsed: rec.gasUsed,
        retired: eventsNamed(events, "Retired").map((e) => ({ id: Number(e.args.id), reason: ["None", "Finished", "Fled", "Timeout", "SeedDone", "Popped", "WithPlayer"][Number(e.args.reason)], scoreX2: Number(e.args.scoreX2) })),
        diceRevealed: eventsNamed(events, "DiceRevealed").map((e) => Number(e.args.battleId)),
        evolutionSettled: eventsNamed(events, "EvolutionSettled").map((e) => ({ id: Number(e.args.id), evoClass: Number(e.args.evoClass), element: Number(e.args.element), form: Number(e.args.form), cardX2: Number(e.args.cardX2) })),
        battleSettled: eventsNamed(events, "BattleSettled").map((e) => ({ battleId: Number(e.args.battleId), challengerWins: e.args.challengerWins, wins: Number(e.args.wins), hearts: Number(e.args.hearts) })),
      };
      record.tFinalSettlePerf = tReceipt;
      record.negSecondsBeforeSettle = Number(negSeconds.toFixed(3));
      console.log(`  final settle: retired ${record.finalSettle.retired.map((r) => `${r.id}:${r.reason}`).join(", ")}; dice revealed for ${record.finalSettle.diceRevealed.join(",")}`);
      save();
      break;
    }

    const model = modelFrom(record.battles.filter((b) => b.creature === id));
    const battleNo = c.battlesPlayed + 1;
    const [setup, focus] = setups[battleNo - 1];
    assertValidSetup(setup, focus, `battle ${battleNo}`);
    const obs = record.battles.filter((b) => b.view && !b.evolve && !b.evolvedBefore).map((b) => ({ setup: b.setup, focus: b.focus, arena: b.arena, view: b.view }));
    let evo = NO_EVOLVE;
    let signs = null;
    const gate = gateStatus(model);
    if (evolveAt && battleNo === evolveAt && !(gate.open && c.evolvedAt === 0)) throw new Error(`--evolve-at ${evolveAt}: gate not open before battle ${battleNo}`);
    if (!noEvolve && gate.open && c.evolvedAt === 0 && (!evolveAt || battleNo === evolveAt)) {
      if (negative && evolveAt) {
        await timed(async () => {
          const ch = await session.read("getCreatureHandles", id);
          record.negative.ownNatureBeforeLateEvolution = await expectDecryptFailure(`owner user-decrypts its own nature before evolving in battle ${battleNo} (gate open, ${c.battlesPlayed} battles)`, () =>
            sdk.decryption.decryptValues([ch.nature.element, ch.nature.affinity].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))),
          );
        });
      }
      signs = readSigns(obs);
      // --unlikely-element: the element the reader rates least likely (aims at Scarred), affinity = its best guess
      const worst = signs.elementP.indexOf(Math.min(...signs.elementP));
      evo = { evolve: true, guessElement: unlikelyElement ? worst : signs.best.element, guessAffinity: signs.best.affinity };
      console.log(`  gate open before battle ${battleNo}: evolving with guesses element ${evo.guessElement}, affinity ${evo.guessAffinity} (reader p=${signs.best.p}, element marginals ${signs.elementP.join("/")}${unlikelyElement ? ", least likely element chosen" : ""}, from ${obs.length} battles)`);
    } else if (battleNo === 6 && c.evolvedAt === 0) {
      signs = readSigns(obs);
      evo = { evolve: false, guessElement: signs.best.element, guessAffinity: signs.best.affinity };
      console.log(`  battle 6 unevolved: end-of-life guesses element ${evo.guessElement}, affinity ${evo.guessAffinity} (reader p=${signs.best.p}, from ${obs.length} battles)`);
      if (negative) {
        await timed(async () => {
          const ch = await session.read("getCreatureHandles", id);
          record.negative.ownNatureBeforeBattle6 = await expectDecryptFailure("owner user-decrypts its own nature before battle 6 (unevolved, 5 battles played)", () =>
            sdk.decryption.decryptValues([ch.nature.element, ch.nature.affinity].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))),
          );
        });
      }
    }
    const before = { opponent: c.opponent, candidates: c.candidates, arena: c.arena, wins: c.wins, hearts: c.hearts };
    const oppView = await session.creature(c.opponent);
    const stockBefore = PACKED ? Number(await session.read("stockCount")) : null;
    const oppDrawn = PACKED && oppView.seedKind === 4 ? (await session.read("getCreatureHandles", c.opponent)).nature.element !== ethers.ZeroHash : null;

    const tClick = performance.now();
    const enc = await encryptSetup(sdk, wallet, setup, focus);
    if (negative && pendingId && battleNo === 3) {
      // the same battle without the previous battle's settlement (empty cleartexts and proof) must revert
      await timed(async () => {
        record.negative.battleWithoutSettlement = await expectRevert(`battle ${battleNo} without settling battle ${pendingId} (empty cleartexts/proof)`, session.as(wallet).battle, [id, enc.handles, enc.proof, evo, "0x", "0x"]);
        save();
      });
    }
    const params = [id, enc.handles, enc.proof, evo, s?.cleartexts ?? "0x", s?.proof ?? "0x"];
    const mintTag = oppView.seedKind === 4 ? (oppDrawn ? " (drawn earlier)" : " (drawn here)") : "";
    const label = `battle ${battleNo}${evo.evolve ? " + evolve" : battleNo === 6 && c.evolvedAt === 0 ? " + end-of-life guesses" : ""}${pendingId ? ` (settles ${pendingId})` : ""} vs ${SEED_KIND_NAME[oppView.seedKind]} #${c.opponent}${mintTag}`;
    const { rec, tReceipt, events } = await session.send(wallet, label, "battle", params, { extra: { encryptSeconds: enc.seconds, settlesBattle: pendingId || null, battleNo } });
    const fought = eventsNamed(events, "BattleFought")[0].args;
    const hEv = eventsNamed(events, "BattleHandles")[0].args;
    const bid = Number(fought.battleId);
    const h = handlesOf(hEv);
    const mintedNext = eventsNamed(events, "SeedKind").filter((e) => Number(e.args.kind) === 4).map((e) => Number(e.args.id));
    const sealedHere = eventsNamed(events, "SeedSealed").map((e) => ({ id: Number(e.args.id), setup: e.args.setup }));
    if (mintedNext.length) {
      rec.label += ` + mints next rival #${mintedNext.join(",")}`;
      console.log(`    (this tx minted the next rival #${mintedNext.join(",")})`);
    }
    rec.defenderKind = SEED_KIND_NAME[oppView.seedKind];
    rec.mintedRivalDrawnHere = oppView.seedKind === 4 ? !oppDrawn : null;
    rec.mintsNextRival = mintedNext.length > 0;
    const b = {
      creature: id,
      battleId: bid,
      battleNo: Number(fought.battleNo),
      defender: Number(fought.defender),
      defenderKind: SEED_KIND_NAME[oppView.seedKind],
      defenderReservedFor: oppView.reservedFor,
      stockBefore,
      stockAfter: PACKED ? Number(await session.read("stockCount")) : null,
      mintedRivalDrawnHere: rec.mintedRivalDrawnHere,
      seedSealedHere: sealedHere,
      mintsNextRival: mintedNext,
      arena: Number(fought.arena),
      before,
      setup,
      focus,
      evolve: evo.evolve ? { guessElement: evo.guessElement, guessAffinity: evo.guessAffinity, reader: signs } : null,
      endOfLifeGuesses: !evo.evolve && battleNo === 6 && c.evolvedAt === 0 ? { guessElement: evo.guessElement, guessAffinity: evo.guessAffinity, reader: signs } : null,
      evolvedBefore: c.evolvedAt !== 0,
      settledInThisTx: pendingId || null,
      settledEvent: eventsNamed(events, "BattleSettled").map((e) => ({ battleId: Number(e.args.battleId), challengerWins: e.args.challengerWins, wins: Number(e.args.wins), hearts: Number(e.args.hearts) })),
      evolutionSettledEvent: eventsNamed(events, "EvolutionSettled").map((e) => ({ evoClass: Number(e.args.evoClass), element: Number(e.args.element), form: Number(e.args.form), cardX2: Number(e.args.cardX2) })),
      nextOpponent: eventsNamed(events, "OpponentSelected").map((e) => ({ opponent: Number(e.args.opponent), arena: Number(e.args.arena) }))[0] ?? null,
      tx: rec.tx,
      gasEstimate: rec.gasEstimate,
      gasUsed: rec.gasUsed,
      encryptSeconds: enc.seconds,
      confirmSeconds: rec.confirmSeconds,
      handles: h,
    };
    console.log(`  battle ${bid}: #${id} battle ${b.battleNo} vs ${b.defenderKind} #${b.defender} (reserved for ${b.defenderReservedFor}), arena ${b.arena}`);

    const [pub, usr] = await Promise.all([decryptSettlement(bid), userDecryptView(h)]);
    const fromReceipt = (r) => (r.ok ? Number(((r.doneAt - tReceipt) / 1000).toFixed(3)) : null);
    b.publicDecrypt = { ok: pub.res.ok, attempts: pub.res.attempts, secondsFromReceipt: fromReceipt(pub.res), errors: pub.res.errors, error: pub.res.error };
    b.userDecrypt = { ok: usr.ok, attempts: usr.attempts, secondsFromReceipt: fromReceipt(usr), errors: usr.errors, error: usr.error };
    b.secondsReceiptToBoth = pub.res.ok && usr.ok ? Math.max(b.publicDecrypt.secondsFromReceipt, b.userDecrypt.secondsFromReceipt) : null;
    b.clickToResultSeconds = b.secondsReceiptToBoth == null ? null : Number((enc.seconds + rec.confirmSeconds + b.secondsReceiptToBoth).toFixed(3));
    // wall clock from "click" (before encryption) to both results, including eth_estimateGas and nonce lookup
    b.estimateSeconds = rec.estimateSeconds;
    b.clickToResultWallSeconds = pub.res.ok && usr.ok ? Number(((Math.max(pub.res.doneAt, usr.doneAt) - tClick) / 1000).toFixed(3)) : null;
    if (pub.s) b.settlement = { values: pub.s.values, handles: pub.s.handles, proofBytes: pub.s.proofBytes };
    if (usr.ok) {
      b.view = viewFromMap(usr.value, h);
      const dv = viewFor({ ...b.view, barsB: 0, attunedShownB: 0 }, "challenger");
      b.decodedView = { challengerFirst: dv.challengerFirst, strikes: dv.strikes, bars: dv.bars, effectiveness: dv.effectiveness, attunedShown: dv.attunedShown };
    }
    const v = b.settlement?.values;
    console.log(`    result: ${v?.winner === true ? "WIN" : v?.winner === false ? "LOSS" : "?"} valid=${v?.valid}${v?.radiant !== undefined ? ` radiant=${v.radiant} elementRight=${v.elementRight} element=${v.element}` : ""}  public ${b.publicDecrypt.secondsFromReceipt}s/${pub.res.attempts}  view ${b.userDecrypt.secondsFromReceipt}s/${usr.attempts}  click->result ${b.clickToResultSeconds}s`);
    record.battles.push(b);
    save();

    if (negative && b.battleNo === 1) {
      await timed(async () => {
        record.negative.revealDiceMidCareer = await expectRevert(`revealDice(${bid}) mid-career`, session.as(wallet).revealDice, [bid]);
        record.negative.publishBattleMidCareer = await expectRevert(`publish([], [${bid}]) mid-career`, session.as(wallet).publish, [[], [bid], "0x", "0x"]);
        record.negative.publishTutorialMidCareer = await expectRevert(`publish([${id + 1}], []) mid-career (tutorial seed active)`, session.as(wallet).publish, [[id + 1], [], "0x", "0x"]);
        record.negative.diceUserOrPublicDecryptMidCareer = await expectDecryptFailure(`public decryption of battle ${bid}'s dice mid-career`, () => sdk.decryption.decryptPublicValues(PACKED ? [h.dice] : h.dice.slice(0, 3)));
        save();
      });
    }
    if (negative && b.battleNo === 2 && b.settledInThisTx) {
      await timed(async () => {
        const s1 = settlements.get(b.settledInThisTx);
        record.negative.doubleSettlement = await expectRevert(`settle(${b.settledInThisTx}) again (already settled by battle ${b.battleNo})`, session.as(wallet).settle, [b.settledInThisTx, s1.cleartexts, s1.proof]);
        save();
      });
    }
    if (negative && (b.defenderKind === "stock" || b.defenderKind === "minted")) {
      record.negative.rivalMidCareer ??= {};
      if (!record.negative.rivalMidCareer[b.defenderKind]) {
        await timed(async () => {
          record.negative.rivalMidCareer[b.defenderKind] = await rivalMidCareerChecks(b.defender, b.defenderKind);
          const nc = await session.creature(id);
          if (nc.opponent && nc.opponent !== b.defender) {
            const nv = await session.creature(nc.opponent);
            const nh = await session.read("getCreatureHandles", nc.opponent);
            record.negative.rivalMidCareer[`next_${b.defenderKind}`] = { rival: nc.opponent, kind: SEED_KIND_NAME[nv.seedKind], natureElementHandle: nh.nature.element, drawn: nh.nature.element !== ethers.ZeroHash };
            record.negative.rivalMidCareer[`next_${b.defenderKind}`].pop = await expectRevert(`popSeed(${nc.opponent}) on the next (${SEED_KIND_NAME[nv.seedKind]}) rival`, session.as(wallet).popSeed, [nc.opponent, "0x", "0x"]);
            record.negative.rivalMidCareer[`next_${b.defenderKind}`].publish = await expectRevert(`publish([${nc.opponent}], []) on the next rival`, session.as(wallet).publish, [[nc.opponent], [], "0x", "0x"]);
          }
          save();
        });
      }
    }
    if (negative && b.battleNo === 2) {
      await timed(async () => {
        const nc = await session.creature(id);
        const sv = await session.creature(nc.opponent);
        const stock = (await session.read("getStock")).map(Number);
        const pools = [...(await session.read("getPool", false)), ...(await session.read("getPool", true))].map(Number);
        record.negative.reservedStock = { opponentForBattle3: nc.opponent, seedKind: SEED_KIND_NAME[sv.seedKind], reservedFor: sv.reservedFor, stillInStock: stock.includes(nc.opponent), inAPool: pools.includes(nc.opponent), stockNow: stock };
        console.log(`  NEG battle-3 rival ${nc.opponent} (${SEED_KIND_NAME[sv.seedKind]}) reserved for ${sv.reservedFor}; still offered in the stock: ${stock.includes(nc.opponent)}; in a pool: ${pools.includes(nc.opponent)}`);
        record.negative.popReservedStock = await expectRevert(`popSeed(${nc.opponent}) on the reserved ${SEED_KIND_NAME[sv.seedKind]} rival`, session.as(wallet).popSeed, [nc.opponent, "0x", "0x"]);
        save();
      });
    }
    if (pauseAfter && b.battleNo === pauseAfter) {
      record.pauses.push({ pausedAt: new Date().toISOString(), afterBattle: b.battleNo });
      save();
      console.log(`paused after battle ${b.battleNo}; continue with --resume ${outFile}`);
      sdk.terminate?.();
      provider.destroy();
      process.exit(0);
    }
  }

  // ---- publish + chain-only verification ----
  if (record.finalSettle && !record.verification) {
    const tPub = performance.now();
    const pub = await publishCareer(session, { sdk, core, wallet, id: record.creature });
    record.publish = { creatureIds: pub.creatureIds, battleIds: pub.battleIds, chunks: pub.chunks.map(({ cleartexts, proof, ...rest }) => rest), seconds: secondsSince(tPub) };
    save();
    const tVer = performance.now();
    const views = Object.fromEntries(record.battles.filter((b) => b.view).map((b) => [b.battleId, b.view]));
    record.verification = await verifyFromEvents(session, record.creature, { recordedViews: views });
    record.verification.seconds = secondsSince(tVer);
    record.tEndPerf = performance.now();
    console.log(`  VERIFIED ${record.verification.summary}; career fields ${record.verification.careerOk ? "match" : "DIFFER"} the rules (${JSON.stringify(record.verification.careerChecks)})`);
    for (const r of record.verification.battles) console.log(`    battle ${r.battleId} (${r.defenderKind} #${r.defender}): ${r.result} engine ${r.engineWins} settled ${r.settledWins}${r.engineWinsWithoutWeakening !== undefined ? ` (without weakening: ${r.engineWinsWithoutWeakening})` : ""} view ${r.viewMatchesOwnersDecryption ?? "n/a"}`);
    save();
    if (negative) {
      await timed(async () => {
        record.negative.publishWrongCleartext = await publishWithWrongCleartext(session, wallet, pub.chunks[0]);
        console.log(`  NEG publish with one cleartext word changed: ${record.negative.publishWrongCleartext.reverted ? `reverts ${record.negative.publishWrongCleartext.error}` : "DID NOT REVERT"}`);
        const b1 = record.battles[0].battleId;
        record.negative.revealDiceAfterCareer = await expectRevert(`revealDice(${b1}) after the career (opened by the final settle)`, session.as(wallet).revealDice, [b1]);
        save();
      });
    }
  }
} catch (err) {
  record.fatal = shortError(err);
  console.error(`FATAL: ${record.fatal}\n${err.stack?.split("\n").slice(0, 4).join("\n")}`);
}

// ---- summary: transactions, signatures, gas, ETH, wall clock ----
const mine = record.txs.filter((t) => t.from.toLowerCase() === wallet.address.toLowerCase());
record.summary = {
  playerTxs: mine.length,
  byFunction: mine.reduce((m, t) => ((m[t.function] = (m[t.function] ?? 0) + 1), m), {}),
  gasUsed: mine.reduce((s, t) => s + t.gasUsed, 0),
  costWei: mine.reduce((s, t) => s + BigInt(t.costWei), 0n).toString(),
  walletSignatures: { transactions: mine.length, typedData: record.signatures.typedData + 0, message: record.signatures.message },
};
// hatch -> final settle is measured in one process when no pause came before the final settle; publish + verify are
// measured on their own (a resumed run continues in another process)
const pausedBeforeSettle = record.pauses.some((p) => p.afterBattle);
if (record.tStartPerf && record.tFinalSettlePerf && !pausedBeforeSettle && record.publish && record.verification) {
  const toSettle = (record.tFinalSettlePerf - record.tStartPerf) / 1000;
  record.wallClock = {
    hatchToFinalSettleReceiptSeconds: Number(toSettle.toFixed(3)),
    negativeCheckSecondsBeforeSettle: record.negSecondsBeforeSettle ?? null,
    publishSeconds: record.publish.seconds,
    verificationSeconds: record.verification.seconds,
    firstGameWithoutPausesSeconds: Number((toSettle - (record.negSecondsBeforeSettle ?? 0) + record.publish.seconds + record.verification.seconds).toFixed(3)),
    note: record.pauses.length ? "publish + verification ran in a resumed process; the total adds the measured parts" : "one process",
  };
}
record.balanceAfter = (await provider.getBalance(wallet.address)).toString();
record.spentWei = (BigInt(record.balanceBefore) - BigInt(record.balanceAfter)).toString();
save();
console.log(`\nplayer txs ${record.summary.playerTxs} ${JSON.stringify(record.summary.byFunction)}, gas ${record.summary.gasUsed}, signatures ${JSON.stringify(record.signatures)}; wall clock ${JSON.stringify(record.wallClock ?? null)}`);
console.log(`balance ${ethers.formatEther(record.balanceAfter)} ETH (spent ${ethers.formatEther(record.spentWei)})\nrecord ${outFile}  ${EXPLORER}/address/${wallet.address}`);
sdk.terminate?.();
provider.destroy();
process.exit(record.fatal ? 1 : 0);
