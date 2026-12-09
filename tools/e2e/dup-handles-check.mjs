// Does the real KMS (via the relayer) sign a public-decryption request whose handle list repeats a handle, and does
// KMSVerifier accept that proof for the same list with the repetition? (The first game's tutorial seeds seal the
// trivially encrypted 4-4-4-4 as one handle used four times; `publishHandles` lists it as often as it is used.)
// Usage: node dup-handles-check.mjs [--deployment m1|m2] --creature <id of a retired creature>
//   Requests [element, affinity, element, element] and [element, affinity] (deduplicated) and checks each proof with
//   KMSVerifier.verifyDecryptionEIP712KMSSignatures (eth_call) against the list with and without the repetition.
import { join } from "node:path";
import { ethers } from "ethers";
import { connectProvider, makeSdk, MEASUREMENTS_DIR, parseArgs, shortError, writeJson } from "./lib.mjs";
import { DEPLOYMENT_NAME, GAME_ADDRESS, KMS_VERIFIER, retrying, Session } from "./game-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const id = Number(args.creature);
const { provider, rpcUrl } = await connectProvider();
const session = new Session(provider);
session.head = await provider.getBlockNumber();
const anyone = ethers.Wallet.createRandom().connect(provider);
const { sdk, core, meta } = await makeSdk("alpha", { signer: anyone, rpcUrl });
const kms = new ethers.Contract(KMS_VERIFIER, ["function verifyDecryptionEIP712KMSSignatures(bytes32[] handlesList, bytes decryptedResult, bytes decryptionProof) returns (bool)"], provider);

const c = await session.creature(id);
if (c.status !== "Retired") throw new Error(`creature ${id} is ${c.status}; need a retired one`);
const h = await session.read("getCreatureHandles", id);
const e = h.nature.element;
const a = h.nature.affinity;
const out = { kind: "dup-handles-check", at: new Date().toISOString(), deployment: DEPLOYMENT_NAME, game: GAME_ADDRESS, creature: id, sdk: meta.npm, rpcUrl, requests: [] };

async function verify(list, cleartexts, proof) {
  try {
    return String(await kms.verifyDecryptionEIP712KMSSignatures.staticCall(list, cleartexts, proof, { blockTag: session.head }));
  } catch (err) {
    return `reverts: ${shortError(err).slice(0, 200)}`;
  }
}

for (const [name, list] of [["with duplicates [e, a, e, e]", [e, a, e, e]], ["deduplicated [e, a]", [e, a]]]) {
  const r = await retrying(core, name, () => sdk.decryption.decryptPublicValues(list), { maxSeconds: 60 });
  const row = { name, handles: list, ok: r.ok, attempts: r.attempts, seconds: r.seconds, error: r.ok ? undefined : r.error };
  if (r.ok) {
    const ct = r.value.abiEncodedClearValues;
    row.cleartextWords = (ct.length - 2) / 64;
    row.decoded = ethers.AbiCoder.defaultAbiCoder().decode(Array(row.cleartextWords).fill("uint8"), ct).map(Number);
    row.proofBytes = (r.value.decryptionProof.length - 2) / 2;
    row.verifyAgainst = {
      "[e, a, e, e]": await verify([e, a, e, e], ct, r.value.decryptionProof),
      "[e, a]": await verify([e, a], ct, r.value.decryptionProof),
    };
    if (row.cleartextWords === 2) row.verifyAgainst["[e, a] with [e, a, e, e] cleartexts"] = "n/a";
  }
  console.log(`${name}: ${JSON.stringify(row, null, 0)}`);
  out.requests.push(row);
}
const file = join(MEASUREMENTS_DIR, `dup-handles-check-sepolia-${out.at.replace(/[:.]/g, "-")}.json`);
writeJson(file, out);
console.log(`written ${file}`);
sdk.terminate?.();
provider.destroy();
process.exit(0);
