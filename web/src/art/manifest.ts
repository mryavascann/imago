// Art manifest (repo-root assets/manifest.json, served at /art/manifest.json), written by tools/art/prepare-art.mjs.
// In code a creature is identified by ELEMENT (0 Fire, 1 Grass, 2 Earth, 3 Water) and PATH (attack | endurance),
// or as the hatchling. Folder names, display names, frame counts, facing and stills come from the manifest only.
//
// Battle frames are drawn for the Plain look only: every look says which look's frames it plays (`frames`), and
// Radiant / Scarred currently fall back to "plain". The evolved look is shown as a still image (`still`).
import { ART_BASE } from "../config";

export type Element = 0 | 1 | 2 | 3;
export type CreaturePath = "attack" | "endurance";
export type Look = "plain" | "radiant" | "scarred";
export type Action = "idle" | "attack" | "hit";
/** Which way the drawing looks. "front" is never mirrored. */
export type Facing = "left" | "right" | "front";
/** Side of the battle screen: the own creature stands on the left and must face right, the rival the other way. */
export type Side = "left" | "right";

export type ActionSpec = { frames: number; frameMs: number; loop: boolean };
export type LookSpec = {
  /** Look folder whose battle frames this look plays. */
  frames: Look;
  /** Still image, relative to the art base. */
  still: string;
};
export type CreatureEntry = {
  displayName: string;
  element: Element | null;
  path: CreaturePath | null;
  facing: Facing;
  /** Frame counts of the frames that exist (in the folder named by `looks[look].frames`). */
  actions: Record<Action, ActionSpec>;
  /** Looks this creature has; the hatchling has `plain` only. */
  looks: Partial<Record<Look, LookSpec>>;
  /**
   * Back view (the own creature seen from behind on the battle screen), plain frames only, when drawn: only the
   * actions that exist are listed (`creatures/<name>/plain/back-<action>-<n>.png`). Missing: front frames are used.
   */
  back?: Partial<Record<Action, ActionSpec>>;
  /** Largest idle body per view (alpha >= 128), in frame px: height above the foot line and width. */
  idleSize?: Partial<Record<View, { height: number; width: number }>>;
};
/** Which drawings a creature shows: from the front (default) or from behind (the own creature in battle). */
export type View = "front" | "back";
export type ArtManifest = {
  version: number;
  /** Every creature image uses this box; the foot line is at `footY`, the horizontal anchor at `anchorX`. */
  frameSize: { width: number; height: number };
  anchorX: number;
  footY: number;
  hatchling: string;
  creatures: Record<string, CreatureEntry>;
  byElementPath: Record<string, Record<CreaturePath, string>>;
  arenas: Record<string, { name: string; displayName: string; file: string; width: number; height: number }>;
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

/** The look spec to use: the requested look, or plain when the creature does not have it (hatchling). */
function lookSpec(c: CreatureEntry & { name: string }, look: Look): LookSpec {
  const spec = c.looks[look] ?? c.looks.plain;
  if (!spec) throw new Error(`Creature ${c.name} has no plain look in the manifest`);
  return spec;
}

/** URLs of the battle frames of one action, in play order (numbered from 1). Looks without own frames play plain. */
export function framesFor(m: ArtManifest, ref: CreatureRef, look: Look, action: Action, base = ART_BASE): string[] {
  const c = creatureEntry(m, ref);
  const folder = lookSpec(c, look).frames;
  const spec = c.actions[action];
  return Array.from({ length: spec.frames }, (_, i) => `${base}/creatures/${c.name}/${folder}/${action}-${i + 1}.png`);
}

/**
 * Whether the creature has its whole back view (idle, hit and attack drawn from behind). All nine creatures have it;
 * a creature with only part of a back view plays its front frames, so it never turns around mid-battle.
 */
export function hasBack(m: ArtManifest, ref: CreatureRef): boolean {
  const b = creatureEntry(m, ref).back;
  return !!(b?.idle && b.hit && b.attack);
}

/**
 * Frames and timing of one action in one view. The back view plays the creature's back frames; a creature without a
 * complete back view plays its front frames (`view` in the result says which).
 */
export function actionFrames(
  m: ArtManifest,
  ref: CreatureRef,
  look: Look,
  action: Action,
  view: View = "front",
  base = ART_BASE,
): { urls: string[]; spec: ActionSpec; view: View } {
  const c = creatureEntry(m, ref);
  if (view === "back" && hasBack(m, ref)) {
    const spec = c.back![action]!;
    return { urls: Array.from({ length: spec.frames }, (_, i) => `${base}/creatures/${c.name}/plain/back-${action}-${i + 1}.png`), spec, view: "back" };
  }
  return { urls: framesFor(m, ref, look, action, base), spec: c.actions[action], view: "front" };
}

/** URL of the still image of a look (evolution result, card). Falls back to plain for the hatchling. */
export function stillFor(m: ArtManifest, ref: CreatureRef, look: Look, base = ART_BASE): string {
  return `${base}/${lookSpec(creatureEntry(m, ref), look).still}`;
}

/**
 * Facing of the drawings the manifest calls "front", read from the frames themselves (idle-1 and hit-1 of each
 * plain sheet): the hunchling's idle and hit frames are a three-quarter view turned RIGHT (its face sits on the right
 * half of the body; its attack frames face front), thornspring's head turns slightly right, embermoth's slightly
 * left. Fungolem is truly frontal and stays "front" (never mirrored). The same facing holds for all three actions, so
 * a creature never flips between its frames. The manifest's own "left" / "right" entries (magmaback, quartzram,
 * riptide left; geodillo, shellwhale right) match the drawings and are used as they are.
 */
export const FRONT_FACING: Readonly<Record<string, Facing>> = { hunchling: "right", thornspring: "right", embermoth: "left" };

export function facing(m: ArtManifest, ref: CreatureRef): Facing {
  const c = creatureEntry(m, ref);
  return c.facing === "front" ? (FRONT_FACING[c.name] ?? "front") : c.facing;
}

/**
 * Whether to mirror the drawing so it faces the middle of the battle screen from the given side. The same answer
 * holds for every action (idle, attack, hit): a creature never flips between its frames.
 */
export function mirrorFor(m: ArtManifest, ref: CreatureRef, side: Side): boolean {
  const f = facing(m, ref);
  return side === "left" ? f === "left" : f === "right";
}

export function arenaUrl(m: ArtManifest, element: Element, base = ART_BASE): string {
  const a = m.arenas[String(element)];
  if (!a) throw new Error(`No arena for element ${element}`);
  return `${base}/${a.file}`;
}

/** Every file the manifest references, relative to the art base (used by the asset test). */
export function referencedFiles(m: ArtManifest): string[] {
  const files = new Set<string>();
  for (const [name, c] of Object.entries(m.creatures)) {
    for (const spec of Object.values(c.looks)) {
      if (!spec) continue;
      files.add(spec.still);
      for (const [action, a] of Object.entries(c.actions))
        for (let f = 1; f <= a.frames; f++) files.add(`creatures/${name}/${spec.frames}/${action}-${f}.png`);
    }
    for (const [action, a] of Object.entries(c.back ?? {}))
      if (a) for (let f = 1; f <= a.frames; f++) files.add(`creatures/${name}/plain/back-${action}-${f}.png`);
  }
  for (const a of Object.values(m.arenas)) files.add(a.file);
  return [...files].sort();
}

let cached: Promise<ArtManifest> | null = null;
let loaded: ArtManifest | null = null;

export function loadManifest(): Promise<ArtManifest> {
  if (!cached) {
    cached = fetch(`${ART_BASE}/manifest.json`).then((r) => {
      if (!r.ok) throw new Error(`manifest.json: HTTP ${r.status}`);
      return r.json() as Promise<ArtManifest>;
    });
    cached.then(
      (m) => (loaded = m),
      () => (cached = null),
    );
  }
  return cached;
}

/** The manifest if it has already loaded (lets a re-mounted sprite draw its first frame at once, without a blank). */
export function peekManifest(): ArtManifest | null {
  return loaded;
}
