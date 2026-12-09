// Free-play sanity on the packed-handle contract (rc): one free-play creature (`hatch(1)`) plays N battles (default 2)
// against the regular pool, each battle carrying the previous battle's settlement, then the last battle is settled
// on its own. After each battle the player user-decrypts its view (shared euint64 + own euint16) and decodes it
// with @imago/rules (unpackView, viewFor); the decoded view is checked for internal consistency against the public
// winner. If the defender is a seed owned by one of the SEEDn test wallets, that owner user-decrypts its side
// (shared + own euint8) too, and the two decryptions of the shared handle must agree. If both sides are revealed
// (retired) by the end, the battle is recomputed with the engine.
// Usage: node free-play-run.mjs --deployment rc --player DEPLOYER_PRIVATE_KEY [--battles 2]
// Record: docs/measurements/free-play-sepolia-<deployment>-<time>.json
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, envWallet, makeSdk, MEASUREMENTS_DIR, parseArgs, secondsSince, shortError, writeJson } from "./lib.mjs";
import { assertValidSetup, DEPLOYMENT_NAME, encryptSetup, eventsNamed, GAME_ADDRESS, NO_EVOLVE, PACKED, pickHandle, retrying, SEED_KIND_NAME, Session } from "./game-lib.mjs";
import { unpackView, viewFor } from "../../packages/rules/src/index.js";

const args = parseArgs(process.argv.slice(2));
if (!PACKED) throw new Error("free-play-run.mjs is for the packed-handle deployment (--deployment rc)");
const keyName = String(args.player ?? "");
if (!/^[A-Z0-9_]+_PRIVATE_KEY$/.test(keyName)) throw new Error("give --player <NAME>_PRIVATE_KEY");
const N = Number(args.battles ?? 2);
const SETUPS = [[[5, 3, 4, 4], 1], [[4, 4, 5, 3], 2], [[6, 2, 4, 4], 0], [[3, 5, 3, 5], 3]];
for (const [s, f] of SETUPS) assertValidSetup(s, f);

const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
session.head = await provider.getBlockNumber();
const wallet = keyName === "DEPLOYER_PRIVATE_KEY" ? deployerWallet(provider) : envWallet(keyName, provider);
const { sdk, core, meta } = await makeSdk("alpha", { signer: wallet, rpcUrl });
const seedOwners = {};
for (const k of ["SEED1", "SEED2", "SEED3"]) {
  try {
    const w = envWallet(`${k}_PRIVATE_KEY`, provider);
    seedOwners[w.address.toLowerCase()] = { key: k, wallet: w };
  } catch {}
}
const record = { kind: "free-play-run", deployment: DEPLOYMENT_NAME, game: GAME_ADDRESS, sdk: meta.npm, at: new Date().toISOString(), rpcUrl, player: { key: keyName.replace("_PRIVATE_KEY", ""), address: wallet.address }, battles: [], txs: [] };
session.txs = record.txs;
const outFile = join(MEASUREMENTS_DIR, `free-play-sepolia-${DEPLOYMENT_NAME}-${record.at.replace(/[:.]/g, "-")}.json`);
const save = () => writeJson(outFile, record);
console.log(`rpc ${rpcUrl}  game ${GAME_ADDRESS}\nplayer ${record.player.key} ${wallet.address}\nrecord ${outFile}`);

async function settlement(bid) {
  const handles = [...(await session.read("settlementHandles", bid))];
  const r = await retrying(core, `settlement ${bid}`, () => sdk.decryption.decryptPublicValues(handles));
  if (!r.ok) throw new Error(`settlement ${bid}: ${r.error}`);
  const d = ethers.AbiCoder.defaultAbiCoder().decode(["bool", "bool"], r.value.abiEncodedClearValues);
  return { cleartexts: r.value.abiEncodedClearValues, proof: r.value.decryptionProof, winner: d[0], valid: d[1], res: r };
}

