// Drawn UI parts (repo-root assets/ui/, served at /art/ui/), written by tools/art/prepare-ui.mjs with their geometry
// in assets/ui/ui.json. Everything drawn on the battle stage (plates, fills, plaque, hearts, hit effects, stickers)
// comes from here; code only places and times it. A part that is not in ui.json is simply not drawn (never replaced
// by a coded box), so new parts only need to be used, and missing ones show up in `missingParts`.
import { useEffect, useState } from "react";
import { ART_BASE } from "../config";

export type Rect = { x: number; y: number; width: number; height: number };
export type UiPart = {
  /** Relative to the art base (e.g. "ui/round-plaque.png"). */
  file: string;
  width: number;
  height: number;
  source?: { file: string; width: number; height: number };
  /** Recessed bar area of a plate, in the part's own pixels, including its dark outline. */
  slot?: Rect;
  /** Width of the rounded ends of a 3-slice fill, in the part's own pixels. */
  caps?: number;
  /** Text area of a plate (name tab), in the part's own pixels, when the drawing says where it is. */
  text?: Rect;
  /** The point the stage places (x, y in the part's own pixels): the tip of a shot, a runner's foot, a ground line. */
  anchor?: [number, number];
  [k: string]: unknown;
};
export type UiManifest = { version: number; parts: Record<string, UiPart> };

const frames = (name: string, n: number): readonly string[] => Array.from({ length: n }, (_, i) => `${name}-${i + 1}`);

/** The flying shot of each element (0 Fire, 1 Grass, 2 Earth: not drawn, 3 Water), four looping frames, flying right. */
export const BOLT_FX: readonly (readonly string[] | null)[] = [frames("fx-bolt-fire", 4), frames("fx-bolt-grass", 4), null, frames("fx-bolt-water", 4)];
/** Speed lines and dust behind a runner (played once: the lines jump from the last frame back to the first). */
export const DASH_FX = frames("fx-dash", 3);
/** The crack wave of a stomp: crack, spikes, rubble. */
export const QUAKE_FX = frames("fx-quake", 3);
/** The shock ring around the target of a crit. */
export const CRIT_RING_FX = frames("fx-crit-ring", 4);
/** The gold burst of a "Very effective" hit. */
export const EFFECTIVE_FX = frames("fx-effective", 3);
/** Every frame of the strike effects (all preloaded with the stage). */
export const STRIKE_FX: readonly string[] = [...BOLT_FX.flatMap((f) => f ?? []), ...DASH_FX, ...QUAKE_FX, ...CRIT_RING_FX, ...EFFECTIVE_FX];

/** The evolution scene (EvolutionReveal): the turning rays; loaded only when an evolution is coming. */
export const EVOLVE_RAYS = "fx-evolve-rays";
/** The ribbon's six looping frames: the part behind the creature, and (same number) the part in front of it. */
export const EVOLVE_RIBBON_FX = frames("fx-evolve-ribbon", 6);
export const EVOLVE_RIBBON_FRONT_FX = frames("fx-evolve-ribbon-front", 6);
export const EVOLVE_FLASH_FX = frames("fx-evolve-flash", 3);
/** Out of the flash: the burst (Radiant, Plain) or the cracks (Scarred). */
export const EVOLVE_BURST_FX = frames("fx-evolve-burst", 4);
export const EVOLVE_CRACK_FX = frames("fx-evolve-crack", 3);
/** Every part of the scene, the same set whatever the class. Not a stage part: the first screen never loads it. */
export const EVOLVE_FX: readonly string[] = [EVOLVE_RAYS, ...EVOLVE_RIBBON_FX, ...EVOLVE_RIBBON_FRONT_FX, ...EVOLVE_FLASH_FX, ...EVOLVE_BURST_FX, ...EVOLVE_CRACK_FX];

