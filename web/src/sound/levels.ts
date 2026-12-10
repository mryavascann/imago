// The player's sound settings and the level math. Pure (the store that keeps them is in settings.ts).
//
// The manifest's `volume` is the absolute level of a sound at the DEFAULT slider position, so a slider scales every
// sound of its bus by (level / default): gain = volume × level / default, never above 1.
import type { Bus } from "./manifest";

export type SoundSettings = {
  /** Sound at all (the header button). */
  on: boolean;
  /** Music on its own (the popover's music switch). */
  music: boolean;
  /** Slider positions, 0..1. */
  musicLevel: number;
  effectsLevel: number;
};

export const DEFAULT_LEVEL: Record<Bus, number> = { music: 0.35, effects: 0.7 };
export const DEFAULT_SETTINGS: SoundSettings = { on: true, music: true, musicLevel: DEFAULT_LEVEL.music, effectsLevel: DEFAULT_LEVEL.effects };

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Effective gain of one sound: its manifest volume scaled by its bus slider relative to the slider's default. */
export function effectiveGain(volume: number, bus: Bus, s: Pick<SoundSettings, "musicLevel" | "effectsLevel">): number {
  const level = bus === "music" ? s.musicLevel : s.effectsLevel;
  return clamp01(clamp01(volume) * (clamp01(level) / DEFAULT_LEVEL[bus]));
}

/** Settings from storage (any shape): unknown or broken values fall back to the defaults. */
export function parseSettings(raw: string | null): SoundSettings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof SoundSettings, unknown>>;
    const bool = (x: unknown, d: boolean) => (typeof x === "boolean" ? x : d);
    const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? clamp01(x) : d);
    return {
      on: bool(v.on, DEFAULT_SETTINGS.on),
      music: bool(v.music, DEFAULT_SETTINGS.music),
      musicLevel: num(v.musicLevel, DEFAULT_SETTINGS.musicLevel),
      effectsLevel: num(v.effectsLevel, DEFAULT_SETTINGS.effectsLevel),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Playback rate of a short effect: about ±4 % around `base` (rnd in [0, 1)), so repeats never sound identical. */
export function varied(base: number, rnd: number, spread = 0.04): number {
  return base * (1 + (rnd * 2 - 1) * spread);
}
