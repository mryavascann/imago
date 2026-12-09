// First game on Sepolia: chain-only publication and verification (used by first-game-run.mjs and verify-first-game.mjs).
// - publishCareer: `publishHandles(creatures, battles)` of a retired first-game creature (the creature, its six rivals,
//   its six battles), public decryption with KMS proof in chunks of at most 50 handles (measured relayer limit, see
//   MAX_VALUES_PER_REQUEST; also at most 2,048 bits), and `publish(...)` per chunk. The handle list is sent to the relayer exactly as the contract lists it (duplicates
//   included: the tutorial seeds' 4-4-4-4 is one handle used four times per seed), because the proof must be for that
//   list.
// - verifyFromEvents: only game events (BattleFought, SeedKind, Evolved/EndOfLifeGuesses, EvolutionSettled,
//   BattleSettled, Retired, CreaturePublished, BattlePublished): every battle recomputed with battle() from
//   @imago/rules (`publishedBattleInput` applies the tutorial seeds' weakening), and the career fields with the
//   @imago/rules career state machine. No user decryption, no run record.
// rc (packed handles): per creature [element, affinity, (seed) packed setup euint64], per battle [packed setup euint64,
// (dice revealed) packed dice euint32]; one first game = 32 handles, 1,072 bits: one request, one `publish`.
import { secondsSince, withTimeout } from "./lib.mjs";
import { decodeRevert, EVO_CLASS, eventsNamed, PACKED, retrying, SEED_KIND_NAME } from "./game-lib.mjs";
import { applyBattle, autoEvolve, battle as engineBattle, careerCardX2, careerScoreX2, evolve, MINTED_RIVAL_SETUPS, newCareer, PATH_OF_AFFINITY, publishedBattleInput } from "../../packages/rules/src/index.js";

export const MAX_BITS_PER_REQUEST = 2048;
/** Measured on Sepolia (2026-12-09, relayer via @zama-fhe/sdk 4.0.0-alpha.15): a public-decryption request of 50
 *  handles answers in ~10 s; 51 or more (any type mix of euint8 here: 408+ bits, far below 2,048) never answers, the
 *  SDK keeps waiting. Duplicates count. */
export const MAX_VALUES_PER_REQUEST = 50;
const BITS_EUINT8 = 8;
const num = (x) => Number(x);

/** First-game structure from events: its battles (in order) and rivals. */
export function careerFromEvents(ev, id) {
  const fought = ev.filter((e) => e.name === "BattleFought" && num(e.args.challenger) === id).sort((a, b) => num(a.args.battleNo) - num(b.args.battleNo));
  return { fought, battleIds: fought.map((e) => num(e.args.battleId)), rivalIds: [...new Set(fought.map((e) => num(e.args.defender)))] };
}

/** Splits creatures and battles into publish chunks of at most `maxBits` and `maxValues` handles
 *  (m2: every published value is a euint8; rc: element/affinity euint8, packed setup euint64, packed dice euint32). */
export async function planChunks(session, creatureIds, battleIds, maxBits = MAX_BITS_PER_REQUEST, maxValues = MAX_VALUES_PER_REQUEST) {
  const items = [];
  for (const c of creatureIds) {
    const seed = (await session.creature(c)).seed;
    items.push(PACKED ? { c, n: seed ? 3 : 2, bits: 16 + (seed ? 64 : 0) } : { c, n: seed ? 7 : 2, bits: (seed ? 7 : 2) * BITS_EUINT8 });
  }
  for (const b of battleIds) {
    const dice = (await session.read("getBattle", b)).diceRevealed;
    items.push(PACKED ? { b, n: dice ? 2 : 1, bits: 64 + (dice ? 32 : 0) } : { b, n: dice ? 16 : 5, bits: (dice ? 16 : 5) * BITS_EUINT8 });
  }
  const chunks = [];
  let cur = { creatureIds: [], battleIds: [], values: 0, bits: 0 };
  for (const it of items) {
    if (cur.bits + it.bits > maxBits || cur.values + it.n > maxValues) {
      chunks.push(cur);
      cur = { creatureIds: [], battleIds: [], values: 0, bits: 0 };
    }
    if (it.c !== undefined) cur.creatureIds.push(it.c);
    else cur.battleIds.push(it.b);
    cur.values += it.n;
    cur.bits += it.bits;
  }
  if (cur.values) chunks.push(cur);
  return chunks;
}

