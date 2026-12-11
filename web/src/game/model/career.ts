// Career view-model: the chain's creature record mapped onto the career rules of @imago/rules (gate, hearts,
// flee, card and score), including the effect of a battle that is decided (public winner) but not settled yet.
import {
  applyBattle,
  autoEvolve,
  gateStatus,
  isProtected,
  lastEvolutionBattle,
  MODES,
  PATH_OF_AFFINITY,
  remainingBattles,
  type Career,
  type EvolutionClass,
  type GateStatus,
  type Mode,
} from "@imago/rules";
import type { CreatureRef, Look } from "../../art/manifest";
import { AUTO_EVOLVED_AT, LIFESPAN, MODE_FIRST_GAME, type Creature, type EvoClass } from "../types";
import type { SettlementValues } from "./settlement";

/** The rules' mode of a creature: contract mode 0 is the first game, 1 free play. */
export const modeOf = (c: Pick<Creature, "mode">): Mode => (c.mode === MODE_FIRST_GAME ? "firstGame" : "free");
export const isFirstGame = (c: Pick<Creature, "mode" | "seed">) => !c.seed && c.mode === MODE_FIRST_GAME;

/** The card's line once a career is over: "your" only for the wallet that owns the creature. */
export const careerOverEyebrow = (c: Pick<Creature, "mode" | "seed">, own: boolean) =>
  isFirstGame(c) ? (own ? "Your first game is over" : "First game over") : "Career over";

/** The career made guesses: an in-life evolution, or the first game's end-of-life guesses (else they are zeros). */
export const carriedGuesses = (c: Pick<Creature, "evolvedAt" | "mode" | "seed">) =>
  c.evolvedAt > 0 && (c.evolvedAt <= LIFESPAN || isFirstGame(c));

/** Free-play hearts (the first game starts with one more). */
export const MAX_HEARTS = MODES.free.hearts;

