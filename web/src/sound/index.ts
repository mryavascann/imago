// The game's sound: one import for the screens. See engine.ts (Web Audio), manifest.ts (assets/audio/sounds.json),
// events.ts (every event the game emits) and beats.ts (the battle).
import { useEffect, useRef } from "react";
import { playSound } from "./engine";

export { fadeStings, installSound, playError, playHover, playSound, routeChanged, setMusicHold, setMusicScene, soundReady, soundStarted, soundStartedAgo, warmSound } from "./engine";
export { isStartPress } from "./start";
export { setSoundSettings, soundSettings } from "./settings";

/** ui-open / ui-close when a panel (album, drawer, menu) opens or closes; nothing on mount. */
export function usePanelSound(open: boolean) {
  const prev = useRef(open);
  useEffect(() => {
    if (prev.current === open) return;
    prev.current = open;
    playSound(open ? "ui-open" : "ui-close");
  }, [open]);
}
