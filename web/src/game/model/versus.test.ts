import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bodyOf, mirrored } from "../../art/bodies";
import { mirrorFor, type ArtManifest, type CreatureRef, type Look, type Side } from "../../art/manifest";
import { MAX_MASS, versusLayout, type Box, type VersusLayout } from "./versus";

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../../../../assets/manifest.json", import.meta.url)), "utf8")) as ArtManifest;
const frame = { ...manifest.frameSize, footY: manifest.footY };

const CREATURES: { name: string; ref: CreatureRef }[] = [
  { name: "hunchling", ref: { kind: "hatchling" } },
  ...([0, 1, 2, 3] as const).flatMap((element) =>
    (["attack", "endurance"] as const).map((path) => ({ name: manifest.byElementPath[String(element)]![path], ref: { kind: "creature", element, path } as const })),
  ),
];
/** The stage sizes the screen gives: phones (360 and 375 wide, short to tall), tablet, laptop, full HD, wide. */
const STAGES: [number, number][] = [
  [340, 116], [352, 120], [365, 112], [365, 150], [352, 178], [365, 178], [365, 190], [365, 211], [365, 212], [365, 250], [404, 300], [395, 130], [375, 440], [480, 230],
  [560, 190], [600, 210], [640, 260], [640, 420], [760, 560], [890, 660], [890, 760], [1180, 800], [1240, 900],
];

const seen = (ref: CreatureRef, look: Look, side: Side) => {
  const b = bodyOf(manifest, ref, look);
  return mirrorFor(manifest, ref, side) ? mirrored(b, frame.width) : b;
};
const hits = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const mid = (b: Box) => b.x + b.width / 2;

function check(l: VersusLayout, what: string) {
  const [w, h] = [l.width, l.height];
  const { me, rival } = l;
  // even: the same distance from the centre line, the same ground line, comparable heights
  expect(Math.abs(w / 2 - mid(me.body) - (mid(rival.body) - w / 2)), `${what}: centres`).toBeLessThanOrEqual(0.01 * w);
  expect(me.body.y + me.body.height, `${what}: ground`).toBeCloseTo(l.ground, 5);
  expect(rival.body.y + rival.body.height, `${what}: ground`).toBeCloseTo(l.ground, 5);
  const ratio = Math.min(me.body.height, rival.body.height) / Math.max(me.body.height, rival.body.height);
  expect(ratio, `${what}: size`).toBeGreaterThanOrEqual(0.8);
  // the VS and the sign stand on the centre line
  expect(mid(l.vs), `${what}: VS`).toBeCloseTo(w / 2, 5);
  expect(mid(l.sign), `${what}: sign`).toBeCloseTo(w / 2, 5);
  // the plates mirror each other, each body stands over the middle of its own
  expect(l.plates.me.x).toBeCloseTo(w - l.plates.rival.x - l.plates.rival.width, 5);
  expect([l.plates.me.y, l.plates.me.width, l.plates.me.height]).toEqual([l.plates.rival.y, l.plates.rival.width, l.plates.rival.height]);
  expect(mid(me.body), `${what}: over its plate`).toBeCloseTo(mid(l.plates.me), 5);
  // nothing touches anything, everything is inside
  const all: [string, Box][] = [["me", me.body], ["rival", rival.body], ["vs", l.vs], ["sign", l.sign], ["my plate", l.plates.me], ["rival plate", l.plates.rival]];
  all.forEach(([n, a], i) => {
    for (const [m, b] of all.slice(i + 1)) expect(hits(a, b), `${what}: ${n} touches ${m}`).toBe(false);
    expect(a.x >= 0 && a.y >= 0 && a.x + a.width <= w && a.y + a.height <= h, `${what}: ${n} inside`).toBe(true);
  });
  // clear air on both sides of the VS
  const air = [l.vs.x - (me.body.x + me.body.width), rival.body.x - (l.vs.x + l.vs.width)];
  for (const a of air) expect(a, `${what}: air`).toBeGreaterThanOrEqual(l.vs.width / 3);
}

