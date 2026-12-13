// Revealed values of finished careers, in one shape whatever their source:
// - the relayer's public decryption of `publishHandles(creatureIds, battleIds)` (Card, right after retirement), or
// - the contract's `CreaturePublished` / `BattlePublished` events (Watch: chain data alone, no decryption service).
// Plus the pure pieces that turn them into engine inputs. Order of `publishHandles` (ExitLib.publishHandles):
// per creature [element, affinity, (seed) packed seed setup], then per battle [packed setup, (dice revealed) packed dice].
import { diceList, tutorialSeedSide, unpackSetup, type Dice, type EvolutionClass, type Side } from "@imago/rules";
import { SEED_KIND } from "../types";
import { sideFrom, verifyBattle, verifyEvolution, type BattleEvidence, type BattleVerdict } from "./verify";

export type PublishedNature = { element: number; affinity: number; /** seeds: [Power, Armor, Speed, Vitality, focus] */ seedSetup: number[] | null };
export type PublishedBattle = { setup: number[]; /** hit x6, crit x3, coin x2; null while the dice are sealed */ dice: number[] | null };
export type PublishedFacts = { natures: Map<number, PublishedNature>; battles: Map<number, PublishedBattle> };

export const emptyFacts = (): PublishedFacts => ({ natures: new Map(), battles: new Map() });

/** Splits a list into consecutive parts of at most `max` items (order kept). */
export function chunkList<T>(xs: readonly T[], max: number): T[][] {
  if (max < 1) throw new Error("max must be at least 1");
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += max) out.push(xs.slice(i, i + max));
  return out;
}

export type PublishCreature = { id: number; seed: boolean };
export type PublishBattle = { id: number; diceRevealed: boolean };
export type PublishGroup = { creatures: PublishCreature[]; battles: PublishBattle[]; handles: number };

export const creatureHandleCount = (c: PublishCreature) => (c.seed ? 3 : 2);
export const battleHandleCount = (b: PublishBattle) => (b.diceRevealed ? 2 : 1);

/**
 * Groups creatures and battles into `publish` calls of at most `max` handles each. A KMS proof covers exactly the
 * list it was requested for, so every group is one `publishHandles` request and one `publish` transaction.
 * A full first game (player + 6 rivals, 6 battles with dice) is 2 + 6·3 + 6·2 = 32 handles: one group.
 */
export function publishGroups(creatures: PublishCreature[], battles: PublishBattle[], max = 50): PublishGroup[] {
  const groups: PublishGroup[] = [];
  let cur: PublishGroup = { creatures: [], battles: [], handles: 0 };
  const push = (n: number, add: (g: PublishGroup) => void) => {
    if (cur.handles + n > max && cur.handles > 0) {
      groups.push(cur);
      cur = { creatures: [], battles: [], handles: 0 };
    }
    add(cur);
    cur.handles += n;
  };
  for (const c of creatures) push(creatureHandleCount(c), (g) => g.creatures.push(c));
  for (const b of battles) push(battleHandleCount(b), (g) => g.battles.push(b));
  if (cur.handles > 0) groups.push(cur);
  return groups;
}

/** Reads the cleartexts of one `publishHandles` request (in its order) into facts. */
export function decodePublished(group: Pick<PublishGroup, "creatures" | "battles">, values: readonly (bigint | number | string)[], into = emptyFacts()): PublishedFacts {
  const expected = group.creatures.reduce((n, c) => n + creatureHandleCount(c), 0) + group.battles.reduce((n, b) => n + battleHandleCount(b), 0);
  if (values.length !== expected) throw new Error(`Expected ${expected} published values, got ${values.length}.`);
  let w = 0;
  const next = () => values[w++]!;
  for (const c of group.creatures) {
    const element = Number(next());
    const affinity = Number(next());
    into.natures.set(c.id, { element, affinity, seedSetup: c.seed ? unpackSetup(next()) : null });
  }
  for (const b of group.battles) {
    const setup = unpackSetup(next());
    into.battles.set(b.id, { setup, dice: b.diceRevealed ? diceList(next()) : null });
  }
  return into;
}

/** Facts from the publication events (args as the ABI decodes them). Later events win (re-publishing re-emits). */
export function factsFromEvents(
  creatures: { id: number | bigint; element: number | bigint; affinity: number | bigint; seedSetup: readonly (number | bigint)[]; seed: boolean }[],
  battles: { battleId: number | bigint; setup: readonly (number | bigint)[]; withDice: boolean; dice: readonly (number | bigint)[] }[],
  into = emptyFacts(),
): PublishedFacts {
  for (const c of creatures)
    into.natures.set(Number(c.id), { element: Number(c.element), affinity: Number(c.affinity), seedSetup: c.seed ? c.seedSetup.map(Number) : null });
  for (const b of battles) into.battles.set(Number(b.battleId), { setup: b.setup.map(Number), dice: b.withDice ? b.dice.map(Number) : null });
  return into;
}

export const diceOf = (list: readonly number[]): Dice => ({ hits: list.slice(0, 6), crits: list.slice(6, 9), coins: list.slice(9, 11) });

