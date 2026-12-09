// Backup opponents on Sepolia (free play, deployer wallet): a creature whose PRIMARY candidate retires before its
// battle fights the first still-active backup, without `rematch`.
// Usage:
//   node backups-run.mjs --deployment m2 --phase select --target <id> [--max 30]
//     The deployer hatches free-play creatures (hatch(1)) until one has <id> (an active player creature in the pool,
//     e.g. a first game in progress) as its primary candidate. Every hatch's candidates are also checked: none may be
//     a first-game rival (tutorial or stock seed, or anything reserved).
//   node backups-run.mjs --deployment m2 --phase fight --record <backups record.json>
//     After <id> retired: views (candidates, opponent) again, `rematch` must revert OpponentStillAvailable, then the
//     battle, which must fight candidates[1]; settlement values public-decrypted.
// Record: docs/measurements/backups-sepolia-<deployment>-<time>.json
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, deployerWallet, makeSdk, MEASUREMENTS_DIR, parseArgs, shortError, writeJson } from "./lib.mjs";
import { decodeRevert, DEPLOYMENT_NAME, encryptSetup, eventsNamed, GAME_ADDRESS, NO_EVOLVE, retrying, SEED_KIND_NAME, Session } from "./game-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
session.head = await provider.getBlockNumber();
const wallet = deployerWallet(provider);

async function candidateView(id) {
  const c = await session.creature(id);
  const cands = [];
  for (const x of c.candidates) {
    if (!x) continue;
    const v = await session.creature(x);
    cands.push({ id: x, status: v.status, endReason: v.endReason, seed: v.seed, seedKind: v.seed ? SEED_KIND_NAME[v.seedKind] : null, reservedFor: v.reservedFor, owner: v.owner });
  }
  return { id, candidates: c.candidates, opponent: c.opponent, arena: c.arena, battlesPlayed: c.battlesPlayed, candidateStatus: cands };
}

let record;
let outFile;
try {
  if (args.phase === "select") {
    const target = Number(args.target);
    const t = await session.creature(target);
    if (t.status !== "Active" || !t.inPool) throw new Error(`target ${target} must be active and in the pool (status ${t.status}, inPool ${t.inPool})`);
    record = { kind: "backups-run", deployment: DEPLOYMENT_NAME, game: GAME_ADDRESS, at: new Date().toISOString(), rpcUrl, player: wallet.address, target, targetAtSelect: { owner: t.owner, mode: t.mode, battlesPlayed: t.battlesPlayed }, poolAtSelect: (await session.read("getPool", false)).map(Number), stockAtSelect: (await session.read("getStock")).map(Number), hatches: [], txs: [] };
    record.balanceBefore = (await provider.getBalance(wallet.address)).toString();
    outFile = join(MEASUREMENTS_DIR, `backups-sepolia-${DEPLOYMENT_NAME}-${record.at.replace(/[:.]/g, "-")}.json`);
    session.txs = record.txs;
    console.log(`deployer ${wallet.address}; target ${target}; pool ${record.poolAtSelect.join(",")}; record ${outFile}`);
    const max = Number(args.max ?? 30);
    for (let k = 0; k < max; k++) {
      const { rec, events } = await session.send(wallet, `hatch(1) free #${k + 1}`, "hatch", [1]);
      const id = Number(eventsNamed(events, "Hatched")[0].args.id);
      rec.creature = id;
      const v = await candidateView(id);
      const reserved = v.candidateStatus.filter((x) => x.reservedFor !== 0 || ["stock", "tutorial1", "tutorial2"].includes(x.seedKind));
      record.hatches.push({ ...v, reservedCandidates: reserved.map((x) => x.id) });
      console.log(`  creature ${id}: candidates ${v.candidates.join(",")} (opponent ${v.opponent}); reserved among them: ${reserved.length}`);
      writeJson(outFile, record);
      if (v.candidates[0] === target) {
        record.chosen = id;
        record.viewBefore = v;
        break;
      }
    }
    record.reservedEverOffered = record.hatches.some((h) => h.reservedCandidates.length);
    console.log(record.chosen ? `chosen creature ${record.chosen}: primary ${target}, backups ${record.viewBefore.candidates.slice(1).join(",")}` : `no hatch drew ${target} as primary`);
  } else if (args.phase === "fight") {
    outFile = args.record;
    record = JSON.parse(readFileSync(outFile, "utf8"));
    session.txs = record.txs;
    const id = record.chosen;
    const t = await session.creature(record.target);
    record.targetAtFight = { status: t.status, endReason: t.endReason };
    record.viewAfterRetirement = await candidateView(id);
    console.log(`target ${record.target}: ${t.status} (${t.endReason}); creature ${id}: candidates ${record.viewAfterRetirement.candidates.join(",")}, opponent now ${record.viewAfterRetirement.opponent}`);
    try {
      await session.as(wallet).rematch.staticCall(id, { blockTag: session.head });
      record.rematch = { reverted: false };
    } catch (err) {
      record.rematch = { reverted: true, error: decodeRevert(err) };
    }
    console.log(`  rematch(${id}) staticCall: ${record.rematch.reverted ? `reverts ${record.rematch.error}` : "DID NOT REVERT"}`);
    const { sdk, core } = await makeSdk("alpha", { signer: wallet, rpcUrl });
    const enc = await encryptSetup(sdk, wallet, [4, 4, 4, 4], 0);
    const { rec, events } = await session.send(wallet, `battle 1 of #${id} (primary ${record.target} retired)`, "battle", [id, enc.handles, enc.proof, NO_EVOLVE, "0x", "0x"], { extra: { encryptSeconds: enc.seconds } });
    const f = eventsNamed(events, "BattleFought")[0].args;
    const bid = Number(f.battleId);
    record.battle = { battleId: bid, defender: Number(f.defender), arena: Number(f.arena), expectedDefender: record.viewAfterRetirement.opponent, backup1: record.viewBefore.candidates[1], tx: rec.tx, gasUsed: rec.gasUsed, nextOpponent: eventsNamed(events, "OpponentSelected").map((e) => Number(e.args.opponent))[0] };
    record.battle.foughtBackup = record.battle.defender === record.viewBefore.candidates[1];
    const handles = [...(await session.read("settlementHandles", bid))];
    const r = await retrying(core, "settlement", () => sdk.decryption.decryptPublicValues(handles));
    if (r.ok) {
      const d = ethers.AbiCoder.defaultAbiCoder().decode(["bool", "bool"], r.value.abiEncodedClearValues);
      record.battle.result = { challengerWins: d[0], valid: d[1] };
    }
    record.viewAfterBattle = await candidateView(id);
    console.log(`  battle ${bid}: defender ${record.battle.defender} (backup 1 was ${record.battle.backup1}) -> fought the backup: ${record.battle.foughtBackup}; result ${JSON.stringify(record.battle.result)}; new candidates ${record.viewAfterBattle.candidates.join(",")}`);
    sdk.terminate?.();
  } else {
    throw new Error("--phase select|fight");
  }
} catch (err) {
  if (record) record.fatal = shortError(err);
  console.error(`FATAL: ${shortError(err)}`);
}
if (record) {
  record.balanceAfter = (await provider.getBalance(wallet.address)).toString();
  writeJson(outFile, record);
  console.log(`record ${outFile}`);
}
provider.destroy();
process.exit(record?.fatal ? 1 : 0);
