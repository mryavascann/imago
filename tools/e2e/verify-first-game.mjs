// "k/6 verified" for a retired first-game creature from chain events alone (first-lib.mjs verifyFromEvents):
// no user decryption and no run record. If the creature's values were not published yet, --publisher <KEY_NAME>
// publishes them first (public decryption with KMS proof, chunks of at most 2,048 bits).
// Usage: node verify-first-game.mjs --deployment m2 --creature <id> [--publisher PLAYER2_PRIVATE_KEY]
import { join } from "node:path";
import { connectProvider, envWallet, makeSdk, MEASUREMENTS_DIR, parseArgs, writeJson } from "./lib.mjs";
import { DEPLOYMENT_NAME, GAME_ADDRESS, Session } from "./game-lib.mjs";
import { publishCareer, verifyFromEvents } from "./first-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const id = Number(args.creature);
const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
session.head = await provider.getBlockNumber();
const out = { kind: "verify-first-game", deployment: DEPLOYMENT_NAME, game: GAME_ADDRESS, creature: id, at: new Date().toISOString(), rpcUrl, block: session.head };

const ev = await session.logs();
const already = ev.some((e) => e.name === "CreaturePublished" && Number(e.args.id) === id);
if (!already) {
  if (!args.publisher) throw new Error(`creature ${id} not published yet; give --publisher <KEY_NAME>`);
  const wallet = envWallet(String(args.publisher), provider);
  const { sdk, core } = await makeSdk("alpha", { signer: wallet, rpcUrl });
  const pub = await publishCareer(session, { sdk, core, wallet, id });
  out.publish = { chunks: pub.chunks.map(({ cleartexts, proof, ...rest }) => rest) };
  sdk.terminate?.();
}
out.verification = await verifyFromEvents(session, id);
console.log(`creature ${id}: ${out.verification.summary}; career fields ${out.verification.careerOk ? "match" : "DIFFER"} the rules`);
for (const r of out.verification.battles) console.log(`  battle ${r.battleId} (${r.defenderKind} #${r.defender}, arena ${r.arena}): ${r.result}  engine ${r.engineWins} settled ${r.settledWins}${r.engineWinsWithoutWeakening !== undefined ? `  without weakening ${r.engineWinsWithoutWeakening}` : ""}`);
const file = join(MEASUREMENTS_DIR, `verify-first-game-sepolia-${DEPLOYMENT_NAME}-${out.at.replace(/[:.]/g, "-")}.json`);
writeJson(file, out);
console.log(`written ${file}`);
provider.destroy();
process.exit(out.verification.verified === out.verification.total ? 0 : 1);
