import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ELEMENT_FX, missingParts, referencedUiFiles, STAGE_PARTS, uiPart, uiUrl, type UiManifest } from "./ui";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));
const ui = JSON.parse(readFileSync(`${ASSETS}ui/ui.json`, "utf8")) as UiManifest;

describe("drawn UI parts", () => {
  it("has every part the battle stage uses", () => {
    expect(missingParts(ui)).toEqual([]);
    for (const name of ELEMENT_FX) expect(STAGE_PARTS).toContain(name);
  });

  it("every file ui.json references exists, and every image in assets/ui is listed", () => {
    const files = referencedUiFiles(ui);
    expect(files.filter((f) => !existsSync(ASSETS + f))).toEqual([]);
    const onDisk = readdirSync(`${ASSETS}ui`).filter((f) => f.endsWith(".png"));
    expect(onDisk.map((f) => `ui/${f}`).sort()).toEqual(files);
    // raw sheets never enter the repo
    expect(onDisk.filter((f) => f.includes("-sheet"))).toEqual([]);
  });

  it("keeps the slot geometry of the plates inside the image, and the caps of the fills", () => {
    for (const name of ["hp-plate-frame", "hp-plate-rival"]) {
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

  it("stays within the size budget (about 1.5 MB for assets/ui)", () => {
    const total = readdirSync(`${ASSETS}ui`).reduce((t, f) => t + statSync(`${ASSETS}ui/${f}`).size, 0);
    expect(total).toBeLessThan(1_600_000);
  });

  it("builds URLs and returns null for a part that is not drawn yet", () => {
    expect(uiUrl(ui, "round-plaque", "")).toBe("/ui/round-plaque.png");
    expect(uiUrl(ui, "no-such-part", "")).toBeNull();
  });
});
