// Browsers hold all sound until the player's first press on the page. Until then the sound is "on" in the settings
// but nothing is heard: the header button shows that it is waiting, and a press on it starts the sound instead of
// switching it off.

/** The click of the press that started the sound follows its pointerdown within this time. */
export const START_PRESS_MS = 700;

/**
 * True when a press on the sound button should start the sound and leave the setting alone: the sound is on, and it
 * has not started yet (`startedAgoMs` null) or it started with this very press.
 */
export function isStartPress(on: boolean, startedAgoMs: number | null): boolean {
  return on && (startedAgoMs === null || startedAgoMs < START_PRESS_MS);
}
