// "k/6 verified", as the browser will do it: only chain data (views + events) and PUBLIC decryption of the handles
// that retirement and revealDice opened. Every battle of the career is recomputed with battle() from @imago/rules.
// Usage: node verify-career.mjs --record <career record.json> [--creature <id>]...
//   Checks per battle: engine winner == settled result == public winner bit. Additionally (not chain-only), the
//   engine's private view is compared with the view the owner user-decrypted during the run (from the record).
//   Career check: on-chain wins, hearts, status, evolution class / element / form, cardX2 and scoreX2 equal the
//   @imago/rules career state machine fed with the same results; the class also equals evolve() on the revealed
//   nature and the public guesses.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, makeSdk, MEASUREMENTS_DIR, parseArgs, shortError, writeJson } from "./lib.mjs";
import { EVO_CLASS, GAME_ADDRESS, pickHandle, retrying, Session } from "./game-lib.mjs";
import { applyBattle, battle as engineBattle, careerCardX2, careerScoreX2, evolve, newCareer, PATH_OF_AFFINITY } from "../../packages/rules/src/index.js";

const args = parseArgs(process.argv.slice(2));
const run = args.record ? JSON.parse(readFileSync(args.record, "utf8")) : null;
const creatureIds = args.creature ? [Number(args.creature)] : run ? [run.creatures.P1, run.creatures.P2, ...(run.creatures.P2extra ?? [])].filter(Boolean) : [];
if (!creatureIds.length) throw new Error("give --record or --creature");

const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
session.head = await provider.getBlockNumber();
const anyone = ethers.Wallet.createRandom().connect(provider); // public decryption needs no entitlement
const { sdk, core, meta } = await makeSdk("alpha", { signer: anyone, rpcUrl });
console.log(`rpc ${rpcUrl}  game ${GAME_ADDRESS}  block ${session.head}  sdk ${meta.npm}`);

async function publicValues(handles) {
  const uniq = [...new Set(handles)];
  const r = await retrying(core, "public", () => sdk.decryption.decryptPublicValues(uniq), { maxSeconds: 60 });
  if (!r.ok) throw new Error(r.error);
  return (h) => {
    const v = pickHandle(r.value.clearValues, h);
    return typeof v === "bigint" ? Number(v) : v;
  };
}

const out = { kind: "verify-career", at: new Date().toISOString(), rpcUrl, game: GAME_ADDRESS, block: session.head, creatures: [] };

