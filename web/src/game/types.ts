// Plain data types of the game as the web app reads it from ImagoGame (contracts/contracts/ImagoGame.sol).
// Numbers are JS numbers (all ids, counts and small enums fit); handles are 0x-prefixed bytes32 strings.

export type Hex = `0x${string}`;

/** Contract enums, by index. */
export const STATUS = ["none", "active", "retired"] as const;
export type CreatureStatus = (typeof STATUS)[number];
export const END_REASON = ["none", "finished", "fled", "timeout", "seedDone", "popped", "withPlayer"] as const;
export type EndReason = (typeof END_REASON)[number];
export const EVO_CLASS = ["none", "radiant", "plain", "scarred"] as const;
export type EvoClass = (typeof EVO_CLASS)[number];

export const MODE_FIRST_GAME = 0;
export const MODE_FREE = 1;
/** `evolvedAt` of the first game's automatic end-of-life evolution. */
export const AUTO_EVOLVED_AT = 7;

/** Seed kinds (`getCreature(id).seedKind`, `SeedKind` event). */
export const SEED_KIND = { pool: 0, stock: 1, tutorial1: 2, tutorial2: 3, minted: 4 } as const;
export const LIFESPAN = 6;

/** Index names used on screen. Element 0 Fire, 1 Grass, 2 Earth, 3 Water; stat 0 Power, 1 Armor, 2 Speed, 3 HP. */
export const ELEMENT_NAMES = ["Fire", "Grass", "Earth", "Water"] as const;
/** On-screen stat names. The rule calls the fourth stat Vitality; the screen calls it HP. */
export const STAT_NAMES = ["Power", "Armor", "Speed", "HP"] as const;
export const CLASS_LABEL: Record<Exclude<EvoClass, "none">, string> = { radiant: "Radiant", plain: "Plain", scarred: "Scarred" };

/** Public view of a creature (`getCreature`). */
export type Creature = {
  id: number;
  owner: Hex;
  mode: number;
  status: CreatureStatus;
  endReason: EndReason;
  seed: boolean;
  battlesPlayed: number;
  wins: number;
  hearts: number;
  defenses: number;
  opponent: number;
  arena: number;
  inPool: boolean;
  evolvedAt: number;
  evoClass: EvoClass;
  guessElement: number;
  guessAffinity: number;
  element: number;
  form: number;
  cardX2: number;
  scoreX2: number;
  lastBattle: number;
  lastBattleSettled: boolean;
  setupBattle: number;
  lastActive: number;
  popped: boolean;
  battles: number[];
  /** Pre-selected primary and two backups (0 = none); `opponent` is the first still-active one. */
  candidates: number[];
  /** Seeds: 0 pool, 1 first-game stock, 2/3 tutorial rival of battle 1/2, 4 rival minted for a first game. */
  seedKind: number;
  /** First-game rivals: the first-game creature they are reserved for (0 otherwise). */
  reservedFor: number;
};

/** A battle (`getBattle`), handles included. */
export type Battle = {
  id: number;
  challenger: number;
  defender: number;
  defenderSetup: number;
  arena: number;
  battleNo: number;
  evolved: boolean;
  defenderEvolved: boolean;
  settled: boolean;
  challengerWins: boolean;
  diceRevealed: boolean;
  /** First game, battle 6: carries the end-of-life guesses (its settlement has the evolution code). */
  autoEvolve: boolean;
  /** Public weakening of every hit of a tutorial rival (7 or 5; 0 otherwise). */
  weakHit: number;
  winner: Hex;
  /** challenger's packed setup (euint64: Power, Armor, Speed, Vitality, focus); public after the challenger retires. */
  setup: Hex;
  /** packed dice (euint32); public once both sides retired and the dice were revealed. */
  dice: Hex;
};

/** View handles of a battle: only emitted in the `BattleHandles` event, never stored. */
export type BattleHandles = {
  battleId: number;
  winner: Hex;
  /** euint64, both owners. */
  shared: Hex;
  /** euint16, challenger's owner. */
  ownChallenger: Hex;
  /** euint8, defender's owner (contract-owned rivals: nobody). */
  ownDefender: Hex;
  setup: Hex;
  dice: Hex;
  /** 0x0 for tutorial and minted rivals (valid by construction). */
  defenderValid: Hex;
};

/** Encrypted handles of a creature (`getCreatureHandles`). */
export type CreatureHandles = {
  element: Hex;
  affinity: Hex;
  evolved: boolean;
  /** euint8 evolution code (public from the evolution battle on). */
  evoCode: Hex;
  recordValid: Hex;
  /** packed seed setup (seeds only). */
  seedSetup: Hex;
};

export type PoolCounts = { unevolved: number; evolved: number; seeds: number; players: number };

/** The public evolution request sent with a battle. */
export type EvolveRequest = { evolve: boolean; guessElement: number; guessAffinity: number };
export const NO_EVOLVE: EvolveRequest = { evolve: false, guessElement: 0, guessAffinity: 0 };
