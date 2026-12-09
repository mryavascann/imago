// @imago/rules: deterministic rules of Imago (frozen rule), for the contracts' tests and the browser.
export {
  RULE, EVOLUTION_GENES, ELEMENTS, STATS, VALID_SETUPS, SETUP_BUDGET, STAT_MAX, FOCUS_COUNT,
  MAX_EFFECTIVE_ARMOR, ROUNDS, DIE_SIDES, armorMultiplier,
} from './rule.js';
export { battle, sealSide, isValidSetup, evolutionEffect, u8 } from './battle.js';
export {
  bucketOf, bucketLabel, decodeFlags, decodeBars, decodeExtraA, viewFor, strikeHappened,
  BAR_LEVELS, EFFECTIVENESS_CODES, EFFECTIVENESS_TEXT,
  unpackShared, packShared, unpackOwnChallenger, packOwnChallenger, unpackOwnDefender, packOwnDefender,
  packView, unpackView, unpackSetup, packSetup, unpackDice, packDice, diceList,
  EVOLUTION_CODE_CLASSES, decodeEvolutionCode, evolutionCode,
} from './view.js';
export { expectedRange, compareToExpected, TYPICAL_OPPONENT_ARMOR } from './expected.js';
export { evolve, remainingBattles, cardValueX2, PATH_OF_AFFINITY, FORMS, HATCHLING } from './evolution.js';
export {
  LIFESPAN, SEED_DEFENSES, INACTIVITY_TIMEOUT_SECONDS, AUTO_EVOLVED_AT, MODES, newCareer, isProtected, gateStatus,
  lastEvolutionBattle, applyBattle, autoEvolve, careerCardX2, careerScoreX2, RANKED_TABLE, RANKED_CROSS,
  rankedDelta, MATCH_SHORTLIST, MATCH_MIN_SAME_STATE, MATCH_CANDIDATES, pickOpponent, pickPoolOpponent,
  currentOpponent, pickStockSeed, firstGameRival,
} from './career.js';
export {
  TUTORIAL_SEEDS, SEED_KINDS, tutorialWeakening, tutorialSeedSide, publishedBattleInput, MINTED_RIVAL_SETUPS,
  mintedRivalSide,
} from './seeds.js';
