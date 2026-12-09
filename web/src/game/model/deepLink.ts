// Deep links into replays.
// /watch?creature=<id>&battle=<n>&hold=<beat>: open that finished career, play its battle n (1-6) on the stage and,
// with `hold`, stop on that beat of the timeline. `career=<id>` is accepted as the older name of `creature`.
// /dev/arena?seed=<n>&hold=<beat>&...: the playground's controls (every select by its value) and "Hold at beat".
import { LIFESPAN } from "@imago/rules";
import type { Scenario } from "./sim";

export type WatchLink = { creature: number | null; battle: number | null; hold: number | null };

/** A whole number >= min (and <= max), or null. "", "abc", "1.5", "-1" -> null. */
function whole(raw: string | null, min: number, max = Number.MAX_SAFE_INTEGER): number | null {
  if (raw === null || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return n >= min && n <= max ? n : null;
}

export function parseWatchLink(params: URLSearchParams): WatchLink {
  const creature = whole(params.get("creature"), 1) ?? whole(params.get("career"), 1);
  const battle = creature === null ? null : whole(params.get("battle"), 1, LIFESPAN);
  const hold = battle === null ? null : whole(params.get("hold"), 0);
  return { creature, battle, hold };
}

export function watchHref(link: Partial<WatchLink>): string {
  const p = new URLSearchParams();
  if (link.creature) p.set("creature", String(link.creature));
  if (link.creature && link.battle) p.set("battle", String(link.battle));
  if (link.creature && link.battle && link.hold !== null && link.hold !== undefined) p.set("hold", String(link.hold));
  const q = p.toString();
  return q ? `/watch?${q}` : "/watch";
}

/** Allowed values of every /dev/arena select, by its query key (= the Scenario field). */
export const DEV_ARENA_CHOICES = {
  relation: ["any", "superior", "neutral", "weak"],
  speed: ["any", "me", "rival", "even"],
  surge: ["any", "yes", "no"],
  crit: ["any", "yes", "no"],
  end: ["any", "koRival1", "koRival2", "koRival3", "koMe1", "koMe2", "koMe3", "winPoints", "lossPoints", "tie"],
  attuned: ["any", "yes", "no"],
  arenaMine: ["any", "yes", "no"],
  evolution: ["none", "radiant", "plain", "scarred"],
  popped: ["none", "me", "rival"],
  rival: ["pool", "tutorial1", "tutorial2"],
} as const satisfies { [K in keyof Scenario]?: readonly Scenario[K][] };

export type Motion = "system" | "full" | "reduced";
export type DevArenaLink = { scenario: Partial<Scenario>; hold: number | undefined; motion: Motion | undefined };

/** Unknown keys and values outside the allowed lists are ignored, so a bad link falls back to the defaults. */
export function parseDevArenaLink(params: URLSearchParams): DevArenaLink {
  const scenario: Partial<Scenario> = {};
  const seed = whole(params.get("seed"), 1);
  if (seed !== null) scenario.seed = seed;
  for (const [key, allowed] of Object.entries(DEV_ARENA_CHOICES)) {
    const v = params.get(key);
    if (v !== null && (allowed as readonly string[]).includes(v)) (scenario as Record<string, string>)[key] = v;
  }
  const motion = params.get("motion");
  return {
    scenario,
    hold: whole(params.get("hold"), 0) ?? undefined,
    motion: motion === "system" || motion === "full" || motion === "reduced" ? motion : undefined,
  };
}