/**
 * Publishes a retired first-game creature's values: public decryption with proof per chunk, then `publish`.
 * Returns per-chunk records (handles, duplicates, decrypt seconds/attempts, tx).
 */
export async function publishCareer(session, { sdk, core, wallet, id, label = "publish", maxBits = MAX_BITS_PER_REQUEST }) {
  const ev = await session.logs();
  const { battleIds, rivalIds } = careerFromEvents(ev, id);
  const creatureIds = [id, ...rivalIds];
  const chunks = await planChunks(session, creatureIds, battleIds, maxBits);
  const out = [];
  for (const [k, ch] of chunks.entries()) {
    const handles = [...(await session.read("publishHandles", ch.creatureIds, ch.battleIds))];
    const unique = new Set(handles.map((h) => h.toLowerCase())).size;
    const t0 = performance.now();
    // per-attempt timeout: a request above the relayer's size limit never answers (see MAX_VALUES_PER_REQUEST)
    const r = await retrying(core, `${label} chunk ${k + 1} decrypt`, () => withTimeout(sdk.decryption.decryptPublicValues(handles), 60_000), { maxSeconds: 180 });
    if (!r.ok) throw new Error(`public decryption of publish chunk ${k + 1} failed: ${r.error}`);
    const decryptSeconds = secondsSince(t0);
    const cleartexts = r.value.abiEncodedClearValues;
    const proof = r.value.decryptionProof;
    const words = (cleartexts.length - 2) / 64;
    if (words !== handles.length) throw new Error(`chunk ${k + 1}: ${words} cleartext words for ${handles.length} handles`);
    const { rec, events } = await session.send(wallet, `${label} ${k + 1}/${chunks.length} (${ch.creatureIds.length} creatures, ${ch.battleIds.length} battles)`, "publish", [ch.creatureIds, ch.battleIds, cleartexts, proof], {
      extra: { publishChunk: k + 1, creatureIds: ch.creatureIds, battleIds: ch.battleIds, handles: handles.length, uniqueHandles: unique, bits: ch.bits },
    });
    out.push({
      chunk: k + 1,
      creatureIds: ch.creatureIds,
      battleIds: ch.battleIds,
      handles: handles.length,
      uniqueHandles: unique,
      duplicateHandles: handles.length - unique,
      bits: ch.bits,
      decryptSeconds,
      decryptAttempts: r.attempts,
      decryptErrors: r.errors,
      proofBytes: (proof.length - 2) / 2,
      tx: rec.tx,
      gasEstimate: rec.gasEstimate,
      gasUsed: rec.gasUsed,
      confirmSeconds: rec.confirmSeconds,
      events: { CreaturePublished: eventsNamed(events, "CreaturePublished").length, BattlePublished: eventsNamed(events, "BattlePublished").length, PublicDecryptionVerified: eventsNamed(events, "PublicDecryptionVerified").length },
      cleartexts,
      proof,
    });
    console.log(`  publish chunk ${k + 1}/${chunks.length}: ${handles.length} handles (${unique} unique, ${ch.bits} bits), decrypt ${decryptSeconds}s/${r.attempts}, tx ${rec.tx} gas ${rec.gasUsed}`);
  }
  return { creatureIds, battleIds, chunks: out };
}

