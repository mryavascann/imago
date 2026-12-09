// Collects, for a retired creature, everything the chain made public about its battles and recomputes each one
// (model/verify.ts). Only handles the contract has made public are sent to the relayer.
import type { EvolutionClass } from "@imago/rules";
import { viewCache } from "./cache";
import { findBattlesOf, findEvolved, readBattle, readCreature, readCreatureHandles } from "./chain";
import { publicNumbers } from "./decrypt";
import { classFromBits } from "./model/settlement";
import { toPrivateView } from "./model/script";
import { diceFrom, sideFrom, verifyBattle, verifyEvolution, type BattleEvidence, type BattleVerdict } from "./model/verify";
import type { Battle, Creature } from "./types";

export const INACTIVITY_TIMEOUT_S = 7 * 24 * 3600;

export type BattleRow = {
  battle: Battle;
  defender: Creature;
  evidence: BattleEvidence;
  verdict: BattleVerdict;
  txHash?: string;
  /** What anyone can do to move a pending battle forward. */
  unlock?: { kind: "revealDice"; battleId: number } | { kind: "retireInactive"; creatureId: number };
};

export type Verification = {
  nature: { element: number; affinity: number };
  evolution: { ok: boolean; expected: EvolutionClass } | null;
  rows: BattleRow[];
};

/** Settled evolution class, or (for a creature retired with its evolution battle unsettled) from the public bits. */
async function evolutionClass(x: Creature): Promise<EvolutionClass> {
  if (!x.evolvedAt) return "none";
  if (x.evoClass !== "none") return x.evoClass;
  const ev = await findEvolved(x.battles[x.evolvedAt - 1]!);
  if (!ev) return "none";
  const [radiant, right] = await publicNumbers([ev.radiant, ev.elementRight]);
  return classFromBits(radiant === 1, right === 1);
}

export async function verifyCareer(c: Creature, onProgress?: (text: string) => void): Promise<Verification> {
  const say = (t: string) => onProgress?.(t);
  say("Decrypting the revealed nature…");
  const h = await readCreatureHandles(c.id);
  const [element, affinity] = await publicNumbers([h.element, h.affinity]);
  const nature = { element: element!, affinity: affinity! };
  const ownClass = await evolutionClass(c);
  const evolution = c.evolvedAt && ownClass !== "none" ? verifyEvolution({ ...nature, guessElement: c.guessElement, guessAffinity: c.guessAffinity, chainClass: ownClass }) : null;

  const ids = c.battles.slice(0, c.battlesPlayed).filter(Boolean);
  const txs = new Map((await findBattlesOf(c.id)).map((x) => [x.battleId, x.txHash]));
  let done = 0;
  say(`Recomputing ${ids.length} battles…`);
  const rows = await Promise.all(ids.map(async (id): Promise<BattleRow> => {
    const row = await verifyOne(id);
    say(`Recomputed ${++done} of ${ids.length} battles…`);
    return row;
  }));
  say("");
  return { nature, evolution, rows };

  async function verifyOne(id: number): Promise<BattleRow> {
    const b = await readBattle(id);
    const d = await readCreature(b.defender);
    const cls = c.evolvedAt && b.battleNo >= c.evolvedAt ? ownClass : "none";
    const setup = await publicNumbers(b.setup);
    const challenger = sideFrom(setup, nature, cls);
    let defender = null;
    let dice = null;
    let missing: string | undefined;
    let unlock: BattleRow["unlock"];
    if (d.status !== "retired") {
      missing = d.seed
        ? `Seed #${d.id} is still defending (it retires after its 4th defence): its nature and setup open then.`
        : `Rival #${d.id} is still playing: its nature and setup open when it retires.`;
      if (!d.seed && Date.now() / 1000 >= d.lastActive + INACTIVITY_TIMEOUT_S) unlock = { kind: "retireInactive", creatureId: d.id };
    } else {
      const dh = await readCreatureHandles(d.id);
      const [de, da] = await publicNumbers([dh.element, dh.affinity]);
      const dSetup = b.defenderSetup === 0 ? await publicNumbers(dh.seedSetup) : await publicNumbers((await readBattle(b.defenderSetup)).setup);
      const dCls = b.defenderEvolved ? await evolutionClass(d) : "none";
      defender = sideFrom(dSetup, { element: de!, affinity: da! }, dCls);
      if (b.diceRevealed) dice = diceFrom(await publicNumbers(b.dice));
      else {
        missing = "Both creatures are retired: the dice can be revealed now (one transaction, anyone may send it).";
        unlock = { kind: "revealDice", battleId: b.id };
      }
    }
    const cached = viewCache.get(b.id, "challenger");
    const evidence: BattleEvidence = {
      battleId: b.id,
      battleNo: b.battleNo,
      arena: b.arena,
      challenger,
      defender,
      dice,
      chain: { settled: b.settled, challengerWins: b.challengerWins },
      missing,
      ownView: cached ? { role: "challenger", view: toPrivateView(cached) } : null,
    };
    return { battle: b, defender: d, evidence, verdict: verifyBattle(evidence), txHash: txs.get(b.id), unlock };
  }
}
