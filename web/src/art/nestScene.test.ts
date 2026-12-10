import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NEST_STANDIN, parseNestLayout } from "./nestScene";

const ASSETS = fileURLToPath(new URL("../../../assets/", import.meta.url));

describe("nest scene layout (assets/scenes/nest*.json)", () => {
  for (const portrait of [false, true]) {
    const name = portrait ? "nest-portrait" : "nest";
    it(`${name}: the stand-in equals the JSON, and the creature, the egg and the album stay between the calm bands`, () => {
      const raw = JSON.parse(readFileSync(`${ASSETS}scenes/${name}.json`, "utf8")) as unknown;
      const l = parseNestLayout(raw, NEST_STANDIN[portrait ? "portrait" : "landscape"]);
      const s = NEST_STANDIN[portrait ? "portrait" : "landscape"];
      expect(l.foot.x).toBeCloseTo(s.foot.x, 6);
      expect(l.foot.y).toBeCloseTo(s.foot.y, 6);
      expect(l.creatureHeight).toBeCloseTo(s.creatureHeight, 6);
      expect(l.album.box.left).toBeCloseTo(s.album.box.left, 6);
      expect(l.foot.y).toBeLessThanOrEqual(l.calm.bottom);
      expect(l.foot.y - l.creatureHeight).toBeGreaterThanOrEqual(l.calm.top);
      expect(l.album.box.top).toBeGreaterThanOrEqual(l.calm.top);
      expect(l.album.box.bottom).toBeLessThanOrEqual(l.calm.bottom);
    });
  }

  it("keeps the fallback for anything missing or malformed", () => {
    const l = parseNestLayout({ foot: { x: "a" }, album: { box: [1, 2] } }, NEST_STANDIN.landscape);
    expect(l).toEqual(NEST_STANDIN.landscape);
  });
});
