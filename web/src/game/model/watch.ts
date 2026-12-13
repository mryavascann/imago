// Watch view-model: finished careers rebuilt from the game contract's events alone (no handle is decrypted, no
// decryption service is asked). Inputs are the decoded events; everything is recomputed with @imago/rules.
//   Hatched, SeedKind                    -> who is who (players, seeds, training / reserved rivals)
//   BattleFought, BattleSettled          -> each battle's public facts and the recorded winner
//   Evolved, EndOfLifeGuesses, EvolutionSettled -> guesses and settled class
//   Retired                              -> finished careers
//   CreaturePublished, BattlePublished   -> the revealed natures, setups and dice (checked against KMS proofs on-chain)
import { checkCareer, factsFromEvents, type BattleFacts, type CareerCheck, type CreatureFacts } from "./published";
import { summarize } from "./verify";
import { END_REASON, EVO_CLASS, LIFESPAN, AUTO_EVOLVED_AT, type EndReason, type EvoClass } from "../types";

export type WatchEvent = { name: string; args: Record<string, unknown>; txHash: string; blockNumber: number; logIndex: number };

export type WatchCreature = {
  id: number;
  owner: string;
  mode: number;
  seed: boolean;
  seedKind: number;
  reservedFor: number;
  hatchTx?: string;
  evoClass: EvoClass;
  element: number;
  cardX2: number;
  evolvedAt: number;
  guessElement: number;
  guessAffinity: number;
  retired?: { reason: EndReason; scoreX2: number; txHash: string; /** Block of the retirement (Hall ties). */ block?: number };
};

export type WatchBattle = BattleFacts & { txHash: string; settleTx?: string };

export type WatchCareer = {
  creature: WatchCreature;
  battles: WatchBattle[];
  check: CareerCheck;
  /** battles recomputed from published values and equal to the chain */
  verified: number;
  /** battles not opened yet because their rival still plays (dice open once both have retired) */
  waiting: number;
  /** battles with values still sealed although both creatures retired (or not published) */
  pending: number;
  /** battles whose recomputation differs from the chain */
  mismatch: number;
  total: number;
  /** every battle recomputed from published values and equal to the chain */
  fullyVerified: boolean;
  /** at least one publication event exists for it */
  published: boolean;
  wins: number;
};

const num = (x: unknown) => Number(x as number | bigint);

/** Builds every finished (retired, non-seed) career from the events, newest first. */
export function careersFromEvents(events: WatchEvent[]): WatchCareer[] {
  const sorted = [...events].sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  const creatures = new Map<number, WatchCreature>();
  const battles = new Map<number, WatchBattle>();
  const cPub: Parameters<typeof factsFromEvents>[0] = [];
  const bPub: Parameters<typeof factsFromEvents>[1] = [];
  const get = (id: number) => {
    let c = creatures.get(id);
    if (!c) {
      c = { id, owner: "", mode: 1, seed: false, seedKind: 0, reservedFor: 0, evoClass: "none", element: 0, cardX2: 0, evolvedAt: 0, guessElement: 0, guessAffinity: 0 };
      creatures.set(id, c);
    }
    return c;
  };
  const guessBattle = new Map<number, { battleId: number; endOfLife: boolean }>();
  for (const e of sorted) {
    const a = e.args;
    switch (e.name) {
      case "Hatched": {
        const c = get(num(a.id));
        Object.assign(c, { owner: String(a.owner), mode: num(a.mode), seed: Boolean(a.seed), hatchTx: e.txHash });
        break;
      }
      case "SeedKind": {
        const c = get(num(a.id));
        c.seedKind = num(a.kind);
        c.reservedFor = num(a.player);
        break;
      }
      case "BattleFought":
        battles.set(num(a.battleId), {
          id: num(a.battleId),
          challenger: num(a.challenger),
          defender: num(a.defender),
          battleNo: num(a.battleNo),
          arena: num(a.arena),
          defenderSetup: num(a.defenderSetup),
          evolved: Boolean(a.evolved),
          defenderEvolved: Boolean(a.defenderEvolved),
          settled: false,
          challengerWins: false,
          txHash: e.txHash,
        });
        break;
      case "BattleSettled": {
        const b = battles.get(num(a.battleId));
        if (b) Object.assign(b, { settled: true, challengerWins: Boolean(a.challengerWins), settleTx: e.txHash });
        break;
      }
      case "Evolved":
      case "EndOfLifeGuesses": {
        const c = get(num(a.id));
        c.guessElement = num(a.guessElement);
        c.guessAffinity = num(a.guessAffinity);
        guessBattle.set(c.id, { battleId: num(a.battleId), endOfLife: e.name === "EndOfLifeGuesses" });
        break;
      }
      case "EvolutionSettled": {
        const c = get(num(a.id));
        c.evoClass = EVO_CLASS[num(a.evoClass)] ?? "none";
        c.element = num(a.element);
        c.cardX2 = num(a.cardX2);
        break;
      }
      case "Retired":
        get(num(a.id)).retired = { reason: END_REASON[num(a.reason)] ?? "none", scoreX2: num(a.scoreX2), txHash: e.txHash, block: e.blockNumber };
        break;
      case "CreaturePublished":
        cPub.push({ id: num(a.id), element: num(a.element), affinity: num(a.affinity), seedSetup: (a.seedSetup as unknown[]).map(num), seed: false });
        break;
      case "BattlePublished":
        bPub.push({ battleId: num(a.battleId), setup: (a.setup as unknown[]).map(num), withDice: Boolean(a.withDice), dice: (a.dice as unknown[]).map(num) });
        break;
    }
  }
  // evolvedAt: the battle that carried the guesses (in-life), or the end-of-life marker once its class settled
  for (const [id, g] of guessBattle) {
    const c = creatures.get(id)!;
    if (g.endOfLife) c.evolvedAt = c.evoClass !== "none" ? AUTO_EVOLVED_AT : 0;
    else c.evolvedAt = battles.get(g.battleId)?.battleNo ?? 0;
  }
  const facts = factsFromEvents(
    cPub.map((x) => ({ ...x, seed: !!creatures.get(Number(x.id))?.seed })),
    bPub,
  );
  const asFacts = (c: WatchCreature): CreatureFacts => ({
    id: c.id,
    seed: c.seed,
    seedKind: c.seedKind,
    evolvedAt: c.evolvedAt,
    evoClass: c.evoClass,
    guessElement: c.guessElement,
    guessAffinity: c.guessAffinity,
    retired: !!c.retired,
  });
  const rivals = new Map([...creatures.values()].map((c) => [c.id, asFacts(c)]));

  const out: WatchCareer[] = [];
  for (const c of creatures.values()) {
    if (c.seed || !c.retired || c.retired.reason === "withPlayer") continue;
    const own = [...battles.values()].filter((b) => b.challenger === c.id).sort((x, y) => x.battleNo - y.battleNo);
    if (own.length === 0) continue;
    const check = checkCareer(asFacts(c), own, rivals, facts);
    const s = summarize(check.rows.map((r) => r.verdict));
    const published = facts.natures.has(c.id) || own.some((b) => facts.battles.has(b.id));
    out.push({
      creature: c,
      battles: own,
      check,
      verified: s.verified,
      waiting: s.waiting,
      pending: s.pending,
      mismatch: s.mismatch,
      total: s.total,
      fullyVerified: s.total > 0 && s.verified === s.total && (!check.evolution || check.evolution.ok),
      published,
      wins: own.filter((b) => b.settled && b.challengerWins).length,
    });
  }
  return out.sort((x, y) => y.creature.id - x.creature.id);
}