/** Parts the battle stage uses. */
export const STAGE_PARTS: readonly string[] = [
  "hp-plate-frame",
  "nameplate-narrow",
  "badge-training",
  "ground-shadow",
  "sticker-first",
  "sticker-final",
  "hp-fill-green",
  "hp-fill-yellow",
  "hp-fill-red",
  "hp-fill-ghost",
  "round-plaque",
  "heart-full",
  "heart-empty",
  "heart-cracked",
  "fx-hit-1",
  "fx-hit-2",
  "fx-hit-3",
  "fx-hit-4",
  "fx-fire",
  "fx-grass",
  "fx-earth",
  "fx-water",
  "sticker-crit",
  "sticker-surge",
  "sticker-attuned",
  "sticker-ko",
  "sticker-victory",
  "sticker-defeat",
  ...STRIKE_FX,
];

/** Element effects, by element index (0 Fire, 1 Grass, 2 Earth, 3 Water). */
export const ELEMENT_FX = ["fx-fire", "fx-grass", "fx-earth", "fx-water"] as const;

/** Element icons, by element index (0 Fire, 1 Grass, 2 Earth, 3 Water). */
export const ELEMENT_ICON = ["icon-element-fire", "icon-element-grass", "icon-element-earth", "icon-element-water"] as const;
/** Stat icons, by stat index (Power, Armor, Speed, HP). */
export const STAT_ICON = ["icon-stat-power", "icon-stat-armor", "icon-stat-speed", "icon-stat-health"] as const;

/** Parts the screens around the stage use (panels, buttons, header, icons, tags, cards, eggs, setup rail). */
export const SCREEN_PARTS = [
  "panel-frame",
  "button",
  "button-pressed",
  "button-disabled",
  "tag-pill",
  "tooltip",
  "lesson-card",
  "header-band",
  "icon-nav-nest",
  "icon-nav-notes",
  "icon-nav-watch",
  "icon-nav-help",
  "icon-wallet",
  "icon-lock-closed",
  "icon-lock-open",
  "icon-trophy",
  ...ELEMENT_ICON,
  ...STAT_ICON,
  "tag-encrypted",
  "stamp-radiant",
  "stamp-plain",
  "stamp-scarred",
  "stamp-popped",
  "band-admin",
  "seal-verified",
  "badge-pending",
  "card-frame-plain",
  "card-frame-radiant",
  "card-frame-scarred",
  "egg-1",
  "egg-2",
  "egg-3",
  "socket-rail",
  "point-token",
] as const;

type Slice = { top: number; right: number; bottom: number; left: number };

/**
 * The drawn skin of the page chrome as CSS: 9-slice panels, 3-slice buttons (normal, pressed, disabled), pills, the
 * tooltip, the lesson card and the header band, each from its part and the slice geometry in ui.json. A part that is
 * not in ui.json gets no rule (the plain CSS underneath shows instead); nothing drawn is imitated in code.
 * Edge widths are in CSS units chosen per element; the slice numbers come from the drawing.
 */
