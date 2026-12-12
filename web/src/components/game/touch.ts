// A touch screen without a mouse (a phone or a tablet): matchMedia's "(hover: none) and (pointer: coarse)", followed live.
// `narrow`: only a phone-sized screen (at most 900 px wide, the shell's own phone width).
import { useEffect, useState } from "react";

const TOUCH = "(hover: none) and (pointer: coarse)";
const NARROW = `${TOUCH} and (max-width: 900px)`;

export function useTouchScreen(narrow = false): boolean {
  const q = narrow ? NARROW : TOUCH;
  const [on, setOn] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const sync = () => setOn(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [q]);
  return on;
}