/**
 * Where a career's verification stands. "waiting": nothing failed and every battle not verified yet waits for a
 * rival that still plays. "mismatch": a battle or the evolution class differs from the chain (a real failure).
 */
export type CareerState = "verified" | "waiting" | "pending" | "mismatch" | "unpublished";

type CareerCounts = Pick<WatchCareer, "published" | "fullyVerified" | "verified" | "waiting" | "pending" | "mismatch" | "total"> & {
  check: { evolution: CareerCheck["evolution"] };
};

export function careerState(c: CareerCounts): CareerState {
  if (!c.published) return "unpublished";
  if (c.fullyVerified) return "verified";
  if (c.mismatch > 0 || c.check.evolution?.ok === false) return "mismatch";
  if (c.waiting > 0 && c.verified + c.waiting === c.total) return "waiting";
  return "pending";
}

/**
 * The career's verification in one short line. "k/n verified" counts only battles recomputed and matched, and is
 * left out while none is; battles waiting for a rival say when they open.
 */
export function verificationText(c: CareerCounts): string {
  const parts: string[] = [];
  if (c.verified > 0 || (c.waiting === 0 && c.pending === 0)) parts.push(`${c.verified}/${c.total} verified`);
  if (c.mismatch > 0) parts.push(`${c.mismatch} ${c.mismatch === 1 ? "does" : "do"} not match the chain`);
  if (c.check.evolution?.ok === false) parts.push("evolution class does not match");
  if (c.waiting > 0) {
    if (c.waiting === c.total && parts.length === 0) parts.push(c.total === 1 ? "Opens when its rival retires" : "Opens when its rivals retire");
    else parts.push(c.waiting === 1 ? "1 opens when its rival retires" : `${c.waiting} open when their rivals retire`);
  }
  if (c.pending > 0) parts.push(c.pending === c.total ? "Pending" : `${c.pending} pending`);
  return parts.join(" · ");
}

const ORDER: Record<CareerState, number> = { verified: 0, waiting: 1, pending: 1, mismatch: 2, unpublished: 2 };

/**
 * The /watch list: fully verified careers first, then published ones still opening (waiting for rivals, or dice not
 * revealed yet), then the rest (order kept within each).
 */
export function watchOrder(careers: readonly WatchCareer[]): WatchCareer[] {
  return careers
    .map((c, i) => ({ c, i, g: ORDER[careerState(c)] }))
    .sort((a, b) => a.g - b.g || a.i - b.i)
    .map((x) => x.c);
}

const CLASS_RANK: Record<EvoClass, number> = { radiant: 3, plain: 2, scarred: 1, none: 0 };

/**
 * The career to show first: the best fully published and verified one. Prefers Radiant, then a full six-battle
 * career, then the score. Null when no career is fully verified from published data.
 */
export function showcase(careers: WatchCareer[]): WatchCareer | null {
  const ok = careers.filter((c) => c.fullyVerified);
  if (ok.length === 0) return null;
  const key = (c: WatchCareer) => [CLASS_RANK[c.creature.evoClass], c.total === LIFESPAN ? 1 : 0, c.creature.retired?.scoreX2 ?? 0, c.creature.id];
  return [...ok].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i]! - ka[i]!;
    return 0;
  })[0]!;
}