export function skinCss(ui: UiManifest, base = ART_BASE): string {
  const url = (n: string) => `url("${base}/${ui.parts[n]!.file}")`;
  const has = (n: string) => !!ui.parts[n];
  const slice = (n: string): Slice | null => (ui.parts[n]?.slice as Slice | undefined) ?? null;
  const caps = (n: string) => ui.parts[n]?.caps ?? Math.round((ui.parts[n]?.height ?? 0) / 2);
  const out: string[] = [];
  const rule = (sel: string, decl: string) => out.push(`${sel}{${decl}}`);
  /** 3-slice (caps only): the edge width scales with the element's height (`h` in em). */
  const pill = (n: string, h: number) => {
    const p = ui.parts[n]!;
    const w = Math.round(((h * caps(n)) / p.height) * 1000) / 1000;
    return `border-style:solid;border-color:transparent;border-width:0 ${w}em;border-image:${url(n)} 0 ${caps(n)} fill / 0 ${w}em stretch;background:none;border-radius:0;box-shadow:none;`;
  };
  /** 9-slice: drawn corners at `scale` of their size in the part. */
  const nine = (n: string, scale: number, fill = true) => {
    const s = slice(n)!;
    // --panel-scale shrinks the drawn edges on narrow screens (styles.css)
    const w = [s.top, s.right, s.bottom, s.left].map((v) => `calc(${Math.round(v * scale)}px * var(--panel-scale, 1))`).join(" ");
    return `border-style:solid;border-color:transparent;border-width:${w};border-image:${url(n)} ${s.top} ${s.right} ${s.bottom} ${s.left} ${fill ? "fill " : ""}/ ${w} stretch;background:none;border-radius:0;box-shadow:none;`;
  };
  if (has("panel-frame") && slice("panel-frame")) {
    rule(".skin .panel,.skin .card,.skin .notice,.skin .nature-guide,.skin .statusbar,.skin .creature-row,.skin .tutorial-intro,.skin .gate-banner,.skin .how-loop li,.skin .popped-seq", nine("panel-frame", 0.42));
    rule(".skin .panel.slim,.skin .notice,.skin .creature-row,.skin .statusbar,.skin .gate-banner,.skin .how-loop li", nine("panel-frame", 0.3));
  }
  if (has("button")) {
    rule(".skin button.primary,.skin a.button.primary,.skin .btn-gold", pill("button", 2.75));
    if (has("button-pressed")) rule(".skin button.primary:active:not(:disabled),.skin a.button.primary:active,.skin .btn-gold:active", `border-image-source:${url("button-pressed")};`);
    if (has("button-disabled")) rule(".skin button.primary:disabled,.skin .btn-gold:disabled", `border-image-source:${url("button-disabled")};`);
  }
  // the two-state pair (until toggle-on / toggle-off are drawn): drawn buttons, the chosen one pressed
  if (has("button")) {
    rule(".skin .toggle-btn", pill("button", 2.75));
    if (has("button-pressed")) rule(".skin .toggle-btn.chosen", `border-image-source:${url("button-pressed")};`);
    if (has("button-disabled")) rule(".skin .toggle-btn:disabled", `border-image-source:${url("button-disabled")};`);
  }
  if (has("tag-pill")) {
    rule(".skin button:not(.primary):not(.link):not(.term-word):not(.icon-btn):not(.token-btn):not(.toggle-btn),.skin a.button:not(.primary)", pill("tag-pill", 2.6));
    if (has("button-disabled")) rule(".skin button:not(.primary):not(.link):not(.term-word):not(.icon-btn):not(.token-btn):not(.toggle-btn):disabled", `border-image-source:${url("button-disabled")};`);
    rule(".skin .tag,.skin .guess-card,.skin .badge", pill("tag-pill", 1.9));
  }
  if (has("tooltip") && slice("tooltip")) rule(".skin .term-tip", nine("tooltip", 0.36));
  if (has("lesson-card") && slice("lesson-card")) rule(".skin .lesson-card", nine("lesson-card", 0.5));
  if (has("header-band") && slice("header-band")) {
    const s = slice("header-band")!;
    const h = ui.parts["header-band"]!.height;
    rule(
      ".skin .header",
      `border-style:solid;border-color:transparent;border-width:0 calc(var(--header-h) * ${s.right / h}) 0 calc(var(--header-h) * ${s.left / h});border-image:${url("header-band")} 0 ${s.right} 0 ${s.left} fill / 0 calc(var(--header-h) * ${s.right / h}) 0 calc(var(--header-h) * ${s.left / h}) stretch;background:none;`,
    );
  }
  // planned parts (being drawn): they take over as soon as they are in ui.json, with no code change
  const strip = (n: string) => `background:${url(n)} center / 100% 100% no-repeat;`;
  // a 3-slice strip with its own left and right caps, `h` = the element's height in px (the caps scale with it)
  const strip3 = (n: string, h: number, right: number) => {
    const p = ui.parts[n]!;
    const left = p.caps ?? Math.round(p.height / 2);
    const lw = Math.round((h * left) / p.height);
    const rw = Math.round((h * right) / p.height);
    return `border-style:solid;border-color:transparent;border-width:0 ${rw}px 0 ${lw}px;border-image:${url(n)} 0 ${right} 0 ${left} fill / 0 ${rw}px 0 ${lw}px stretch;background:none;border-radius:0;`;
  };
  // the log row: the drawn icon socket is the left cap; the row's icon sits in it (styles.css pulls it there)
  if (has("log-row")) rule(".skin .log-row:not(.log-round)", `${strip3("log-row", 42, 36)}min-height:42px;padding:0 0.3rem;`);
  if (has("log-row")) rule(".skin .log-row:not(.log-round) .log-icon", "margin-left:-38px;margin-right:10px;width:30px;height:30px;flex-basis:30px;");
  if (has("table-row")) rule(".skin table.kv.rows tbody tr", strip("table-row"));
  if (has("table-header")) rule(".skin table.kv.rows thead tr", strip("table-header"));
  if (has("highlight-ring")) {
    const p = ui.parts["highlight-ring"]!;
    const sl = (p.slice as Slice | undefined) ?? { top: Math.round(p.height / 4), right: Math.round(p.width / 4), bottom: Math.round(p.height / 4), left: Math.round(p.width / 4) };
    // the glowing drawn frame around the control, over it (its inside is transparent), instead of the coded outline
    rule(".skin .tutorial-highlight.on", "outline:none;animation:none;");
    rule(
      ".skin .tutorial-highlight.on::after",
      `content:"";position:absolute;inset:-16px;z-index:1;pointer-events:none;border-style:solid;border-color:transparent;border-width:30px;border-image:${url("highlight-ring")} ${sl.top} ${sl.right} ${sl.bottom} ${sl.left} / 30px stretch;`,
    );
  }
  return out.join("\n");
}