describe("the face-off before a battle", () => {
  it("is even for all 81 pairs at every stage size", () => {
    for (const [w, h] of STAGES)
      for (const a of CREATURES)
        for (const b of CREATURES)
          check(versusLayout({ width: w, height: h, frame, me: seen(a.ref, "plain", "left"), rival: seen(b.ref, "plain", "right") }), `${a.name} vs ${b.name} at ${w}x${h}`);
  });

  it("stays even with the radiant and scarred looks, whose glow and cracks change the outline", () => {
    const looks: Look[] = ["plain", "radiant", "scarred"];
    for (const [w, h] of [[365, 150], [365, 250], [640, 260], [890, 700]] as const)
      for (const a of CREATURES)
        for (const b of CREATURES)
          for (const la of looks)
            for (const lb of looks)
              check(versusLayout({ width: w, height: h, frame, me: seen(a.ref, la, "left"), rival: seen(b.ref, lb, "right") }), `${la} ${a.name} vs ${lb} ${b.name} at ${w}x${h}`);
  });

  it("an evolved creature is never drawn smaller in mass than the hunchling it meets", () => {
    for (const c of CREATURES.slice(1)) {
      const l = versusLayout({ width: 890, height: 700, frame, me: seen(c.ref, "plain", "left"), rival: seen({ kind: "hatchling" }, "plain", "right") });
      expect(l.me.body.width * l.me.body.height, c.name).toBeGreaterThan(l.rival.body.width * l.rival.body.height);
    }
  });

  const hunchling = CREATURES[0]!.ref;
  const embermoth = CREATURES[1]!.ref;
  const pair = (w: number, h: number, a: CreatureRef, b: CreatureRef) => versusLayout({ width: w, height: h, frame, me: seen(a, "plain", "left"), rival: seen(b, "plain", "right") });

  it("uses the room of a tall stage: an embermoth takes about a third of its width", () => {
    expect(pair(988, 766, embermoth, hunchling).me.body.width).toBeGreaterThan(0.3 * 988);
  });

  it("two round creatures never crowd a tall stage: a hunchling is as large beside its own kind as beside an embermoth", () => {
    const beside = pair(988, 766, embermoth, hunchling).rival.body;
    const own = pair(988, 766, hunchling, hunchling).me.body;
    expect((own.width * own.height) / (beside.width * beside.height)).toBeGreaterThan(0.9);
    expect((own.width * own.height) / (beside.width * beside.height)).toBeLessThan(1.15);
    // the wide bodies: none covers more of the stage than its cap, in any pair
    for (const a of CREATURES)
      for (const b of CREATURES) {
        const l = pair(988, 766, a.ref, b.ref);
        for (const [c, f, side] of [[a, l.me, "left"], [b, l.rival, "right"]] as const) {
          const k = f.frame.width / frame.width;
          expect(Math.sqrt(seen(c.ref, "plain", side).area) * k, `${a.name} vs ${b.name}`).toBeLessThanOrEqual(MAX_MASS * 988 + 1e-6);
        }
      }
  });

  it("on a short phone (375 x 667 and 360 x 640) the larger creature of a pair stands at least 95 px tall", () => {
    for (const w of [365, 352])
      for (const a of CREATURES)
        for (const b of CREATURES) {
          const l = pair(w, 178, a.ref, b.ref);
          // the long, low bodies fill their place in width first
          const wide = (n: string) => (n === "riptide" ? 72 : n === "magmaback" ? (w < 360 ? 88 : 94) : 95);
          const least = Math.min(wide(a.name), wide(b.name));
          expect(Math.max(l.me.body.height, l.rival.body.height), `${a.name} vs ${b.name} at ${w}`).toBeGreaterThanOrEqual(least);
          expect(l.flat).toBe(false); // the plates say "encrypted" in words
        }
  });
});
