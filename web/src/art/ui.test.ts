import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ELEMENT_FX, ELEMENT_ICON, missingParts, PLANNED_PARTS, referencedUiFiles, SCREEN_PARTS, skinCss, STAGE_PARTS, STAT_ICON, uiPart, uiUrl, type UiManifest } from "./ui";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));
const ui = JSON.parse(readFileSync(`${ASSETS}ui/ui.json`, "utf8")) as UiManifest;

describe("drawn UI parts", () => {
  it("has every part the battle stage uses", () => {
    expect(missingParts(ui)).toEqual([]);
    for (const name of ELEMENT_FX) expect(STAGE_PARTS).toContain(name);
  });

  it("has every part the screens around the stage use", () => {
    expect(missingParts(ui, SCREEN_PARTS)).toEqual([]);
    expect(ELEMENT_ICON).toHaveLength(4);
    expect(STAT_ICON).toHaveLength(4);
  });

  it("has every part of the second delivery, with its geometry, and the skin uses them", () => {
    expect(missingParts(ui, PLANNED_PARTS)).toEqual([]);
    expect(uiPart(ui, "steps-strip")!.sockets as unknown[]).toHaveLength(5);
    expect(uiPart(ui, "log-row")!.caps).toBe(104);
    expect(uiPart(ui, "card-frame-hatchling")!.window).toBeDefined();
    const css = skinCss(ui, "");
    expect(css).toContain('url("/ui/log-row.png") 0 36 0 104 fill');
    expect(css).toContain('url("/ui/highlight-ring.png") 90 90 90 90');
    expect(css).toContain('url("/ui/table-row.png")');
  });

  it("keeps the 9-slice and 3-slice geometry inside each drawing, and the eight sockets of the rail", () => {
    for (const [name, p] of Object.entries(ui.parts)) {
      const s = p.slice as { top: number; right: number; bottom: number; left: number } | undefined;
      if (s) {
        expect(s.left + s.right, name).toBeLessThan(p.width);
        expect(s.top + s.bottom, name).toBeLessThan(p.height);
      }
      if (p.caps !== undefined) expect(p.caps * 2, name).toBeLessThan(p.width);
    }
    for (const n of ["panel-frame", "tooltip", "lesson-card", "header-band"]) expect(uiPart(ui, n)!.slice, n).toBeDefined();
    for (const n of ["button", "button-pressed", "button-disabled", "tag-pill"]) expect(uiPart(ui, n)!.caps, n).toBeGreaterThan(0);
    const sockets = uiPart(ui, "socket-rail")!.sockets as [number, number][];
    expect(sockets).toHaveLength(8);
    for (const [x, y] of sockets) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(uiPart(ui, "socket-rail")!.width);
      expect(y).toBeLessThan(uiPart(ui, "socket-rail")!.height);
    }
  });

  it("writes the drawn skin from ui.json only, and nothing for a part that is not drawn", () => {
    const css = skinCss(ui, "");
    expect(css).toContain('url("/ui/panel-frame.png") 64 64 64 64 fill');
    expect(css).toContain('url("/ui/button-pressed.png")');
    expect(css).toContain('url("/ui/tooltip.png")');
    const without = { ...ui, parts: Object.fromEntries(Object.entries(ui.parts).filter(([k]) => k !== "panel-frame" && k !== "button")) };
    const css2 = skinCss(without, "");
    expect(css2).not.toContain("panel-frame");
    expect(css2).not.toContain("button.primary{");
  });

  it("every file ui.json references exists, and every image in assets/ui is listed", () => {
    const files = referencedUiFiles(ui);
    expect(files.filter((f) => !existsSync(ASSETS + f))).toEqual([]);
    const onDisk = readdirSync(`${ASSETS}ui`).filter((f) => /\.(png|webp)$/.test(f));
    expect(onDisk.map((f) => `ui/${f}`).sort()).toEqual(files);
    // raw sheets never enter the repo
    expect(onDisk.filter((f) => f.includes("-sheet"))).toEqual([]);
  });

  it("keeps the slot geometry of the plates inside the image, and the caps of the fills", () => {
    for (const name of ["hp-plate-frame"]) {
      const p = uiPart(ui, name)!;
      expect(p.slot, name).toBeDefined();
      const s = p.slot!;
      expect(s.x).toBeGreaterThan(0);
      expect(s.y).toBeGreaterThan(0);
      expect(s.x + s.width).toBeLessThanOrEqual(p.width);
      expect(s.y + s.height).toBeLessThanOrEqual(p.height);
    }
    for (const c of ["green", "yellow", "red", "ghost"]) {
      const p = uiPart(ui, `hp-fill-${c}`)!;
      expect(p.caps, c).toBeGreaterThan(0);
      expect(p.caps! * 2).toBeLessThan(p.width);
    }
  });

  // third round: the village (six buildings with hover halos as WebP, 1.1 MB; egg sequence, effect frames, icons) and its
  // four painted scenes (assets/scenes, WebP, 1.1 MB) raised the budget from 3 / 14.5 MB
  it("stays within the size budget (about 4.5 MB for assets/ui, about 17 MB for all of assets)", () => {
    const total = readdirSync(`${ASSETS}ui`).reduce((t, f) => t + statSync(`${ASSETS}ui/${f}`).size, 0);
    expect(total).toBeLessThan(4_500_000);
    const walk = (d: string): number => readdirSync(d).reduce((t, f) => t + (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : statSync(`${d}/${f}`).size), 0);
    expect(walk(ASSETS.replace(/[\/]$/, ""))).toBeLessThan(17_000_000);
  });

  it("builds URLs and returns null for a part that is not drawn yet", () => {
    expect(uiUrl(ui, "round-plaque", "")).toBe("/ui/round-plaque.png");
    expect(uiUrl(ui, "no-such-part", "")).toBeNull();
  });
});