/** `publish` with one cleartext word changed and the same proof must revert (staticCall). */
export async function publishWithWrongCleartext(session, wallet, chunk) {
  const hex = chunk.cleartexts.slice(2);
  const w = 0; // first word: the creature's element (or the first value of the chunk)
  const word = BigInt("0x" + hex.slice(w * 64, w * 64 + 64));
  const changed = (word ^ 1n).toString(16).padStart(64, "0");
  const bad = "0x" + changed + hex.slice(64);
  const out = { changed: `word ${w}: ${word} -> ${word ^ 1n}` };
  try {
    await session.as(wallet).publish.staticCall(chunk.creatureIds, chunk.battleIds, bad, chunk.proof, { blockTag: session.head || "latest" });
    out.reverted = false;
  } catch (err) {
    out.reverted = true;
    out.error = decodeRevert(err);
  }
  try {
    out.estimateGas = Number(await session.as(wallet).publish.estimateGas(chunk.creatureIds, chunk.battleIds, bad, chunk.proof));
  } catch (err) {
    out.estimateError = decodeRevert(err);
  }
  return out;
}

/**
 * Chain-only verification of a retired first-game creature from game events. `recordedViews` (optional, not
 * chain-only): battleId -> the view the owner user-decrypted during the run, compared with the engine's view.
 */