/** What the engine needs to recompute one battle, from public data. */
export type BattleContext = {
  battleId: number;
  challenger: number;
  defender: number;
  /** battle whose setup the defender used; 0 = its seed setup */
  defenderSetup: number;
  /** defender's seed kind (0 for players and pool seeds) */
  defenderSeedKind: number;
  defenderIsSeed: boolean;
  /** evolution class each side fought with in this battle */
  challengerClass: EvolutionClass;
  defenderClass: EvolutionClass;
};

export type SidesResult = { challenger: Side | null; defender: Side | null; dice: Dice | null; missing: string | null };

/**
 * Both sides and the dice of a battle from published facts. Tutorial rivals are rebuilt with the rules'
 * `tutorialSeedSide` (4-4-4-4, their weakening); stock seeds and minted rivals fight with their published seed setup;
 * players with the setup of the battle named by `defenderSetup`.
 */
export function sidesFrom(f: PublishedFacts, x: BattleContext): SidesResult {
  const cNature = f.natures.get(x.challenger);
  const cBattle = f.battles.get(x.battleId);
  const challenger = cNature && cBattle ? sideFrom(cBattle.setup, cNature, x.challengerClass) : null;
  const dNature = f.natures.get(x.defender);
  let defender: Side | null = null;
  if (dNature) {
    if (x.defenderSeedKind === SEED_KIND.tutorial1 || x.defenderSeedKind === SEED_KIND.tutorial2) {
      if (dNature.seedSetup)
        defender = tutorialSeedSide(x.defenderSeedKind === SEED_KIND.tutorial1 ? 1 : 2, { element: dNature.element, affinity: dNature.affinity, focus: dNature.seedSetup[4]! });
    } else if (x.defenderSetup === 0) {
      if (dNature.seedSetup) defender = sideFrom(dNature.seedSetup, dNature, x.defenderClass);
    } else {
      const ds = f.battles.get(x.defenderSetup);
      if (ds) defender = sideFrom(ds.setup, dNature, x.defenderClass);
    }
  }
  const dice = cBattle?.dice ? diceOf(cBattle.dice) : null;
  const missing = !challenger
    ? `The setup or nature of creature #${x.challenger} is not public yet.`
    : !defender
      ? `The setup or nature of rival #${x.defender} is not public yet.`
      : !dice
        ? "The dice of this battle are not public yet."
        : null;
  return { challenger, defender, dice, missing };
}

/** Public, unencrypted facts of one battle (getBattle / BattleFought / BattleSettled). */
export type BattleFacts = {
  id: number;
  battleNo: number;
  arena: number;
  challenger: number;
  defender: number;
  defenderSetup: number;
  evolved: boolean;
  defenderEvolved: boolean;
  settled: boolean;
  challengerWins: boolean;
};

export type CreatureFacts = {
  id: number;
  seed: boolean;
  seedKind: number;
  evolvedAt: number;
  evoClass: EvolutionClass;
  guessElement: number;
  guessAffinity: number;
  /** Known from the events (Watch): false while the creature still plays. Left out where it is not known. */
  retired?: boolean;
};

export type CareerCheck = {
  nature: PublishedNature | null;
  evolution: { ok: boolean; expected: EvolutionClass } | null;
  rows: { battle: BattleFacts; sides: SidesResult; verdict: BattleVerdict }[];
};

/** Class a creature fought with in its own battle `battleNo` (in-life evolution only; 7 = end-of-life). */
export function classInBattle(c: Pick<CreatureFacts, "evolvedAt" | "evoClass">, battleNo: number): EvolutionClass {
  return c.evolvedAt && c.evolvedAt <= 6 && battleNo >= c.evolvedAt ? c.evoClass : "none";
}

/** Recomputes every battle of a career from published facts and checks the evolution class against the guesses. */
export function checkCareer(player: CreatureFacts, battles: BattleFacts[], rivals: Map<number, CreatureFacts>, f: PublishedFacts): CareerCheck {
  const nature = f.natures.get(player.id) ?? null;
  const evolution =
    nature && player.evolvedAt && player.evoClass !== "none"
      ? verifyEvolution({ ...nature, guessElement: player.guessElement, guessAffinity: player.guessAffinity, chainClass: player.evoClass })
      : null;
  const rows = battles.map((b) => {
    const d = rivals.get(b.defender);
    const sides = sidesFrom(f, {
      battleId: b.id,
      challenger: player.id,
      defender: b.defender,
      defenderSetup: b.defenderSetup,
      defenderSeedKind: d?.seed ? d.seedKind : 0,
      defenderIsSeed: !!d?.seed,
      challengerClass: classInBattle(player, b.battleNo),
      defenderClass: b.defenderEvolved && d ? d.evoClass : "none",
    });
    const evidence: BattleEvidence = {
      battleId: b.id,
      battleNo: b.battleNo,
      arena: b.arena,
      challenger: sides.challenger,
      defender: sides.defender,
      dice: sides.dice,
      chain: { settled: b.settled, challengerWins: b.challengerWins },
      missing: sides.missing ?? undefined,
      waitingFor: d?.retired === false ? b.defender : undefined,
    };
    return { battle: b, sides, verdict: verifyBattle(evidence) };
  });
  return { nature, evolution, rows };
}
