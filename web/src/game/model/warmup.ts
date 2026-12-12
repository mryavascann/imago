// The warm-up before a battle: from the seal until the decrypted battle can play, both creatures stand in the arena
// and spar without contact. It is one fixed loop, the same for every battle: it reads nothing hidden (no setup, no
// Speed, no result), so it can tell nothing. Its second half is its first with the sides swapped, so neither side
// always moves first. Only idle frames and a feint's attack frames play; no hit frames, no numbers, no HP change.
import type { EvolutionClass } from "@imago/rules";
import { actionFrames, type ArtManifest, type CreatureRef, type Look, type View } from "../../art/manifest";
import { artOf } from "./career";

/** How a creature moves in one beat (CSS motion on its frame box; see warmup.css). */
export type WarmMove = "rest" | "step" | "feint" | "hop" | "sway" | "bump";
export type WarmSide = { move: WarmMove; attack: boolean };
export type WarmBeat = { ms: number; me: WarmSide; rival: WarmSide };

const rest: WarmSide = { move: "rest", attack: false };
const step: WarmSide = { move: "step", attack: false };
const feint: WarmSide = { move: "feint", attack: true };
const hop: WarmSide = { move: "hop", attack: false };
const sway: WarmSide = { move: "sway", attack: false };
const bump: WarmSide = { move: "bump", attack: false };

const HALF: WarmBeat[] = [
  { ms: 1300, me: rest, rival: rest },
  { ms: 800, me: step, rival: step },
  { ms: 900, me: feint, rival: hop },
  { ms: 700, me: rest, rival: rest },
  { ms: 1000, me: sway, rival: sway },
  { ms: 600, me: bump, rival: bump },
  { ms: 800, me: hop, rival: hop },
];

/** One loop of the warm-up: HALF, then HALF with the sides swapped. */
export const WARMUP_LOOP: readonly WarmBeat[] = [...HALF, ...HALF.map((b) => ({ ...b, me: b.rival, rival: b.me }))];
export const WARMUP_LOOP_MS = WARMUP_LOOP.reduce((a, b) => a + b.ms, 0);

/** The beat shown `elapsedMs` after the warm-up began, the loop count, and how long that beat still lasts. */
export function warmupAt(elapsedMs: number): { index: number; cycle: number; beat: WarmBeat; left: number } {
  const t = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const cycle = Math.floor(t / WARMUP_LOOP_MS);
  let at = t - cycle * WARMUP_LOOP_MS;
  for (let index = 0; index < WARMUP_LOOP.length; index++) {
    const beat = WARMUP_LOOP[index]!;
    if (at < beat.ms) return { index, cycle, beat, left: beat.ms - at };
    at -= beat.ms;
  }
  return { index: 0, cycle: cycle + 1, beat: WARMUP_LOOP[0]!, left: WARMUP_LOOP[0]!.ms };
}

/** The drawn action a side plays in a beat: a feint plays the attack frames, every other move the idle loop. */
export const warmAction = (s: WarmSide): "idle" | "attack" => (s.attack ? "attack" : "idle");

/** Which drawings a side shows (as on the battle stage): the own creature from behind, the rival from the front. */
export const warmView = (who: "me" | "rival"): View => (who === "me" ? "back" : "front");

/**
 * Every frame the warm-up can show for one side: the frames of each action its beats play, in its view. They are all
 * loaded (and decoded) before the loop reaches them, so a feint never starts on a frame that is still on its way.
 */
export function warmFrames(m: ArtManifest, ref: CreatureRef, who: "me" | "rival"): string[] {
  const actions = new Set(WARMUP_LOOP.map((b) => warmAction(b[who])));
  return [...actions].flatMap((a) => actionFrames(m, ref, "plain", a, warmView(who)).urls);
}

/** Who stands in the warm-up: public art only. */
export type WarmFighter = { id: number; ref: CreatureRef; look: Look; training?: boolean };
export type WarmScene = { arena: number; me: WarmFighter; rival: WarmFighter };

type Evo = { id: number; evolvedAt: number; evoClass: EvolutionClass; element: number; guessAffinity: number };
const HATCHLING = { ref: { kind: "hatchling" } as CreatureRef, look: "plain" as Look };

/**
 * The two creatures of a known battle as the warm-up shows them: an evolution that took effect in an EARLIER battle
 * shows; one carried by this battle stays hidden until its reveal (the hunchling warms up).
 */
export function warmScene(x: {
  c: Evo;
  d: Evo;
  battleNo: number;
  evolved: boolean;
  defenderEvolved: boolean;
  role: "challenger" | "defender" | "spectator";
  arena?: number;
  training?: boolean;
}): WarmScene {
  const cArt = x.c.evoClass !== "none" && x.c.evolvedAt > 0 && x.c.evolvedAt < x.battleNo ? artOf(x.c) : HATCHLING;
  const dArt = x.defenderEvolved && x.d.evoClass !== "none" ? artOf(x.d) : HATCHLING;
  const challenger: WarmFighter = { id: x.c.id, ...cArt };
  const defender: WarmFighter = { id: x.d.id, ...dArt, training: x.training };
  return x.role === "defender" ? { arena: x.arena ?? 1, me: defender, rival: challenger } : { arena: x.arena ?? 1, me: challenger, rival: defender };
}