/** Parts of the second delivery (log, steps, rows, toggle, ring, hatchling frame...); each has a fallback if missing. */
export const PLANNED_PARTS = [
  "sticker-rival-first",
  "toggle-on",
  "toggle-off",
  "steps-strip",
  "step-dot-done",
  "step-dot-active",
  "step-dot-todo",
  "highlight-ring",
  "card-frame-hatchling",
  "badge-wrong-network",
  "log-row",
  "icon-log-hit",
  "icon-log-taken",
  "icon-log-crit",
  "icon-log-surge",
  "icon-log-first",
  "icon-log-faint",
  "icon-log-attuned",
  "icon-log-effective",
  "table-row",
  "table-header",
  "mark-verified",
  "mark-pending",
] as const;

export function uiPart(ui: UiManifest | null, name: string): UiPart | null {
  return ui?.parts[name] ?? null;
}

export function uiUrl(ui: UiManifest | null, name: string, base = ART_BASE): string | null {
  const p = uiPart(ui, name);
  return p ? `${base}/${p.file}` : null;
}

/** Stage parts the manifest does not have (drawn art still to come). */
export function missingParts(ui: UiManifest, names: readonly string[] = STAGE_PARTS): string[] {
  return names.filter((n) => !ui.parts[n]);
}

/** Every file ui.json references, relative to the art base (used by the asset test). */
export function referencedUiFiles(ui: UiManifest): string[] {
  return Object.values(ui.parts)
    .map((p) => p.file)
    .sort();
}

let cached: Promise<UiManifest> | null = null;
let loaded: UiManifest | null = null;

export function loadUi(): Promise<UiManifest> {
  if (!cached) {
    cached = fetch(`${ART_BASE}/ui/ui.json`).then((r) => {
      if (!r.ok) throw new Error(`ui.json: HTTP ${r.status}`);
      return r.json() as Promise<UiManifest>;
    });
    cached.then(
      (m) => (loaded = m),
      () => (cached = null),
    );
  }
  return cached;
}

/** The UI parts manifest (null until loaded, or when it cannot be read: the stage then draws no UI parts). */
export function useUi(): UiManifest | null {
  const [ui, setUi] = useState<UiManifest | null>(loaded);
  useEffect(() => {
    if (ui) return;
    let live = true;
    loadUi().then(
      (m) => live && setUi(m),
      () => undefined,
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ui;
}
