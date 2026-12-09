import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { actionFrames, arenaUrl, creatureName, facing, framesFor, hasBack, mirrorFor, referencedFiles, stillFor, type ArtManifest, type Element, type Look } from "./manifest";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));
const manifest = JSON.parse(readFileSync(`${ASSETS}manifest.json`, "utf8")) as ArtManifest;

const EVOLVED = ["embermoth", "magmaback", "thornspring", "fungolem", "quartzram", "geodillo", "riptide", "shellwhale"];
const LOOKS: Look[] = ["plain", "radiant", "scarred"];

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

  it("has every required creature with all actions, and the three looks for the evolved ones", () => {
    expect(Object.keys(manifest.creatures).sort()).toEqual([...EVOLVED, "hunchling"].sort());
    for (const [name, c] of Object.entries(manifest.creatures)) {
      for (const action of ["idle", "attack", "hit"] as const) {
        expect(c.actions[action].frames, `${name} ${action}`).toBeGreaterThan(0);
        expect(c.actions[action].frameMs, `${name} ${action}`).toBeGreaterThan(0);
      }
      expect(["left", "right", "front"]).toContain(c.facing);
      expect(Object.keys(c.looks).sort()).toEqual(name === "hunchling" ? ["plain"] : [...LOOKS].sort());
    }
  });

  it("maps elements to arenas", () => {
    expect([0, 1, 2, 3].map((e) => arenaUrl(manifest, e as Element, ""))).toEqual([
      "/arenas/volcano.webp",
      "/arenas/forest.webp",
      "/arenas/canyon.webp",
      "/arenas/lagoon.webp",
    ]);
  });

  it("plays plain frames for looks without their own frames, numbered from 1", () => {
    const ref = { kind: "creature", element: 3, path: "endurance" } as const;
    const urls = framesFor(manifest, ref, "radiant", "attack", "");
    expect(urls).toHaveLength(manifest.creatures.shellwhale!.actions.attack.frames);
    expect(urls[0]).toBe("/creatures/shellwhale/plain/attack-1.png");
    expect(stillFor(manifest, ref, "radiant", "")).toBe("/creatures/shellwhale/radiant/idle-1.png");
  });

  it("falls back to plain for the hatchling", () => {
    expect(framesFor(manifest, { kind: "hatchling" }, "scarred", "idle", "")[0]).toBe("/creatures/hunchling/plain/idle-1.png");
    expect(stillFor(manifest, { kind: "hatchling" }, "radiant", "")).toBe("/creatures/hunchling/plain/idle-1.png");
  });

  it("mirrors so the left creature faces right and the right creature faces left", () => {
    const whale = { kind: "creature", element: 3, path: "endurance" } as const; // faces right
    const riptide = { kind: "creature", element: 3, path: "attack" } as const; // faces left
    expect(manifest.creatures.shellwhale!.facing).toBe("right");
    expect(manifest.creatures.geodillo!.facing).toBe("right");
    expect([mirrorFor(manifest, whale, "left"), mirrorFor(manifest, whale, "right")]).toEqual([false, true]);
    expect([mirrorFor(manifest, riptide, "left"), mirrorFor(manifest, riptide, "right")]).toEqual([true, false]);
  });

  it("turns the three-quarter 'front' drawings to face the rival, the same way in every action", () => {
    // the hunchling's idle and hit frames are a three-quarter view turned right: on the right side it is mirrored
    const hunchling = { kind: "hatchling" } as const;
    expect(manifest.creatures.hunchling!.facing).toBe("front");
    expect(facing(manifest, hunchling)).toBe("right");
    expect([mirrorFor(manifest, hunchling, "left"), mirrorFor(manifest, hunchling, "right")]).toEqual([false, true]);
    const embermoth = { kind: "creature", element: 0, path: "attack" } as const;
    expect([mirrorFor(manifest, embermoth, "left"), mirrorFor(manifest, embermoth, "right")]).toEqual([true, false]);
    const thornspring = { kind: "creature", element: 1, path: "attack" } as const;
    expect(creatureName(manifest, thornspring)).toBe("thornspring");
    expect([mirrorFor(manifest, thornspring, "left"), mirrorFor(manifest, thornspring, "right")]).toEqual([false, true]);
    // a truly frontal drawing is never mirrored
    const fungolem = { kind: "creature", element: 1, path: "endurance" } as const;
    expect([mirrorFor(manifest, fungolem, "left"), mirrorFor(manifest, fungolem, "right")]).toEqual([false, false]);
  });

  it("all nine creatures face each other on the stage (left looks right, right looks left)", () => {
    const want: Record<string, "left" | "right" | "front"> = {
      hunchling: "right", shellwhale: "right", geodillo: "right", thornspring: "right",
      magmaback: "left", riptide: "left", quartzram: "left", embermoth: "left", fungolem: "front",
    };
    const refs = [{ kind: "hatchling" } as const, ...([0, 1, 2, 3] as const).flatMap((element) => (["attack", "endurance"] as const).map((path) => ({ kind: "creature", element, path }) as const))];
    expect(refs).toHaveLength(9);
    for (const ref of refs) {
      const name = creatureName(manifest, ref);
      const f = facing(manifest, ref);
      expect(f, name).toBe(want[name]);
      // after mirroring: the left creature looks right, the right creature looks left (front stays front)
      const looksOnLeft = mirrorFor(manifest, ref, "left") ? (f === "left" ? "right" : f) : f;
      const looksOnRight = mirrorFor(manifest, ref, "right") ? (f === "right" ? "left" : f) : f;
      if (f !== "front") expect([looksOnLeft, looksOnRight], name).toEqual(["right", "left"]);
    }
  });

  it("every file the manifest references exists on disk", () => {
    const files = referencedFiles(manifest);
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => !existsSync(ASSETS + f))).toEqual([]);
  });

  it("is schema version 3 with the whole back view of all nine creatures", () => {
    expect(manifest.version).toBe(3);
    for (const [name, c] of Object.entries(manifest.creatures)) {
      expect(Object.keys(c.back ?? {}).sort(), name).toEqual(["attack", "hit", "idle"]);
      for (const [action, a] of Object.entries(c.back!)) expect(a!.frames, `${name} back ${action}`).toBe(c.actions[action as "idle"].frames);
      // the battle screen caps the creatures' size with the largest idle body of each view
      for (const v of ["front", "back"] as const) {
        expect(c.idleSize?.[v]?.height, `${name} ${v}`).toBeGreaterThan(150);
        expect(c.idleSize?.[v]?.height, `${name} ${v}`).toBeLessThanOrEqual(manifest.footY);
      }
    }
  });

  it("plays back frames from behind for every creature, never mirrored, and front frames for the front view", () => {
    const refs = [{ kind: "hatchling" } as const, ...([0, 1, 2, 3] as const).flatMap((element) => (["attack", "endurance"] as const).map((path) => ({ kind: "creature", element, path }) as const))];
    for (const ref of refs) {
      const name = creatureName(manifest, ref);
      expect(hasBack(manifest, ref), name).toBe(true);
      for (const action of ["idle", "hit", "attack"] as const) {
        const a = actionFrames(manifest, ref, "radiant", action, "back", "");
        expect(a.view).toBe("back");
        expect(a.urls[0]).toBe(`/creatures/${name}/plain/back-${action}-1.png`);
        expect(a.urls).toHaveLength(manifest.creatures[name]!.back![action]!.frames);
      }
    }
    const hunchling = { kind: "hatchling" } as const;
    expect(actionFrames(manifest, hunchling, "plain", "attack", "back", "").urls[6]).toBe("/creatures/hunchling/plain/back-attack-7.png");
    // the front view never plays back frames
    expect(actionFrames(manifest, hunchling, "plain", "idle", "front", "").urls[0]).toBe("/creatures/hunchling/plain/idle-1.png");
  });

  it("plays the front frames when a back view is incomplete (never half from behind)", () => {
    const partial = structuredClone(manifest);
    delete partial.creatures.embermoth!.back!.attack;
    const embermoth = { kind: "creature", element: 0, path: "attack" } as const;
    expect(hasBack(partial, embermoth)).toBe(false);
    expect(actionFrames(partial, embermoth, "plain", "idle", "back", "").urls[0]).toBe("/creatures/embermoth/plain/idle-1.png");
  });

  it("lists the back frames among the referenced files", () => {
    const files = referencedFiles(manifest);
    expect(files).toContain("creatures/hunchling/plain/back-attack-8.png");
    expect(files).toContain("creatures/embermoth/plain/back-attack-8.png");
    expect(files).toContain("creatures/riptide/plain/back-hit-2.png");
  });

  it("does not duplicate plain frames into the radiant and scarred folders", () => {
    for (const name of EVOLVED)
      for (const look of ["radiant", "scarred"]) {
        expect(existsSync(`${ASSETS}creatures/${name}/${look}/idle-1.png`), `${name} ${look} still`).toBe(true);
        expect(existsSync(`${ASSETS}creatures/${name}/${look}/attack-1.png`), `${name} ${look} attack`).toBe(false);
      }
  });
});
