// Verification of a retired career: collects everything the chain made public about its battles and recomputes
// each one with @imago/rules (model/published.ts, model/verify.ts).
// Sources, in order: the contract's publication events (`CreaturePublished` / `BattlePublished`: chain data alone);
// for whatever is not published yet, the relayer's public decryption of `publishHandles` (≤ 50 handles per request,
// each request with a timeout and retries). The proofs of those requests are kept: one `publish` transaction per
// group writes them on-chain, so anyone can verify the career later from chain data alone.
import { pickClear, type PublicDecryption } from "../fhe/api";
import { PUBLIC_DECRYPT } from "../config";
import { logCopyUsed } from "../chain/logSnapshot";
import { findBattlesOf, findPublished, readBattle, readCreature, readPublishHandles } from "./chain";
import { publicProof } from "./decrypt";
import { sleep } from "../lib/time";
import { checkCareer, decodePublished, emptyFacts, factsFromEvents, publishGroups, type BattleFacts, type CareerCheck, type CreatureFacts, type PublishGroup } from "./model/published";
import { clearToBigInt } from "./model/settlement";
import type { BattleVerdict } from "./model/verify";
import type { Battle, Creature, Hex } from "./types";

export const INACTIVITY_TIMEOUT_S = 7 * 24 * 3600;

export type BattleRow = {
  battle: Battle;
  defender: Creature;
  check: CareerCheck["rows"][number];
  verdict: BattleVerdict;
  txHash?: string;
  /** What anyone can do to move a pending battle forward. */
  unlock?: { kind: "revealDice"; battleId: number } | { kind: "retireInactive"; creatureId: number };
};

/** One `publish` transaction: the exact handle list, its cleartexts and KMS proof. */
export type PublishCall = { creatureIds: number[]; battleIds: number[]; handles: Hex[]; cleartexts: Hex; proof: Hex };

export type Verification = {
  nature: { element: number; affinity: number } | null;
  evolution: CareerCheck["evolution"];
  rows: BattleRow[];
  /** Where the revealed values came from. */
  source: "events" | "relayer" | "both";
  /** Everything this career opened is already in publication events (re-publishing is allowed but not needed). */
  published: boolean;
  /** Ready-to-send publication of what is not published yet (empty when `published`). */
  publishCalls: PublishCall[];
  /** Set when some events came from the site's saved copy (chain/logSnapshot.ts): the copy's last block. */
  copyTo?: number | null;
};

export const creatureFacts = (c: Creature): CreatureFacts => ({
  id: c.id,
  seed: c.seed,
  seedKind: c.seedKind,
  evolvedAt: c.evolvedAt,
  evoClass: c.evoClass,
  guessElement: c.guessElement,
  guessAffinity: c.guessAffinity,
});

export const battleFacts = (b: Battle): BattleFacts => ({
  id: b.id,
  battleNo: b.battleNo,
  arena: b.arena,
  challenger: b.challenger,
  defender: b.defender,
  defenderSetup: b.defenderSetup,
  evolved: b.evolved,
  defenderEvolved: b.defenderEvolved,
  settled: b.settled,
  challengerWins: b.challengerWins,
});

/** Waiting line while the relayer opens the sealed values (it refuses for a few seconds after a receipt: retried quietly). */
export const OPENING_TEXT = "Opening the sealed values: waiting for the decryption service…";

/**
 * @param expectPublished set right after our own `publish` confirmed: the publication events must be there, so the
 *   log query is repeated (a lagging node may not have them yet) instead of falling back to public decryption.
 */
