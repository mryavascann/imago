// Reduced motion as a React value: the system setting (prefers-reduced-motion) or the game's own motion toggle
// (header), whichever asks for less. CSS reads the same answer from the `rm` class on <html> (set by the shell).
import { useEffect, useState } from "react";
import { createStore, useStore } from "../../lib/store";

const QUERY = "(prefers-reduced-motion: reduce)";
const KEY = "imago:motion";

/** The player's own choice: true = reduced motion, whatever the system says. */
export const motionToggle = createStore<boolean>(typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "reduced");

export function setReducedMotion(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, "reduced");
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
  motionToggle.set(on);
}

export function useSystemReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(QUERY);
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

export function usePrefersReducedMotion(): boolean {
  const system = useSystemReducedMotion();
  const own = useStore(motionToggle);
  return system || own;
}
