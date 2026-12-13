import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { actionsUnderFoot, fitPortraitFoot, NEST_STANDIN, parseNestLayout } from "./nestScene";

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

  describe("fitPortraitFoot: a small portrait screen keeps the creature clear of the bottom actions", () => {
    const L = NEST_STANDIN.portrait; // foot 83 %, creature 25 %, egg 16 %
    const stage = { top: 28, height: 640 }; // 360x640: the 9:16 stage overflows the frame a little

    it("leaves the artist's foot point alone when the actions sit below it", () => {
      const f = fitPortraitFoot(L, stage, { top: 200, bottom: 650 });
      expect(f).toEqual({ footY: L.foot.y, creatureHeight: L.creatureHeight, eggHeight: L.eggHeight });
    });

    it("lifts the foot point to just above the actions, keeping the size when there is room", () => {
      const f = fitPortraitFoot(L, stage, { top: 250, bottom: 476 }, 8);
      // the foot stands 8 px above the actions' top edge
      expect(stage.top + (f.footY / 100) * stage.height).toBeCloseTo(468, 6);
      expect(f.creatureHeight).toBeCloseTo(L.creatureHeight, 6);
      expect(f.eggHeight).toBeCloseTo(L.eggHeight, 6);
    });

    it("scales the creature and the egg down to the room between the HUD and the actions", () => {
      const f = fitPortraitFoot(L, stage, { top: 340, bottom: 476 }, 8);
      const foot = stage.top + (f.footY / 100) * stage.height;
      const top = foot - (f.creatureHeight / 100) * stage.height;
      expect(top).toBeGreaterThanOrEqual(340 + 8 - 1e-6);
      expect(f.creatureHeight).toBeLessThan(L.creatureHeight);
      expect(foot - (f.eggHeight / 100) * stage.height).toBeGreaterThanOrEqual(340 + 8 - 1e-6);
    });

    it("never shrinks below 60 % of the drawn size (a tiny creature is worse than a touch of the HUD)", () => {
      const f = fitPortraitFoot(L, stage, { top: 460, bottom: 476 }, 8);
      expect(f.creatureHeight).toBeCloseTo(L.creatureHeight * 0.6, 6);
      expect(f.eggHeight).toBeCloseTo(L.eggHeight * 0.6, 6);
    });

    it("ignores a stage that has no size yet", () => {
      expect(fitPortraitFoot(L, { top: 0, height: 0 }, { top: 0, bottom: 0 })).toEqual({ footY: L.foot.y, creatureHeight: L.creatureHeight, eggHeight: L.eggHeight });
    });
  });
});

describe("landscape Nest: the action buttons stand right under the creature", () => {
  it("the group's centre is the creature's foot x when the group fits there", () => {
    // 1920 x 1080 window: frame 1806 px, foot at 61.5 % of the stage, "Battle 5" + "Hatch another egg" about 380 px
    expect(actionsUnderFoot(1111, 380, 1806, 36)).toBe(1111);
  });
  it("a group that would leave the frame is pushed back in, the margin kept on that side", () => {
    // a 4:3 frame crops the stage on the right: the foot is near the right edge
    const x = actionsUnderFoot(840, 420, 1024, 20);
    expect(x + 420 / 2).toBe(1024 - 20);
    expect(actionsUnderFoot(100, 300, 1200, 24) - 300 / 2).toBe(24);
  });
  it("a group wider than the room between the margins sits in the middle of the frame", () => {
    expect(actionsUnderFoot(700, 1000, 1000, 20)).toBe(500);
  });
});
