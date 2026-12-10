import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cardFrameFor } from "./cardFrame";

describe("card frame by outcome", () => {
  it("chooses the frame by class only", () => {
    expect(cardFrameFor("radiant")).toBe("radiant");
    expect(cardFrameFor("plain")).toBe("plain");
    expect(cardFrameFor("scarred")).toBe("scarred");
    // unevolved, seed, unknown: the plain frame until a hatchling frame is drawn
    expect(cardFrameFor("none")).toBe("plain");
    expect(cardFrameFor(null)).toBe("plain");
    expect(cardFrameFor(undefined)).toBe("plain");
    expect(cardFrameFor("none", { hatchlingDrawn: true })).toBe("hatchling");
    expect(cardFrameFor("radiant", { hatchlingDrawn: true })).toBe("radiant");
  });

  it("never uses the laurel frame reserved for ranked careers", () => {
    const src = fileURLToPath(new URL("../../", import.meta.url));
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : /\.tsx?$/.test(f) && !/\.(test|d)\.ts$/.test(f) ? [join(d, f)] : []));
    // the route of the ranked season screen (/ranked) and its music are not a card frame
    const route = new Set([join(src, "game", "model", "scene.ts"), join(src, "sound", "scene.ts")]);
    for (const f of files(src)) expect(readFileSync(f, "utf8"), f).not.toMatch(route.has(f) ? /["'`]card-frame-ranked["'`]/ : /["'`]card-frame-ranked["'`]|"ranked"/);
  });
});
