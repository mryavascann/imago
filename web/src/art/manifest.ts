// Art manifest (repo-root assets/manifest.json, served at /art/manifest.json).
// In code a creature is identified by ELEMENT (0 Fire, 1 Grass, 2 Earth, 3 Water) and PATH (attack | endurance),
// or as the hatchling. Folder names, display names and frame counts come from the manifest only.
import { ART_BASE } from "../config";

export type Element = 0 | 1 | 2 | 3;
export type CreaturePath = "attack" | "endurance";
export type Look = "plain" | "radiant" | "scarred";
export type Action = "idle" | "attack" | "hit";

export type ActionSpec = { frames: number; fps: number; loop: boolean };
export type CreatureEntry = {
  displayName: string;
  element: Element | null;
  path: CreaturePath | null;
  looks: Look[];
  actions: Record<Action, ActionSpec>;
};
export type ArtManifest = {
  version: number;
  placeholder?: boolean;
  frameSize: { width: number; height: number };
  hatchling: string;
  creatures: Record<string, CreatureEntry>;
  byElementPath: Record<string, Record<CreaturePath, string>>;
  arenas: Record<string, { name: string; displayName: string; file: string }>;
};

export type CreatureRef = { kind: "hatchling" } | { kind: "creature"; element: Element; path: CreaturePath };

/** Folder name of a creature. */
export function creatureName(m: ArtManifest, ref: CreatureRef): string {
  if (ref.kind === "hatchling") return m.hatchling;
  const name = m.byElementPath[String(ref.element)]?.[ref.path];
  if (!name) throw new Error(`No creature for element ${ref.element} / ${ref.path} in the manifest`);
  return name;
}

export function creatureEntry(m: ArtManifest, ref: CreatureRef): CreatureEntry & { name: string } {
  const name = creatureName(m, ref);
  const entry = m.creatures[name];
  if (!entry) throw new Error(`Creature ${name} missing from the manifest`);
  return { ...entry, name };
}

/** URLs of the frames of one action, in play order (frames are numbered from 1). Falls back to the first look. */
export function frameUrls(m: ArtManifest, ref: CreatureRef, look: Look, action: Action, base = ART_BASE): string[] {
  const c = creatureEntry(m, ref);
  const useLook = c.looks.includes(look) ? look : c.looks[0]!;
  const spec = c.actions[action];
  return Array.from({ length: spec.frames }, (_, i) => `${base}/creatures/${c.name}/${useLook}/${action}-${i + 1}.png`);
}

export function arenaUrl(m: ArtManifest, element: Element, base = ART_BASE): string {
  const a = m.arenas[String(element)];
  if (!a) throw new Error(`No arena for element ${element}`);
  return `${base}/${a.file}`;
}

let cached: Promise<ArtManifest> | null = null;

export function loadManifest(): Promise<ArtManifest> {
  if (!cached) {
    cached = fetch(`${ART_BASE}/manifest.json`).then((r) => {
      if (!r.ok) throw new Error(`manifest.json: HTTP ${r.status}`);
      return r.json() as Promise<ArtManifest>;
    });
    cached.catch(() => (cached = null));
  }
  return cached;
}