/** Score units: every career score is kept doubled (x2) on-chain; this shows the real number. */
export function formatX2(x2: number): string {
  const v = x2 / 2;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function evolutionOf(c: Creature, cls: EvoClass | EvolutionClass): Career["evolution"] {
  if (!c.evolvedAt || cls === "none") return null;
  // the first game's automatic end-of-life evolution: no battle, remaining 0
  if (c.evolvedAt === AUTO_EVOLVED_AT) return { class: cls, battle: null, remaining: 0 };
  return { class: cls, battle: c.evolvedAt, remaining: remainingBattles(c.evolvedAt, LIFESPAN) };
}

function statusOf(c: Creature): Career["status"] {
  if (c.popped || c.endReason === "popped") return "popped";
  if (c.status === "retired") return c.endReason === "fled" ? "fled" : "retired";
  return "active";
}

/** The career exactly as the chain stores it now (settled battles only). */
export function careerFromChain(c: Creature): Career {
  return { mode: modeOf(c), battlesPlayed: c.battlesPlayed, wins: c.wins, hearts: c.hearts, evolution: evolutionOf(c, c.evoClass), status: statusOf(c) };
}

/**
 * The career once the last battle is settled. `pending` is the public settlement of `c.lastBattle` when that
 * battle is not settled on-chain yet (null otherwise). Mirrors the contract: the pending battle is the last own
 * battle; the evolution, if this battle carried it, takes effect in it.
 */
export function projectCareer(c: Creature, pending: SettlementValues | null): Career {
  const now = careerFromChain(c);
  if (c.lastBattleSettled || !pending || c.battlesPlayed === 0) return now;
  const evolvedHere = c.evolvedAt === c.battlesPlayed;
  const before: Career = {
    ...now,
    battlesPlayed: c.battlesPlayed - 1,
    evolution: evolvedHere ? null : now.evolution,
    status: "active",
  };
  const evolution = evolvedHere && pending.evolution ? pending.evolution.class : undefined;
  try {
    const after = applyBattle(before, { won: pending.won, valid: pending.valid, evolution });
    // first game, battle 6 unevolved: the end-of-life guesses' class applies
    if (after.status === "awaitingAutoEvolution" && pending.evolution) return autoEvolve(after, pending.evolution.class);
    return after;
  } catch {
    return now;
  }
}

export type GateTone = "waiting" | "open" | "last" | "closed" | "evolved" | "over";

/**
 * Evolution gate for the next battle, in plain words: a headline that is always shown on Setup, and one line of
 * detail. Every number (wins needed, last battle that can carry evolution) comes from @imago/rules.
 */
export function gateFor(career: Career): GateStatus & { tone: GateTone; headline: string; detail: string; text: string } {
  const g = gateStatus(career);
  const m = MODES[career.mode];
  const last = lastEvolutionBattle(career.mode);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  let tone: GateTone;
  let headline: string;
  let detail = "";
  if (g.reason === "open") {
    if (g.nextBattle >= last) {
      tone = "last";
      headline = "Last chance: this is the last battle that can carry evolution";
      detail = m.autoEvolve
        ? "Evolve now, or your hunchling evolves at the end of its life with the two guesses you make for this battle."
        : `Evolve now or this career ends unevolved.`;
    } else {
      tone = "open";
      headline = "Evolution is open: add it to this battle";
      detail = `Evolve when you are confident. Battle ${last} is the last battle that can carry evolution.`;
    }
  } else if (g.reason === "needsWins") {
    // wins can still come in the battles before the last evolution battle
    const battlesToWin = last - g.nextBattle;
    if (m.gateOpensAfterBattle != null) {
      // first game: the gate also opens after battle 3, whatever the wins
      tone = "waiting";
      headline = `Evolution opens after ${plural(m.gateWins, "win")} or after battle ${m.gateOpensAfterBattle} — you have ${plural(career.wins, "win")}`;
      detail = `Battle ${last} is the last battle that can carry evolution; unevolved, it evolves at the end of its life with your last guesses.`;
    } else if (g.winsNeeded > battlesToWin) {
      tone = "closed";
      headline = `This career can no longer evolve (the deadline is battle ${last})`;
      detail = `Evolution needs ${plural(m.gateWins, "win")} before the battle that carries it, and there are not enough battles left to get them.`;
    } else {
      tone = "waiting";
      headline = `Evolution opens after ${plural(m.gateWins, "win")} — you have ${career.wins}`;
      detail = `Win ${plural(g.winsNeeded, "more battle")} to open it. Battle ${last} is the last battle that can carry evolution.`;
    }
  } else if (g.reason === "deadlinePassed") {
    tone = "closed";
    headline = `This career can no longer evolve (the deadline was battle ${last})`;
    detail = "It plays its remaining battles as a hunchling and retires unevolved.";
  } else if (g.reason === "alreadyEvolved") {
    tone = "evolved";
    const cls = career.evolution?.class;
    headline = cls && cls !== "none" ? `Evolved: ${cls[0]!.toUpperCase()}${cls.slice(1)}` : "Evolved";
    detail = career.evolution?.battle ? `Evolution came in battle ${career.evolution.battle}.` : "";
  } else {
    tone = "over";
    headline = "The career is over";
  }
  return { ...g, tone, headline, detail, text: `${headline}. ${detail}`.trim() };
}

/**
 * Whether losing the next battle would make the hunchling flee (hearts run out before evolving), given whether this
 * battle carries the evolution. Uses the rule's own `applyBattle`.
 */
export function fleesIfLost(career: Career, evolvingNow: boolean): boolean {
  if (career.status !== "active" || career.battlesPlayed >= LIFESPAN) return false;
  try {
    // any class stands in for "evolved in this battle": only evolved vs not matters for fleeing
    return applyBattle(career, { won: false, evolution: evolvingNow ? "plain" : undefined }).status === "fled";
  } catch {
    return applyBattle(career, { won: false }).status === "fled";
  }
}

/**
 * Hearts as one display shows them everywhere. `source` says which number this is:
 * - "chain": what the contract stores now;
 * - "after": includes the result of battle `afterBattle`, decided but not written on-chain yet (it is written with
 *   the next battle transaction or the retirement).
 */
export type HeartsView = {
  hearts: number;
  max: number;
  source: "chain" | "after";
  afterBattle: number | null;
  chainHearts: number;
  /** The next own battle, when the career goes on. */
  nextBattle: number | null;
  nextProtected: boolean;
  protectedBattles: number;
  /** The career's mode: the hearts hint differs (a first game never flees). */
  mode: Mode;
};

export function heartsView(c: Pick<Creature, "hearts" | "battlesPlayed" | "lastBattleSettled"> & Partial<Pick<Creature, "mode">>, projected: Career | null): HeartsView {
  const mode = c.mode === undefined ? "free" : modeOf({ mode: c.mode });
  const after = projected && !c.lastBattleSettled && c.battlesPlayed > 0 ? projected : null;
  const career = after ?? { battlesPlayed: c.battlesPlayed, hearts: c.hearts, status: "active" as const };
  const next = career.status === "active" && career.battlesPlayed < LIFESPAN ? career.battlesPlayed + 1 : null;
  return {
    hearts: career.hearts,
    max: MODES[mode].hearts,
    source: after ? "after" : "chain",
    afterBattle: after ? c.battlesPlayed : null,
    chainHearts: c.hearts,
    nextBattle: next,
    nextProtected: next !== null && isProtected(mode, next),
    protectedBattles: MODES[mode].protectedBattles,
    mode,
  };
}

/**
 * The hearts drawn as heart-full / heart-cracked / heart-empty: `cracked` are the hearts lost in the battle just
 * shown, known only while that result is not on-chain yet ("after"). Once written, the chain number is all there is.
 */
export function heartIcons(view: Pick<HeartsView, "hearts" | "max" | "source" | "chainHearts">): { full: number; cracked: number; empty: number } {
  const full = Math.max(0, Math.min(view.max, view.hearts));
  const cracked = view.source === "after" ? Math.max(0, Math.min(view.max - full, view.chainHearts - full)) : 0;
  return { full, cracked, empty: Math.max(0, view.max - full - cracked) };
}

/** Hearts around the battle being played on the stage: before it (on-chain) and after it (decided). */
export function stageHearts(view: HeartsView): { max: number; before: number; after: number } {
  return { max: view.max, before: view.source === "after" ? view.chainHearts : view.hearts, after: view.hearts };
}

/** Evolution class the creature fought with in its own battle number `battleNo` (the evolution battle counts). */
export function classAtBattle(c: Pick<Creature, "evolvedAt" | "evoClass">, battleNo: number, pendingClass?: EvolutionClass): EvolutionClass {
  if (!c.evolvedAt || c.evolvedAt > LIFESPAN || battleNo < c.evolvedAt) return "none";
  return c.evoClass !== "none" ? c.evoClass : (pendingClass ?? "none");
}

export type CreatureLabel = "active" | "waiting for rivals" | "rival left" | "retired" | "fled" | "popped" | "timed out" | "seed" | "seed retired";

/** Short state label for lists. `rivalActive`: whether the pre-selected rival is still in the pool (if known). */
export function creatureLabel(c: Creature, rivalActive?: boolean): CreatureLabel {
  if (c.popped) return "popped";
  if (c.seed) return c.status === "retired" ? "seed retired" : "seed";
  if (c.status === "retired") return c.endReason === "fled" ? "fled" : c.endReason === "timeout" ? "timed out" : "retired";
  if (c.opponent === 0 && c.battlesPlayed < LIFESPAN && c.lastBattleSettled) return "waiting for rivals";
  if (rivalActive === false) return "rival left";
  return "active";
}

/** Art of a creature: the hatchling until its evolution is settled, then element x path of the GUESSED affinity. */
export function artOf(c: Pick<Creature, "evolvedAt" | "evoClass" | "element" | "guessAffinity">): { ref: CreatureRef; look: Look } {
  if (!c.evolvedAt || c.evoClass === "none") return { ref: { kind: "hatchling" }, look: "plain" };
  const element = (c.element & 3) as 0 | 1 | 2 | 3;
  return { ref: { kind: "creature", element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" }, look: c.evoClass };
}

/** The one sentence for a hunchling that ran out of hearts (Arena, Nest and Card say the same). */
/** Only free play can end this way (a first game never flees): shown for a creature that did. */
export const FLED_TEXT = "Your hunchling fled: it ran out of hearts before evolving.";
/** Free play only: the warning before the battle that can make an unevolved hunchling flee. */
export const LAST_HEART_TEXT = "Last heart: lose this one unevolved and it flees.";

/**
 * The warning before a battle on the last heart, by mode. A first game never flees (the hunchling evolves at the end
 * of its life whatever its hearts), so it gets no warning at all; free play gets LAST_HEART_TEXT, plus the way out
 * when evolving in this battle is possible but not chosen.
 */
export function lastHeartWarning(mode: Mode, canEvolveNow: boolean): string | null {
  if (mode === "firstGame") return null;
  return canEvolveNow ? `${LAST_HEART_TEXT} Evolving in this battle would save it: an evolved creature never flees.` : LAST_HEART_TEXT;
}

/**
 * What the player should do next with a creature that has a battle fought but not written on-chain (the contract's
 * `pendingBattle`). The result of a battle is written on-chain together with the NEXT battle transaction (or the
 * retirement), so between battles the last one is always "pending" on-chain. Whether its result was already READ
 * is this browser's knowledge: the public result (settlement) is cached once it was decrypted here.
 */
export type PendingState =
  | { kind: "none" }
  | { kind: "unread"; battleId: number; battleNo: number; text: string }
  | { kind: "read"; battleId: number; battleNo: number; text: string };

export function pendingState(c: Pick<Creature, "battlesPlayed"> & Partial<Pick<Creature, "mode" | "seed">>, pendingBattleId: number, resultRead: boolean): PendingState {
  if (!pendingBattleId) return { kind: "none" };
  const battleNo = c.battlesPlayed;
  if (!resultRead)
    return { kind: "unread", battleId: pendingBattleId, battleNo, text: `Battle ${battleNo} is fought. Watch it to see the result.` };
  return {
    kind: "read",
    battleId: pendingBattleId,
    battleNo,
    text:
      battleNo >= LIFESPAN
        ? // the same verb as the Nest's primary button: "Finish the first game" / "Retire"
          c.mode === MODE_FIRST_GAME && !c.seed
          ? `Battle ${battleNo} is done. Finish the first game to write its result on-chain.`
          : `Battle ${battleNo} is done. Retire to write its result on-chain.`
        : `Battle ${battleNo} is done. Its result is written on-chain with your next battle.`,
  };
}

/**
 * What the Nest's hatch button starts: the first game (no wallet yet, or the wallet's first game is open), free play
 * (the chain said the first game is used), or nothing yet ("unknown": the answer could not be read; a free-play hatch
 * here would spend the wallet's first game for good).
 */
export function nestHatchKind(connected: boolean, firstGameOpen: boolean | undefined): "first-game" | "free-play" | "unknown" {
  if (!connected || firstGameOpen === true) return "first-game";
  return firstGameOpen === false ? "free-play" : "unknown";
}

/**
 * Whether the Nest offers free-play hatching beside the creature in play: only once the wallet's first game is over
 * (no first game left to start, and the first game's creature no longer active).
 */
export function freePlayHatchOpen(creatures: readonly Pick<Creature, "mode" | "seed" | "status">[], firstGameOpen: boolean | undefined): boolean {
  if (firstGameOpen !== false) return false;
  return !creatures.some((c) => isFirstGame(c) && c.status === "active");
}

/** Losses so far (own settled battles minus wins). */
export function lossesOf(c: Creature): number {
  const settled = c.battlesPlayed - (c.lastBattleSettled ? 0 : 1);
  return Math.max(0, settled - c.wins);
}
