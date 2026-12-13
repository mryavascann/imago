// Client state kept in this browser (per contract, like cache.ts): the evolution armed in the Lab, the setup draft
// (so going from the Arena setup to the Lab and back keeps the points placed), and what the player has already seen
// (notes, finished cards) for the village's notification dots. Reactive through small stores.
import { createStore, useStore } from "../lib/store";
import { load, save } from "./cache";
import type { ArmedEvolution } from "./model/armed";
import { notesHint } from "./model/battleReport";

type Armed = Record<number, ArmedEvolution>;
export const armedStore = createStore<Armed>(load<Armed>("armed") ?? {});

export function armEvolution(a: ArmedEvolution) {
  armedStore.set((s) => {
    const next = { ...s, [a.creatureId]: a };
    save("armed", next);
    return next;
  });
}

export function disarmEvolution(creatureId: number) {
  armedStore.set((s) => {
    const next = { ...s };
    delete next[creatureId];
    save("armed", next);
    return next;
  });
}

export const useArmed = (creatureId: number): ArmedEvolution | null => useStore(armedStore)[creatureId] ?? null;

/** The setup being prepared for a creature's next battle. */
export type SetupDraft = { forBattle: number; stats: number[]; focus: number };
export const draftStore = {
  get: (creatureId: number) => load<SetupDraft>(`draft:${creatureId}`),
  set: (creatureId: number, d: SetupDraft) => save(`draft:${creatureId}`, d),
};

/**
 * What the player has seen: settled battles whose notes were opened, finished cards that were opened, and (first game)
 * the last battle whose "before the battle" lesson was dismissed, per creature.
 */
type Seen = {
  notes: Record<number, number>;
  cards: number[];
  lessons?: Record<number, number>;
  /** First game: creatures whose nature step (right after the hatch) was closed. */
  natureSteps?: number[];
  /** First game: creatures whose nature step got the relayer's real refusal (lesson 1 then refers back to it). */
  natureRefused?: number[];
  watched?: number[];
  notesHints?: number[];
  evolutions?: number[];
};
export const seenStore = createStore<Seen>(load<Seen>("seen") ?? { notes: {}, cards: [] });
const saveSeen = (fn: (s: Seen) => Seen) =>
  seenStore.set((s) => {
    const next = fn(s);
    save("seen", next);
    return next;
  });
export const markNotesSeen = (creatureId: number, battles: number) =>
  saveSeen((s) => ((s.notes[creatureId] ?? 0) >= battles ? s : { ...s, notes: { ...s.notes, [creatureId]: battles } }));
export const markCardSeen = (creatureId: number) => saveSeen((s) => (s.cards.includes(creatureId) ? s : { ...s, cards: [...s.cards, creatureId] }));

/** A first-game lesson already dismissed for this creature (this battle or a later one): it does not open again. */
export const lessonSeen = (s: Seen, creatureId: number, battleNo: number): boolean => (s.lessons?.[creatureId] ?? 0) >= battleNo;
export const markLessonSeen = (creatureId: number, battleNo: number) =>
  saveSeen((s) => (lessonSeen(s, creatureId, battleNo) ? s : { ...s, lessons: { ...s.lessons, [creatureId]: battleNo } }));
/** Forgets a creature's dismissed lessons and its nature step, so they open again (the dev pages' "reset"). */
export const forgetLessonSeen = (creatureId: number) =>
  saveSeen((s) => {
    const inLessons = !!s.lessons && creatureId in s.lessons;
    if (!inLessons && !natureStepSeen(s, creatureId) && !natureRefusalSeen(s, creatureId)) return s;
    const lessons = { ...s.lessons };
    delete lessons[creatureId];
    const others = (ids: number[] | undefined) => (ids ?? []).filter((id) => id !== creatureId);
    return { ...s, lessons, natureSteps: others(s.natureSteps), natureRefused: others(s.natureRefused) };
  });
export const useLessonSeen = (creatureId: number, battleNo: number): boolean => lessonSeen(useStore(seenStore), creatureId, battleNo);

/** The first game's nature step (right after the hatch, game/model/tutorial.ts) was closed for this creature. */
export const natureStepSeen = (s: Seen, creatureId: number): boolean => (s.natureSteps ?? []).includes(creatureId);
export const markNatureStepSeen = (creatureId: number) =>
  saveSeen((s) => (natureStepSeen(s, creatureId) ? s : { ...s, natureSteps: [...(s.natureSteps ?? []), creatureId].slice(-200) }));
export const useNatureStepSeen = (creatureId: number): boolean => natureStepSeen(useStore(seenStore), creatureId);
export const natureRefusalSeen = (s: Seen, creatureId: number): boolean => (s.natureRefused ?? []).includes(creatureId);
export const markNatureRefusalSeen = (creatureId: number) =>
  saveSeen((s) => (natureRefusalSeen(s, creatureId) ? s : { ...s, natureRefused: [...(s.natureRefused ?? []), creatureId].slice(-200) }));
export const useNatureRefusalSeen = (creatureId: number): boolean => natureRefusalSeen(useStore(seenStore), creatureId);

/**
 * Own battles this browser played to their end (or skipped to the end) in the Arena. Until then the player's own
 * screens keep that battle's result hidden (game/model/ownView.ts). Only the last few are kept: only the pending one matters.
 */
export const battleWatched = (s: Seen, battleId: number): boolean => !!battleId && (s.watched ?? []).includes(battleId);
export const markBattleWatched = (battleId: number) =>
  saveSeen((s) => (battleWatched(s, battleId) ? s : { ...s, watched: [...(s.watched ?? []), battleId].slice(-24) }));
export const useBattleWatched = (battleId: number): boolean => battleWatched(useStore(seenStore), battleId);

/** Creatures whose evolution scene this browser has shown to its end (or skipped): it does not play by itself again. */
export const evolutionSeen = (s: Seen, creatureId: number): boolean => (s.evolutions ?? []).includes(creatureId);
export const markEvolutionSeen = (creatureId: number) =>
  saveSeen((s) => (evolutionSeen(s, creatureId) ? s : { ...s, evolutions: [...(s.evolutions ?? []), creatureId].slice(-200) }));

/**
 * The village's "How it works" card is put away for good (game/model/howItWorks.ts): closed once, the full guide
 * opened, or a wallet of this browser has played. One flag for the browser, whatever the deployment.
 */
const HOW_CARD_KEY = "imago:how-it-works";
const readHowCardDone = () => {
  try {
    return globalThis.localStorage?.getItem(HOW_CARD_KEY) === "done";
  } catch {
    return false;
  }
};
export const howCardDoneStore = createStore<boolean>(readHowCardDone());
export const markHowCardDone = () => {
  if (howCardDoneStore.get()) return;
  try {
    globalThis.localStorage?.setItem(HOW_CARD_KEY, "done");
  } catch {
    /* storage blocked: it stays put away for this visit */
  }
  howCardDoneStore.set(true);
};

/** The after-battle panel points out the career notes for the first two battles only (game/model/battleReport.ts). */
export const useNotesHint = (battleId: number): boolean => notesHint(useStore(seenStore).notesHints ?? [], battleId).show;
export const markNotesHint = (battleId: number) =>
  saveSeen((s) => {
    const h = notesHint(s.notesHints ?? [], battleId);
    return h.shown.length === (s.notesHints ?? []).length ? s : { ...s, notesHints: h.shown };
  });