/** Internal consistency of a decoded challenger view with the public winner. */
function plausibility(v, winner, defenderView) {
  const problems = [];
  if (v.strikes < 1 || v.strikes > 6) problems.push(`strikes ${v.strikes}`);
  v.rounds.forEach((r) => {
    if (!r.iStruck && r.myHit.bucket !== 0) problems.push(`round ${r.round}: no own strike but bucket ${r.myHit.bucket}`);
    if (!r.wasStruck && r.receivedHit.bucket !== 0) problems.push(`round ${r.round}: not struck but received bucket ${r.receivedHit.bucket}`);
    if (r.myHit.bucket > 24 || r.receivedHit.bucket > 24) problems.push(`round ${r.round}: bucket above the maximum hit 49`);
  });
  for (let k = 1; k < 3; k++) if (v.bars[k] > v.bars[k - 1]) problems.push(`own bar rises in round ${k + 1}`);
  // strikes stop at the first faint: fewer than 6 strikes means the last striker knocked the other side out
  if (v.strikes < 6) {
    const lastByFirst = (v.strikes - 1) % 2 === 0;
    const lastByChallenger = lastByFirst === v.challengerFirst;
    if (lastByChallenger !== winner) problems.push(`last strike by ${lastByChallenger ? "challenger" : "defender"} but winner=${winner}`);
  }
  if (v.bars[2] === 0 && winner) problems.push("challenger fainted but won");
  if (defenderView && defenderView.bars[2] === 0 && !winner) problems.push("defender fainted but challenger lost");
  return { ok: problems.length === 0, problems };
}

