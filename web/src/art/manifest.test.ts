import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { arenaUrl, creatureName, frameUrls, type ArtManifest, type Element } from "./manifest";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));
const manifest = JSON.parse(readFileSync(`${ASSETS}manifest.json`, "utf8")) as ArtManifest;

describe("art manifest", () => {
  it("maps element + path to the agreed creatures", () => {
    const expected: Record<number, [string, string]> = {
      0: ["embermoth", "magmaback"],
      1: ["thornspring", "fungolem"],
      2: ["quartzram", "geodillo"],
      3: ["riptide", "shellwhale"],
    };
    for (const [e, [attack, endurance]] of Object.entries(expected)) {
      expect(creatureName(manifest, { kind: "creature", element: Number(e) as Element, path: "attack" })).toBe(attack);
      expect(creatureName(manifest, { kind: "creature", element: Number(e) as Element, path: "endurance" })).toBe(endurance);
    }
    expect(creatureName(manifest, { kind: "hatchling" })).toBe("hunchling");
  });

  it("maps elements to arenas", () => {
    expect([0, 1, 2, 3].map((e) => arenaUrl(manifest, e as Element, ""))).toEqual([
      "/arenas/volcano.png",
      "/arenas/forest.png",
      "/arenas/canyon.png",
      "/arenas/lagoon.png",
    ]);
  });

  it("builds frame paths from the manifest's frame counts, numbered from 1", () => {
    const urls = frameUrls(manifest, { kind: "creature", element: 3, path: "endurance" }, "radiant", "attack", "");
    expect(urls).toHaveLength(manifest.creatures.shellwhale!.actions.attack.frames);
    expect(urls[0]).toBe("/creatures/shellwhale/radiant/attack-1.png");
  });

  it("falls back to the only look for the hatchling", () => {
    expect(frameUrls(manifest, { kind: "hatchling" }, "scarred", "idle", "")[0]).toBe("/creatures/hunchling/plain/idle-1.png");
  });

  it("every frame and arena listed in the manifest exists on disk", () => {
    const missing: string[] = [];
    for (const [name, c] of Object.entries(manifest.creatures))
      for (const look of c.looks)
        for (const [action, spec] of Object.entries(c.actions))
          for (let f = 1; f <= spec.frames; f++) {
            const rel = `creatures/${name}/${look}/${action}-${f}.png`;
            if (!existsSync(ASSETS + rel)) missing.push(rel);
          }
    for (const a of Object.values(manifest.arenas)) if (!existsSync(ASSETS + a.file)) missing.push(a.file);
    expect(missing).toEqual([]);
  });
});
