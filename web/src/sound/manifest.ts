// The sound manifest (assets/audio/sounds.json, written by tools/art/prepare-audio.mjs from the sound author's file):
// top-level `music`, `sting` and `sfx` objects keyed by event name. Pure: raw JSON in, a clean table out.
// Tolerant by design: unknown fields are ignored, a broken entry is dropped (with a note), an event that is not in the
// file is simply silent. Swapping a sound is a manifest + file change only, never a code change.

export type Bus = "music" | "effects";
export type Group = "music" | "sting" | "sfx";

export type MusicEntry = { files: string[]; volume: number; loop: boolean; scenes: string[] };
export type StingEntry = { files: string[]; volume: number; duck: boolean };
export type SfxEntry = { files: string[]; volume: number };

export type SoundManifest = {
  music: Record<string, MusicEntry>;
  sting: Record<string, StingEntry>;
  sfx: Record<string, SfxEntry>;
};

export const EMPTY_MANIFEST: SoundManifest = { music: {}, sting: {}, sfx: {} };

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);

/** The files of an entry: `files` (one is picked at random) or `file`. `alt` is never played. */
function filesOf(e: Raw): string[] {
  if (Array.isArray(e.files)) return e.files.filter((f): f is string => typeof f === "string" && f.length > 0);
  return typeof e.file === "string" && e.file ? [e.file] : [];
}

/** 0..1; anything else (missing, not a number) is the given default. */
function volumeOf(e: Raw, fallback: number): number {
  const v = e.volume;
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
}

export function parseManifest(raw: unknown, notes: string[] = []): SoundManifest {
  const out: SoundManifest = { music: {}, sting: {}, sfx: {} };
  if (!isObj(raw)) {
    notes.push("sounds.json is not an object");
    return out;
  }
  const group = (g: Group): [string, Raw][] => {
    const v = raw[g];
    if (v === undefined) return [];
    if (!isObj(v)) {
      notes.push(`"${g}" is not an object`);
      return [];
    }
    return Object.entries(v).filter((kv): kv is [string, Raw] => {
      if (isObj(kv[1])) return true;
      notes.push(`${g}.${kv[0]} is not an object`);
      return false;
    });
  };
  const withFiles = (g: Group, name: string, e: Raw): string[] | null => {
    const files = filesOf(e);
    if (files.length) return files;
    notes.push(`${g}.${name} has no file`);
    return null;
  };
  for (const [name, e] of group("music")) {
    const files = withFiles("music", name, e);
    if (!files) continue;
    const scenes = Array.isArray(e.scenes) ? e.scenes.filter((s): s is string => typeof s === "string") : [];
    out.music[name] = { files, volume: volumeOf(e, 0.35), loop: e.loop !== false, scenes };
  }
  for (const [name, e] of group("sting")) {
    const files = withFiles("sting", name, e);
    if (!files) continue;
    out.sting[name] = { files, volume: volumeOf(e, 0.7), duck: e.duck_music !== false };
  }
  for (const [name, e] of group("sfx")) {
    const files = withFiles("sfx", name, e);
    if (!files) continue;
    out.sfx[name] = { files, volume: volumeOf(e, 0.65) };
  }
  return out;
}

export type Resolved = { group: Group; bus: Bus; name: string; files: string[]; volume: number; duck: boolean };

/** Finds an event in any group (music, then sting, then sfx); null when the file has nothing for it (silent). */
export function resolveEvent(m: SoundManifest, name: string): Resolved | null {
  const mu = m.music[name];
  if (mu) return { group: "music", bus: "music", name, files: mu.files, volume: mu.volume, duck: false };
  const st = m.sting[name];
  if (st) return { group: "sting", bus: "effects", name, files: st.files, volume: st.volume, duck: st.duck };
  const fx = m.sfx[name];
  if (fx) return { group: "sfx", bus: "effects", name, files: fx.files, volume: fx.volume, duck: false };
  return null;
}

/** The first of several candidate events that the manifest has (e.g. sting-evolve-radiant, then sting-evolve). */
export function resolveFirst(m: SoundManifest, names: string[]): Resolved | null {
  for (const n of names) {
    const r = resolveEvent(m, n);
    if (r) return r;
  }
  return null;
}

/** One file of an entry: random among `files` (rnd in [0, 1)). */
export function pickFile(files: string[], rnd: number): string {
  return files[Math.min(files.length - 1, Math.max(0, Math.floor(rnd * files.length)))]!;
}

/** Every file the manifest plays (preload lists, the asset test). */
export function allFiles(m: SoundManifest, groups: Group[] = ["music", "sting", "sfx"]): string[] {
  const set = new Set<string>();
  for (const g of groups) for (const e of Object.values(m[g])) for (const f of e.files) set.add(f);
  return [...set].sort();
}