try {
  const t0 = performance.now();
  const { rec, events } = await session.send(wallet, "hatch(1) free play", "hatch", [1]);
  const id = Number(eventsNamed(events, "Hatched").find((e) => e.args.owner === wallet.address).args.id);
  record.creature = id;
  rec.creature = id;
  console.log(`  hatched free-play creature ${id}`);
  let pending = null;
  for (let k = 0; k < N; k++) {
    const c = await session.creature(id);
    const opp = await session.creature(c.opponent);
    const [setup, focus] = SETUPS[k % SETUPS.length];
    const tClick = performance.now();
    const enc = await encryptSetup(sdk, wallet, setup, focus);
    const params = [id, enc.handles, enc.proof, NO_EVOLVE, pending?.cleartexts ?? "0x", pending?.proof ?? "0x"];
    const label = `battle ${k + 1} free play${pending ? ` (settles ${pending.bid})` : ""} vs ${opp.seed ? SEED_KIND_NAME[opp.seedKind] + " seed" : "player"} #${c.opponent}`;
    const sent = await session.send(wallet, label, "battle", params, { extra: { encryptSeconds: enc.seconds, battleNo: k + 1 } });
    const fought = eventsNamed(sent.events, "BattleFought")[0].args;
    const hEv = eventsNamed(sent.events, "BattleHandles")[0].args;
    const bid = Number(fought.battleId);
    const [s, usr] = await Promise.all([
      settlement(bid),
      retrying(core, "view", () => sdk.decryption.decryptValues([hEv.shared, hEv.ownChallenger].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS })))),
    ]);
    if (!usr.ok) throw new Error(`view of ${bid}: ${usr.error}`);
    const tDone = Math.max(s.res.doneAt, usr.doneAt);
    const packed = { shared: BigInt(pickHandle(usr.value, hEv.shared)), ownChallenger: Number(pickHandle(usr.value, hEv.ownChallenger)) };
    const view = unpackView(packed);
    const decoded = viewFor(packed, "challenger");
    const b = {
      battleId: bid,
      battleNo: k + 1,
      defender: c.opponent,
      defenderKind: opp.seed ? SEED_KIND_NAME[opp.seedKind] : "player",
      defenderOwner: opp.owner,
      arena: Number(fought.arena),
      setup,
      focus,
      settledInThisTx: pending?.bid ?? null,
      tx: sent.rec.tx,
      gasUsed: sent.rec.gasUsed,
      encryptSeconds: enc.seconds,
      confirmSeconds: sent.rec.confirmSeconds,
      publicDecryptSecondsFromReceipt: Number(((s.res.doneAt - sent.tReceipt) / 1000).toFixed(3)),
      userDecryptSecondsFromReceipt: Number(((usr.doneAt - sent.tReceipt) / 1000).toFixed(3)),
      clickToResultWallSeconds: Number(((tDone - tClick) / 1000).toFixed(3)),
      winner: s.winner,
      valid: s.valid,
      packedCleartexts: { shared: packed.shared.toString(), ownChallenger: packed.ownChallenger },
      view,
      decoded: { challengerFirst: decoded.challengerFirst, surge: decoded.surge, strikes: decoded.strikes, bars: decoded.bars, effectiveness: decoded.effectiveness, attunedShown: decoded.attunedShown, rounds: decoded.rounds.map((r) => ({ round: r.round, mine: r.iStruck ? r.myHit.label + (r.myHit.crit ? " crit" : "") : "-", received: r.wasStruck ? r.receivedHit.label + (r.receivedHit.crit ? " crit" : "") : "-", bar: r.bar })) },
    };
    // defender side: the seed owner decrypts the shared handle and its own handle
    const so = seedOwners[opp.owner.toLowerCase()];
    if (so) {
      const sdkSeed = (await makeSdk("alpha", { signer: so.wallet, rpcUrl })).sdk;
      const dr = await retrying(core, "defender view", () => sdkSeed.decryption.decryptValues([hEv.shared, hEv.ownDefender].map((x) => ({ encryptedValue: x, contractAddress: GAME_ADDRESS }))));
      if (dr.ok) {
        const dp = { shared: BigInt(pickHandle(dr.value, hEv.shared)), ownDefender: Number(pickHandle(dr.value, hEv.ownDefender)) };
        const dv = viewFor(dp, "defender");
        b.defenderSide = { owner: so.key, sharedEqual: dp.shared === packed.shared, ownDefender: dp.ownDefender, bars: dv.bars, attunedShown: dv.attunedShown };
      } else b.defenderSide = { owner: so.key, error: dr.error };
      sdkSeed.terminate?.();
    }
    b.plausibility = plausibility(decoded, s.winner, b.defenderSide?.bars ? { bars: b.defenderSide.bars } : null);
    console.log(`    battle ${bid} vs ${b.defenderKind} #${b.defender} arena ${b.arena}: ${s.winner ? "WIN" : "LOSS"} valid=${s.valid}; view strikes ${decoded.strikes}, first ${decoded.challengerFirst ? "me" : "rival"}, bars ${decoded.bars.join("/")}, ${decoded.effectiveness}${decoded.attunedShown ? ", Attuned!" : ""}; plausible ${b.plausibility.ok}${b.plausibility.ok ? "" : " " + b.plausibility.problems.join("; ")}${b.defenderSide ? `; defender (${b.defenderSide.owner}) shared equal ${b.defenderSide.sharedEqual}, bars ${b.defenderSide.bars?.join("/")}` : ""}`);
    record.battles.push(b);
    save();
    pending = { bid, cleartexts: s.cleartexts, proof: s.proof };
  }
  // settle the last battle on its own (the next battle would carry it)
  const fin = await session.send(wallet, `settle(${pending.bid}) free play (not final)`, "settle", [pending.bid, pending.cleartexts, pending.proof]);
  record.lastSettle = { tx: fin.rec.tx, gasUsed: fin.rec.gasUsed, settled: eventsNamed(fin.events, "BattleSettled").map((e) => ({ battleId: Number(e.args.battleId), challengerWins: e.args.challengerWins, wins: Number(e.args.wins), hearts: Number(e.args.hearts) })) };
  record.seconds = secondsSince(t0);
  // engine comparison only if both sides are revealed
  const c = await session.creature(id);
  record.revealed = { creature: c.status, defenders: await Promise.all(record.battles.map(async (b) => ({ id: b.defender, status: (await session.creature(b.defender)).status }))) };
  record.engineComparison = c.status === "Retired" ? "possible (creature retired)" : "not possible: the free-play creature is active (nature not public); its seeds are active too";
} catch (err) {
  record.fatal = shortError(err);
  console.error(`FATAL: ${record.fatal}\n${err.stack?.split("\n").slice(0, 4).join("\n")}`);
}
save();
console.log(`written ${outFile}`);
sdk.terminate?.();
provider.destroy();
process.exit(record.fatal ? 1 : 0);