for (const id of creatureIds) {
  const c = await session.creature(id);
  const entry = { id, owner: c.owner, status: c.status, endReason: c.endReason, battles: [], verified: 0, pending: [], mismatches: [] };
  console.log(`\n== creature ${id} (${c.status}, ${c.endReason}) battles ${c.battles.filter(Boolean).join(",")}`);
  let career = newCareer("free");
  for (const bid of c.battles.filter(Boolean)) {
    const b = await session.read("getBattle", bid);
    const ch = await session.creature(Number(b.challenger));
    const df = await session.creature(Number(b.defender));
    const row = { battleId: bid, battleNo: Number(b.battleNo), defender: df.id, defenderKind: df.seed ? "seed" : "player", arena: Number(b.arena), settled: b.settled, challengerWins: b.challengerWins, diceRevealed: b.diceRevealed };

    // career state machine, fed with the settled result (and the class of the evolution attached here)
    if (b.settled) {
      const evolution = b.evolved ? EVO_CLASS[EVO_CLASS.indexOf(ch.evoClass)] : undefined;
      career = applyBattle(career, { won: b.challengerWins, evolution, valid: !(ch.popped && bid === ch.lastBattle) });
    } else row.note = "not settled";

    if (!b.diceRevealed || ch.status !== "Retired" || df.status !== "Retired") {
      row.result = `pending (${df.seed ? "seed" : "player"} #${df.id} ${df.status}${df.seed ? `, ${df.defenses} defences` : ""}; dice ${b.diceRevealed ? "revealed" : "hidden"})`;
      entry.pending.push(bid);
      entry.battles.push(row);
      console.log(`  battle ${bid}: ${row.result}`);
      continue;
    }
    try {
      const chH = await session.read("getCreatureHandles", ch.id);
      const dfH = await session.read("getCreatureHandles", df.id);
      const dSetupH = Number(b.defenderSetup) === 0 ? [...dfH.seedSetup] : [...(await session.read("getBattle", Number(b.defenderSetup))).setup];
      const handles = [...b.setup, ...dSetupH, ...b.dice, chH.nature.element, chH.nature.affinity, dfH.nature.element, dfH.nature.affinity, b.winner];
      const val = await publicValues(handles);
      const cSetup = [...b.setup].map(val);
      const dSetup = dSetupH.map(val);
      const dice = [...b.dice].map(val);
      const cn = { element: val(chH.nature.element), affinity: val(chH.nature.affinity) };
      const dn = { element: val(dfH.nature.element), affinity: val(dfH.nature.affinity) };
      const classOf = (v, evolvedHere) => (evolvedHere || (v.evolvedAt && v.evolvedAt < Number(b.battleNo)) ? v.evoClass : "none");
      const e = engineBattle({
        challenger: { setup: cSetup.slice(0, 4), focus: cSetup[4], ...cn, evolution: classOf(ch, b.evolved) },
        defender: { setup: dSetup.slice(0, 4), focus: dSetup[4], ...dn, evolution: b.defenderEvolved ? df.evoClass : "none" },
        arena: Number(b.arena),
        dice: { hits: dice.slice(0, 6), crits: dice.slice(6, 9), coins: dice.slice(9, 11) },
      });
      const winnerBit = val(b.winner);
      Object.assign(row, { challengerSetup: cSetup, defenderSetup: dSetup, dice, challengerNature: cn, defenderNature: dn, engineWins: e.challengerWins, publicWinnerBit: winnerBit, engineView: e.privateView });
      const ok = b.settled && e.challengerWins === b.challengerWins && winnerBit === e.challengerWins;
      // not chain-only: the owner's own view, user-decrypted during the run
      const recorded = run?.battles.find((x) => x.battleId === bid)?.view;
      if (recorded) {
        const ev = e.privateView;
        row.viewMatchesOwnersDecryption = JSON.stringify(recorded) === JSON.stringify({ hitView: ev.hitView, flags: ev.flags, barsA: ev.barsA, extraA: ev.extraA });
      }
      row.result = ok ? "verified" : "MISMATCH";
      if (ok) entry.verified++;
      else entry.mismatches.push(bid);
      console.log(`  battle ${bid}: ${row.result}  engine ${e.challengerWins} settled ${b.challengerWins} bit ${winnerBit}  view match ${row.viewMatchesOwnersDecryption ?? "n/a"}`);
    } catch (err) {
      row.result = `error: ${shortError(err)}`;
      entry.mismatches.push(bid);
      console.log(`  battle ${bid}: ${row.result}`);
    }
    entry.battles.push(row);
  }

  // on-chain career fields vs the rules state machine
  const chain = { wins: c.wins, hearts: c.hearts, evoClass: c.evoClass, evolvedAt: c.evolvedAt, element: c.element, form: c.form, cardX2: c.cardX2, scoreX2: c.scoreX2, status: c.status, endReason: c.endReason };
  const rulesState = { wins: career.wins, hearts: career.hearts, status: career.status, evolution: career.evolution, cardX2: careerCardX2(career), scoreX2: careerScoreX2(career) };
  const checks = {
    wins: chain.wins === rulesState.wins,
    hearts: chain.hearts === rulesState.hearts,
    evoClass: chain.evoClass === (career.evolution?.class ?? "none"),
    evolvedAt: chain.evolvedAt === (career.evolution?.battle ?? 0),
    cardX2: chain.cardX2 === rulesState.cardX2,
    scoreX2: chain.scoreX2 === rulesState.scoreX2,
    status: c.status === "Retired" ? ["retired", "fled", "popped"].includes(career.status) && (career.status === "fled") === (c.endReason === "Fled") : career.status === "active",
  };
  if (c.evolvedAt && c.status === "Retired") {
    const h = await session.read("getCreatureHandles", id);
    const val = await publicValues([h.nature.element, h.nature.affinity]);
    const nat = { element: val(h.nature.element), affinity: val(h.nature.affinity) };
    const ev = evolve({ ...nat, guessElement: c.guessElement, guessAffinity: c.guessAffinity });
    checks.evolveClassFromRevealedNature = ev.class === c.evoClass;
    checks.element = c.element === nat.element;
    checks.form = c.form === nat.element * 2 + (PATH_OF_AFFINITY[c.guessAffinity] === "attack" ? 0 : 1);
    entry.revealedNature = nat;
    entry.evolve = { guesses: [c.guessElement, c.guessAffinity], rulesClass: ev.class, form: ev.form.name };
  }
  entry.chain = chain;
  entry.rules = rulesState;
  entry.careerChecks = checks;
  entry.careerOk = Object.values(checks).every(Boolean);
  const n = c.battles.filter(Boolean).length;
  entry.summary = `${entry.verified}/${n} verified${entry.pending.length ? `, pending ${entry.pending.join(",")}` : ""}${entry.mismatches.length ? `, MISMATCH ${entry.mismatches.join(",")}` : ""}; career fields ${entry.careerOk ? "match" : "DIFFER"} the rules`;
  console.log(`  -> ${entry.summary}\n     chain ${JSON.stringify(chain)}\n     rules ${JSON.stringify({ ...rulesState, evolution: rulesState.evolution?.class ?? null })}\n     checks ${JSON.stringify(checks)}`);
  out.creatures.push(entry);
}

const file = join(MEASUREMENTS_DIR, `verify-career-sepolia-${out.at.replace(/[:.]/g, "-")}.json`);
writeJson(file, out);
console.log(`\nwritten ${file}`);
sdk.terminate?.();
provider.destroy();
process.exit(0);
