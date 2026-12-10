import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseIntroManifest } from "../game/model/entry";

const INTRO = fileURLToPath(new URL("../../../assets/intro/", import.meta.url));

describe("the entry screen's clip (assets/intro)", () => {
  // second delivery: the clips carry their own sound (AAC) and the picture is the game's sharp scene: quality first
  it("stays within its own budget: about 5.6 MB for the folder, each clip (picture and sound) under 2.3 MB", () => {
    const files = readdirSync(INTRO);
    const total = files.reduce((t, f) => t + statSync(INTRO + f).size, 0);
    expect(total).toBeLessThan(5_600_000);
    for (const f of files.filter((f) => f.endsWith(".mp4"))) expect(statSync(INTRO + f).size, f).toBeLessThan(2_300_000);
  });

  it("intro.json reads into both orientations with button, egg, title zone and frame size, and every file it names is there", () => {
    const m = parseIntroManifest(JSON.parse(readFileSync(`${INTRO}intro.json`, "utf8")));
    expect(m).not.toBeNull();
    for (const o of ["landscape", "portrait"] as const) {
      const c = m![o]!;
      expect(c, o).not.toBeNull();
      expect(c.button, o).toHaveLength(2);
      expect(c.egg, o).toHaveLength(2);
      expect(c.title, o).toHaveLength(4);
      expect(c.size, o).not.toBeNull();
      expect(c.video.endsWith(".mp4"), o).toBe(true);
      for (const f of [c.video, c.end, c.poster!]) expect(existsSync(INTRO + f), f).toBe(true);
    }
    expect(m!.landscape!.size).toEqual({ width: 1920, height: 1080 });
    expect(m!.portrait!.size).toEqual({ width: 1080, height: 1920 });
    // nothing in the folder that the manifest does not name
    const named = new Set(["intro.json", ...(["landscape", "portrait"] as const).flatMap((o) => [m![o]!.video, m![o]!.end, m![o]!.poster!])]);
    expect(readdirSync(INTRO).filter((f) => !named.has(f))).toEqual([]);
  });
});
