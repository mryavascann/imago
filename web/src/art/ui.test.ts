import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BOLT_FX, ELEMENT_FX, ELEMENT_ICON, EVOLVE_FX, EVOLVE_RIBBON_FRONT_FX, EVOLVE_RIBBON_FX, missingParts, PLANNED_PARTS, referencedUiFiles, SCREEN_PARTS, skinCss, STAGE_PARTS, STAT_ICON, STRIKE_FX, uiPart, uiUrl, type UiManifest } from "./ui";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));
const ui = JSON.parse(readFileSync(`${ASSETS}ui/ui.json`, "utf8")) as UiManifest;

describe("drawn UI parts", () => {
  it("has every part the battle stage uses", () => {
    expect(missingParts(ui)).toEqual([]);
    for (const name of ELEMENT_FX) expect(STAGE_PARTS).toContain(name);
  });

  it("has every frame of the strike effects, preloaded with the stage, with the point the stage places", () => {
    expect(STRIKE_FX).toHaveLength(4 * 3 + 3 + 3 + 4 + 3);
    expect(missingParts(ui, STRIKE_FX)).toEqual([]);
    for (const name of STRIKE_FX) expect(STAGE_PARTS).toContain(name);
    expect(BOLT_FX[2]).toBeNull(); // no earth bolt is drawn
    for (const name of STRIKE_FX) {
      const p = uiPart(ui, name)!;
      if (/ring|effective/.test(name)) {
        expect(p.anchor, name).toBeUndefined(); // placed by the centre
        expect(p.width).toBe(p.height);
        continue;
      }
      expect(p.width, name).toBe(2 * p.height);
      const [x, y] = p.anchor!;
      expect(x, name).toBeGreaterThan(0);
      expect(x, name).toBeLessThanOrEqual(p.width);
      expect(y, name).toBeGreaterThan(0);
      expect(y, name).toBeLessThanOrEqual(p.height);
    }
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

  it("has every part of the evolution scene, outside the stage parts, the ribbon's two layers on one canvas", () => {
    expect(EVOLVE_FX).toHaveLength(1 + 6 + 6 + 3 + 4 + 3);
    expect(missingParts(ui, EVOLVE_FX)).toEqual([]);
    // loaded only when an evolution is coming: neither the stage nor the screens preload them
    for (const name of EVOLVE_FX) expect([...STAGE_PARTS, ...SCREEN_PARTS] as string[]).not.toContain(name);
    EVOLVE_RIBBON_FX.forEach((name, i) => {
      const back = uiPart(ui, name)!;
      const front = uiPart(ui, EVOLVE_RIBBON_FRONT_FX[i]!)!;
      expect([front.width, front.height, front.anchor], name).toEqual([back.width, back.height, back.anchor]);
      expect(back.anchor, name).toEqual([back.width / 2, back.height]);
    });
    for (const name of EVOLVE_FX.filter((n) => !n.includes("ribbon"))) expect(uiPart(ui, name)!.width, name).toBe(uiPart(ui, name)!.height);
    const bytes = EVOLVE_FX.reduce((t, n) => t + statSync(`${ASSETS}${uiPart(ui, n)!.file}`).size, 0);
    expect(bytes).toBeLessThan(1_000_000);
  });

  // third round: the village (six buildings with hover halos as WebP, 1.1 MB; egg sequence, effect frames, icons) and its
  // four painted scenes (assets/scenes, WebP, 1.1 MB) raised the budget from 3 / 14.5 MB
  // fourth round: lettered signs, the ribbon, album / plus / minus / motion icons and the notification dot (+0.26 MB)
  // raised assets/ui from 4.5 MB; the Nest scene (landscape + portrait WebP, 0.52 MB) raised all of assets from 17 MB
  // the sounds (assets/audio) have their own budget (src/sound/sound.test.ts): this one counts the images
  // the entry screen's clip (assets/intro) has its own budget too (below)
  // fifth round: the ticket and coin icons of the ranked season screen and the open Ranked gate (+ hover, WebP) raised
  // assets/ui from 4.8 MB (it was at 4.78 MB; 4.97 MB after)
  // sixth round: the strike effects (shots, speed lines, crack wave, crit ring, gold burst: 25 frames, +0.27 MB)
  // seventh round: the evolution scene (rays, ribbon, flash, burst, cracks: 23 drawings, +816 KB with their ui.json entries), loaded only with a scene
  it("stays within the size budget (about 6.1 MB for assets/ui, about 18.9 MB for all of assets but the sounds and the intro)", () => {
    const total = readdirSync(`${ASSETS}ui`).reduce((t, f) => t + statSync(`${ASSETS}ui/${f}`).size, 0);
    expect(total).toBeLessThan(6_116_000);
    const root = ASSETS.replace(/[\\/]$/, "");
    const walk = (d: string): number =>
      readdirSync(d).reduce((t, f) => (d === root && (f === "audio" || f === "intro") ? t : t + (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : statSync(`${d}/${f}`).size)), 0);
    expect(walk(root)).toBeLessThan(18_916_000);
  });

  it("has the fourth round's parts: lettered signs on one canvas, the ribbon, the small icons, and the building hit masks", () => {
    for (const n of ["sign-nest", "sign-arena", "sign-lab", "sign-notes", "sign-hall", "sign-ranked"]) expect([uiPart(ui, n)?.width, uiPart(ui, n)?.height], n).toEqual([360, 166]);
    for (const n of ["ribbon-coming-next", "icon-album", "icon-plus", "icon-minus", "icon-motion-on", "icon-motion-off", "dot-notify"]) expect(uiPart(ui, n), n).not.toBeNull();
    const sign = uiPart(ui, "sign-small")!;
    const t = sign.text!;
    expect(t.x).toBeGreaterThan(0);
    expect(t.x + t.width).toBeLessThan(sign.width);
    expect(t.y + t.height).toBeLessThan(sign.height);
    for (const n of ["building-nest", "building-arena", "building-lab", "building-notes", "building-hall", "building-ranked-locked"]) {
      expect(uiPart(ui, n)!.mask, n).toBeDefined();
      expect(uiPart(ui, n)!.bounds, n).toBeDefined();
    }
  });

  it("builds URLs and returns null for a part that is not drawn yet", () => {
    expect(uiUrl(ui, "round-plaque", "")).toBe("/ui/round-plaque.png");
    expect(uiUrl(ui, "no-such-part", "")).toBeNull();
  });
  it("has the drawn name: the full wordmark for the entry screen and the plain one for the header band", () => {
    const full = uiPart(ui, "logo-imago")!;
    const small = uiPart(ui, "logo-imago-small")!;
    expect(full, "logo-imago").not.toBeNull();
    expect(small, "logo-imago-small").not.toBeNull();
    // both are wide lettering of about the same proportions (the code sizes them by height)
    for (const p of [full, small]) {
      expect(p.width / p.height).toBeGreaterThan(2.3);
      expect(p.width / p.height).toBeLessThan(2.8);
    }
    expect(full.width).toBeGreaterThanOrEqual(900);
    expect(small.width).toBeGreaterThanOrEqual(300);
  });
});

// ---- the step dots are drawn in the middle of their canvas -------------------------------------------------------

import { inflateSync } from "node:zlib";

/** Alpha of every pixel of a palette or RGBA PNG (8-bit RGBA, or a palette of any bit depth; no interlace). */
function pngAlpha(file: string): { width: number; height: number; alpha: Uint8Array } {
  const buf = readFileSync(file);
  let at = 8;
  let width = 0, height = 0, depth = 0, type = 0;
  let trns: Uint8Array | null = null;
  const idat: Buffer[] = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const name = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (name === "IHDR") [width, height, depth, type] = [data.readUInt32BE(0), data.readUInt32BE(4), data[8]!, data[9]!];
    else if (name === "tRNS") trns = new Uint8Array(data);
    else if (name === "IDAT") idat.push(data);
    at += 12 + len;
  }
  if (type !== 3 && !(type === 6 && depth === 8)) throw new Error(`unsupported PNG (type ${type}, depth ${depth}): ${file}`);
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = type === 6 ? 4 : 1;
  const stride = type === 6 ? width * 4 : Math.ceil((width * depth) / 8);
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i]!;
      const a = i >= bpp ? rows[y * stride + i - bpp]! : 0;
      const b = y > 0 ? rows[(y - 1) * stride + i]! : 0;
      const c = i >= bpp && y > 0 ? rows[(y - 1) * stride + i - bpp]! : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      rows[y * stride + i] = (x + (filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth : 0)) & 255;
    }
  }
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (type === 6) alpha[y * width + x] = rows[y * stride + x * 4 + 3]!;
      else {
        const bit = x * depth;
        const index = (rows[y * stride + (bit >> 3)]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
        alpha[y * width + x] = trns && index < trns.length ? trns[index]! : 255;
      }
    }
  return { width, height, alpha };
}

describe("the transaction step dots", () => {
  it("are drawn in the middle of their canvas (a dot is placed by its canvas centre in a socket of the strip)", () => {
    for (const name of ["step-dot-done", "step-dot-todo", "step-dot-active"]) {
      const part = uiPart(ui, name)!;
      const { width, height, alpha } = pngAlpha(`${ASSETS}${part.file}`);
      expect([width, height], name).toEqual([part.width, part.height]);
      let sx = 0, sy = 0, n = 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          if (alpha[y * width + x]! >= 128) {
            sx += x + 0.5;
            sy += y + 0.5;
            n++;
          }
      expect(n, name).toBeGreaterThan(1000);
      // the opaque body's centre of mass within a pixel of the canvas centre (it was 6 px off on an 80 px canvas)
      expect(Math.abs(sx / n - width / 2), `${name} x`).toBeLessThan(1);
      expect(Math.abs(sy / n - height / 2), `${name} y`).toBeLessThan(1);
    }
  });
});
