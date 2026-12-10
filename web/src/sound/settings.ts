// The player's sound settings, kept in localStorage (`imago:sound`), independent of the reduced-motion setting.
import { createStore } from "../lib/store";
import { parseSettings, type SoundSettings } from "./levels";

const KEY = "imago:sound";

function load(): SoundSettings {
  try {
    return parseSettings(typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null);
  } catch {
    return parseSettings(null);
  }
}

export const soundSettings = createStore<SoundSettings>(load());

export function setSoundSettings(patch: Partial<SoundSettings>) {
  const next = { ...soundSettings.get(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
  soundSettings.set(next);
}
