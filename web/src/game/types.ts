// Plain data types of the game as the web app reads it from ImagoGame (contracts/contracts/ImagoGame.sol).
// Numbers are JS numbers (all ids, counts and small enums fit); handles are 0x-prefixed bytes32 strings.

export type Hex = `0x${string}`;

/** Contract enums, by index. */
export const STATUS = ["none", "active", "retired"] as const;
export type CreatureStatus = (typeof STATUS)[number];
export const END_REASON = ["none", "finished", "fled", "timeout", "seedDone", "popped"] as const;
export type EndReason = (typeof END_REASON)[number];
export const EVO_CLASS = ["none", "radiant", "plain", "scarred"] as const;
export type EvoClass = (typeof EVO_CLASS)[number];

export const MODE_FREE = 1;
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
  winner: Hex;
  /** hit buckets x6 (strike order) + flags: both owners. */
  shared: Hex[];
  /** barsA, extraA (challenger's owner); barsB, attunedShownB (defender's owner). */
  own: Hex[];
  /** challenger's setup: Power, Armor, Speed, Vitality, focus (public after the challenger retires). */
  setup: Hex[];
  /** hit x6, crit x3, coin x2 (public after revealDice). */
  dice: Hex[];
};

/** Encrypted handles of a creature (`getCreatureHandles`). */
export type CreatureHandles = {
  element: Hex;
  affinity: Hex;
  recordValid: Hex;
  seedSetup: Hex[];
};

export type PoolCounts = { unevolved: number; evolved: number; seeds: number; players: number };

/** The public evolution request sent with a battle. */
export type EvolveRequest = { evolve: boolean; guessElement: number; guessAffinity: number };
export const NO_EVOLVE: EvolveRequest = { evolve: false, guessElement: 0, guessAffinity: 0 };