export async function verifyFromEvents(session, id, { recordedViews = {} } = {}) {
  const ev = await session.logs();
  const { fought } = careerFromEvents(ev, id);
  const last = (name, pred) => ev.filter((e) => e.name === name && pred(e)).at(-1);
  const published = (id_) => last("CreaturePublished", (e) => num(e.args.id) === id_);
  const kindOf = (id_) => num(last("SeedKind", (e) => num(e.args.id) === id_)?.args.kind ?? 0);
  const evolvedIn = last("Evolved", (e) => num(e.args.id) === id);
  const endGuesses = last("EndOfLifeGuesses", (e) => num(e.args.id) === id);
  const evoSettled = last("EvolutionSettled", (e) => num(e.args.id) === id);
  const cls = evoSettled ? EVO_CLASS[num(evoSettled.args.evoClass)] : "none";
  const me = published(id);
  if (!me) throw new Error(`no CreaturePublished for ${id}`);
  const myNature = { element: num(me.args.element), affinity: num(me.args.affinity) };
  const rows = [];
  let model = newCareer("firstGame");
  let verified = 0;
  for (const f of fought) {
    const bid = num(f.args.battleId);
    const dId = num(f.args.defender);
    const pub = last("BattlePublished", (e) => num(e.args.battleId) === bid);
    const dPub = published(dId);
    const settled = last("BattleSettled", (e) => num(e.args.battleId) === bid);
    const row = { battleId: bid, battleNo: num(f.args.battleNo), defender: dId, defenderKind: SEED_KIND_NAME[kindOf(dId)], arena: num(f.args.arena) };
    if (!pub || !dPub || !settled) {
      row.result = `missing events (BattlePublished ${!!pub}, defender CreaturePublished ${!!dPub}, BattleSettled ${!!settled})`;
      rows.push(row);
      continue;
    }
    const evolvedHere = evolvedIn && num(evolvedIn.args.battleId) <= bid;
    const classHere = evolvedHere ? cls : "none";
    const input = publishedBattleInput({
      arena: row.arena,
      challenger: { nature: myNature, setup: [...pub.args.setup].map(num), evolution: classHere },
      defender: { nature: { element: num(dPub.args.element), affinity: num(dPub.args.affinity) }, setup: [...dPub.args.seedSetup].map(num), evolution: "none", seedKind: kindOf(dId) },
      dice: [...pub.args.dice].map(num),
    });
    const e = engineBattle(input);
    Object.assign(row, {
      withDice: pub.args.withDice,
      challengerSetup: [...pub.args.setup].map(num),
      challengerEvolution: classHere,
      defenderNature: input.defender.element + "/" + input.defender.affinity,
      defenderSetup: [...dPub.args.seedSetup].map(num),
      seedWeakening: input.defender.seedWeakening ?? null,
      dice: [...pub.args.dice].map(num),
      engineWins: e.challengerWins,
      settledWins: settled.args.challengerWins,
      settledHearts: num(settled.args.hearts),
    });
    if (input.defender.seedWeakening) {
      const plain = engineBattle({ ...input, defender: { ...input.defender, seedWeakening: undefined } });
      row.engineWinsWithoutWeakening = plain.challengerWins;
    }
    if (row.defenderKind === "minted") {
      // contract-minted rival: its published setup must be an entry of MINTED_RIVAL_SETUPS
      const s4 = row.defenderSetup.slice(0, 4).join("-");
      row.mintedTableIndex = MINTED_RIVAL_SETUPS.findIndex((t) => t.join("-") === s4);
      row.mintedSetupInTable = row.mintedTableIndex >= 0;
      // the rival's SeedSealed (emitted when it was drawn) names the battle's tx block
      const sealed = last("SeedSealed", (x) => num(x.args.id) === dId);
      row.mintedDrawnInBlock = sealed?.blockNumber ?? null;
      row.battleBlock = f.blockNumber;
    }
    const ok = pub.args.withDice && e.challengerWins === settled.args.challengerWins && row.mintedSetupInTable !== false;
    row.result = ok ? "verified" : "MISMATCH";
    if (ok) verified++;
    const rv = recordedViews[bid];
    if (rv) {
      const pv = e.privateView;
      row.viewMatchesOwnersDecryption = JSON.stringify(rv) === JSON.stringify({ hitView: pv.hitView, flags: pv.flags, barsA: pv.barsA, extraA: pv.extraA });
    }
    model = applyBattle(model, { won: settled.args.challengerWins, evolution: evolvedIn && num(evolvedIn.args.battleId) === bid ? cls : undefined });
    rows.push(row);
  }
  if (model.status === "awaitingAutoEvolution" && endGuesses && evoSettled) model = autoEvolve(model, cls);
  const v = await session.creature(id);
  const retired = last("Retired", (e) => num(e.args.id) === id);
  const guesses = evolvedIn ?? endGuesses;
  const evolveCheck = guesses ? evolve({ ...myNature, guessElement: num(guesses.args.guessElement), guessAffinity: num(guesses.args.guessAffinity) }) : null;
  const checks = {
    wins: v.wins === model.wins,
    hearts: v.hearts === model.hearts,
    evoClass: v.evoClass === (model.evolution?.class ?? "none"),
    cardX2: v.cardX2 === careerCardX2(model),
    scoreX2: v.scoreX2 === careerScoreX2(model),
    retiredEventScoreX2: retired ? num(retired.args.scoreX2) === careerScoreX2(model) : false,
    status: v.status === "Retired" && (model.status === "fled") === (v.endReason === "Fled"),
    ...(evolveCheck ? { evolveFromPublishedNature: evolveCheck.class === v.evoClass, element: v.element === myNature.element, form: v.form === myNature.element * 2 + (PATH_OF_AFFINITY[v.guessAffinity] === "attack" ? 0 : 1) } : {}),
  };
  const rivalsRetired = [];
  for (const r of [...new Set(fought.map((f) => num(f.args.defender)))]) {
    const rv = await session.creature(r);
    rivalsRetired.push({ id: r, status: rv.status, endReason: rv.endReason });
  }
  return {
    creature: id,
    nature: myNature,
    evolution: { class: v.evoClass, evolvedAt: v.evolvedAt, guesses: guesses ? [num(guesses.args.guessElement), num(guesses.args.guessAffinity)] : null, via: evolvedIn ? "Evolved" : endGuesses ? "EndOfLifeGuesses" : null },
    battles: rows,
    verified,
    total: fought.length,
    summary: `${verified}/${fought.length} verified`,
    chain: { wins: v.wins, hearts: v.hearts, evoClass: v.evoClass, evolvedAt: v.evolvedAt, element: v.element, form: v.form, cardX2: v.cardX2, scoreX2: v.scoreX2, status: v.status, endReason: v.endReason },
    rules: { wins: model.wins, hearts: model.hearts, status: model.status, evolution: model.evolution, cardX2: careerCardX2(model), scoreX2: careerScoreX2(model) },
    careerChecks: checks,
    careerOk: Object.values(checks).every(Boolean),
    rivalsRetired,
  };
}
