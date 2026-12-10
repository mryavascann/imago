// UI sounds that come from interactions rather than from game moments. Pure.
//
// ONE delegated listener gives every control its click (there is no shared button component). A more specific sound
// started by the same interaction (a token, a switch, back, a panel opening) REPLACES the click: the click waits a
// moment (`ClickGate`) and is dropped when anything specific sounds first.
import type { SceneId } from "../game/model/scene";

/** What the listener needs to know about the clicked control (taken from the DOM). */
export type ClickTarget = {
  tag: string;
  classes: string[];
  role: string | null;
  type: string | null;
  disabled: boolean;
  /** `href` attribute of a link. */
  href: string | null;
  /** `target` attribute of a link. */
  target: string | null;
};

/**
 * "click": the generic click; "route": an in-app link (the page change picks the sound: back, open, or a click);
 * null: no sound (plain text links, sliders, disabled controls).
 */
export function clickKind(t: ClickTarget): "click" | "route" | null {
  if (t.disabled) return null;
  const tag = t.tag.toLowerCase();
  if (tag === "a") {
    if (t.href && t.href.startsWith("/") && !t.href.startsWith("//") && (!t.target || t.target === "_self")) return "route";
    return t.classes.includes("button") || t.classes.includes("icon-btn") ? "click" : null;
  }
  if (tag === "button") return t.role === "slider" ? null : "click";
  if (t.role === "switch") return "click";
  if (tag === "input") return t.type === "checkbox" || t.type === "radio" ? "click" : null;
  if (tag === "select") return "click";
  return null;
}

/** CSS selector of the controls the delegated listener looks for (closest ancestor of the event target). */
export const CLICK_SELECTOR = 'button, a[href], [role="switch"], input[type="checkbox"], input[type="radio"], select';

/** How long a generic click waits for a specific sound; in-app links wait for the page change. */
export const CLICK_WAIT_MS = 0;
export const ROUTE_WAIT_MS = 150;

/** The generic click, held back for a moment so a specific sound of the same interaction can replace it. */
export class ClickGate {
  private pending: { token: number } | null = null;
  private next = 1;
  constructor(
    private readonly play: () => void,
    private readonly defer: (fn: () => void, ms: number) => void,
  ) {}
  /** A control was clicked: the click sounds after `ms`, unless claimed. */
  click(ms = CLICK_WAIT_MS) {
    const p = { token: this.next++ };
    this.pending = p;
    this.defer(() => {
      if (this.pending !== p) return;
      this.pending = null;
      this.play();
    }, ms);
  }
  /** A specific sound for the same interaction: the waiting click is dropped. Returns whether one was waiting. */
  claim(): boolean {
    const had = this.pending !== null;
    this.pending = null;
    return had;
  }
  get waiting(): boolean {
    return this.pending !== null;
  }
}

/** The sound of a page change made by the player: back to the village, into a place, or a step inside one. */
export function routeSound(from: SceneId, to: SceneId): "ui-back" | "ui-open" | "ui-click" {
  if (to === "village" && from !== "village") return "ui-back";
  if (to !== from) return "ui-open";
  return "ui-click";
}

/**
 * The parchment sheet (components/game/Parchment.tsx): its own paper sounds once the sound author adds them to
 * sounds.json, the panel sounds until then (playSound plays the first one the manifest has).
 */
export const PAPER_OPEN = ["paper-open", "ui-open"] as const;
export const PAPER_CLOSE = ["paper-close", "ui-back"] as const;

/**
 * The press that enters the village from the entry screen (components/game/EntryScreen.tsx): its own jingle once the
 * sound author adds `sting-enter` to sounds.json, the panel-open sound until then.
 */
export const ENTER_SOUND = ["sting-enter", "ui-open"] as const;

/** Sounds that never replace a click (they are not "the" sound of an interaction). */
export const DOES_NOT_CLAIM = new Set(["ui-hover", "ui-click"]);