export async function verifyCareer(c: Creature, onProgress?: (text: string) => void, { expectPublished = false }: { expectPublished?: boolean } = {}): Promise<Verification> {
  const say = (t: string) => onProgress?.(t);
  const copyUses = logCopyUsed.get()?.uses ?? 0;
  say("Reading the battles of this career from Sepolia…");
  const ids = c.battles.slice(0, c.battlesPlayed).filter(Boolean);
  const battles = await Promise.all(ids.map((id) => readBattle(id)));
  const defenders = await Promise.all(battles.map((b) => readCreature(b.defender)));
  const byId = new Map(defenders.map((d) => [d.id, d]));
  // a player defender fought with the setup of one of its own battles: that battle is needed too (when it is open)
  const extraSetups = battles.filter((b) => b.defenderSetup !== 0 && byId.get(b.defender)!.status === "retired").map((b) => b.defenderSetup);

  // what can be opened: retired creatures with a nature (a minted rival is drawn in its battle, so it has one)
  const creatures = [c, ...[...byId.values()].filter((d) => d.status === "retired")].map((x) => ({ id: x.id, seed: x.seed }));
  const battleList = [
    ...battles.map((b) => ({ id: b.id, diceRevealed: b.diceRevealed })),
    ...(await Promise.all([...new Set(extraSetups)].filter((id) => !ids.includes(id)).map(async (id) => ({ id, diceRevealed: (await readBattle(id)).diceRevealed })))),
  ];

  say("Looking for published proofs on-chain…");
  const lookup = () =>
    findPublished(
      creatures.map((x) => x.id),
      battleList.map((x) => x.id),
    );
  let ev = await lookup();
  // right after our publish: wait for its events (each battle and this creature published) rather than decrypt again
  for (let i = 0; expectPublished && i < 20 && !ev.creatures.some((l) => Number(l.args.id) === c.id); i++) {
    say("Reading your publication from Sepolia…");
    await sleep(1_500);
    ev = await lookup();
  }
  const seedOf = new Map(creatures.map((x) => [x.id, x.seed]));
  const facts = factsFromEvents(
    ev.creatures.map((l) => ({ id: l.args.id, element: l.args.element, affinity: l.args.affinity, seedSetup: [...l.args.seedSetup], seed: !!seedOf.get(Number(l.args.id)) })),
    ev.battles.map((l) => ({ battleId: l.args.battleId, setup: [...l.args.setup], withDice: l.args.withDice, dice: [...l.args.dice] })),
  );
  const missingCreatures = creatures.filter((x) => !facts.natures.has(x.id));
  const missingBattles = battleList.filter((x) => {
    const p = facts.battles.get(x.id);
    return !p || (x.diceRevealed && !p.dice);
  });

  const publishCalls: PublishCall[] = [];
  if (missingCreatures.length || missingBattles.length) {
    const groups = publishGroups(missingCreatures, missingBattles, PUBLIC_DECRYPT.maxHandles);
    let k = 0;
    for (const g of groups) {
      k++;
      say(groups.length > 1 ? `${OPENING_TEXT} (part ${k} of ${groups.length})` : OPENING_TEXT);
      const call = await decryptGroup(g);
      decodePublished(g, call.values, facts);
      publishCalls.push(call.publish);
    }
  }

  const rivals = new Map([...byId.values()].map((d) => [d.id, creatureFacts(d)]));
  const check = checkCareer(creatureFacts(c), battles.map(battleFacts), rivals, facts);
  // only for the transaction links: a failed scan leaves the links out, the verification stands
  const txs = new Map((await findBattlesOf(c.id).catch(() => [])).map((x) => [x.battleId, x.txHash]));

  const rows: BattleRow[] = battles.map((b, i) => {
    const d = byId.get(b.defender)!;
    const row = check.rows[i]!;
    let unlock: BattleRow["unlock"];
    let verdict = row.verdict;
    if (d.status !== "retired") {
      const reason = d.seed
        ? `Seed #${d.id} is still defending (it retires after its 4th defence): its nature and setup open then.`
        : `Rival #${d.id} is still playing: its nature and setup open when it retires.`;
      verdict = { ...verdict, status: "pending", reason };
      if (!d.seed && Date.now() / 1000 >= d.lastActive + INACTIVITY_TIMEOUT_S) unlock = { kind: "retireInactive", creatureId: d.id };
    } else if (!b.diceRevealed) {
      verdict = { ...verdict, status: "pending", reason: "Both creatures are retired: the dice can be revealed now (one transaction, anyone may send it)." };
      unlock = { kind: "revealDice", battleId: b.id };
    }
    return { battle: b, defender: d, check: row, verdict, txHash: txs.get(b.id), unlock };
  });
  say("");
  const fromEvents = ev.creatures.length + ev.battles.length > 0;
  const fromRelayer = publishCalls.length > 0;
  return {
    nature: check.nature ? { element: check.nature.element, affinity: check.nature.affinity } : null,
    evolution: check.evolution,
    rows,
    source: fromEvents && fromRelayer ? "both" : fromRelayer ? "relayer" : "events",
    published: !fromRelayer,
    publishCalls,
    copyTo: (logCopyUsed.get()?.uses ?? 0) > copyUses ? logCopyUsed.get()!.toBlock : null,
  };
}

/** One `publishHandles` request: handles from the contract, public decryption with proof, values in order. */
async function decryptGroup(g: PublishGroup): Promise<{ values: bigint[]; publish: PublishCall }> {
  const creatureIds = g.creatures.map((x) => x.id);
  const battleIds = g.battles.map((x) => x.id);
  const handles = await readPublishHandles(creatureIds, battleIds);
  if (handles.length !== g.handles) throw new Error(`publishHandles returned ${handles.length} handles, expected ${g.handles}.`);
  // the relayer refuses public decryption for a few seconds after a receipt (NOT_ENTITLED, "not allowed for public
  // decryption", internal_server_error): the retry policy repeats quietly; only its final timeout is an error
  const res: PublicDecryption = await publicProof(handles, {
    onAttempt: (a) => console.info(`[verify] relayer not ready (attempt ${a.attempt}, ${Math.round(a.atMs / 1000)} s): ${a.message}`),
  });
  const values = handles.map((h) => {
    const v = pickClear(res.clearValues, h);
    if (v === undefined) throw new Error(`The relayer returned no value for ${h.slice(0, 10)}…`);
    return clearToBigInt(v);
  });
  return { values, publish: { creatureIds, battleIds, handles, cleartexts: res.abiEncodedClearValues, proof: res.decryptionProof } };
}

/** Empty facts helper re-exported for screens that start from nothing. */
export { emptyFacts };
