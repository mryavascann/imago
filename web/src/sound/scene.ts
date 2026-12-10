// Which music plays: the app's scene (game/model/scene.ts) mapped to the manifest's scene names, then to the music
// entry that lists that scene. Pure.
import type { SceneId } from "../game/model/scene";
import type { SoundManifest } from "./manifest";

/** The manifest's scene names. */
export type MusicScene = "village" | "nest" | "hall" | "notes" | "battle" | "lab";

/** "keep": this scene does not choose; whatever plays goes on (dev pages, the not-found page). */
export function musicSceneFor(id: SceneId): MusicScene | "keep" {
  switch (id) {
    case "village":
    case "nest":
    case "hall":
    case "notes":
    case "lab":
      return id;
    case "setup":
    case "arena":
      return "battle";
    // the card and How to play belong to the village's mood
    case "card":
    case "help":
      return "village";
    // the ranked season is a standings board, like the Hall
    case "ranked":
      return "hall";
    case "dev":
    case "missing":
      return "keep";
  }
}

/** The music event for a manifest scene: the first entry (by name) whose `scenes` list it. Null: no music there. */
export function trackFor(m: SoundManifest, scene: MusicScene): string | null {
  for (const name of Object.keys(m.music).sort()) if (m.music[name]!.scenes.includes(scene)) return name;
  return null;
}

/**
 * What the music should do when the app enters `id`: the track to play (may be the one already playing: then
 * nothing restarts), null for silence, or "keep".
 */
export function musicFor(m: SoundManifest, id: SceneId): string | null | "keep" {
  const s = musicSceneFor(id);
  return s === "keep" ? "keep" : trackFor(m, s);
}

/**
 * The track that should be playing now: the scene's (`wanted`), unless the sound or the music is off, or the music is
 * held (the entry screen is up: its clip has its own sound, and the village music starts when the player enters).
 */
export function musicTarget({ on, music, held, wanted }: { on: boolean; music: boolean; held: boolean; wanted: string | null }): string | null {
  return on && music && !held ? wanted : null;
}

/** The music events the game knows (the manifest decides which scenes each plays in). */
export const MUSIC_EVENTS = ["music-village", "music-battle", "music-lab"] as const;
