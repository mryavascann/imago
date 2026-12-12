import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { actionFrames, type ArtManifest, type CreatureRef, type Element } from "../../art/manifest";
import { WARMUP_LOOP, WARMUP_LOOP_MS, warmAction, warmFrames, warmupAt, warmScene, warmView, type WarmBeat } from "./warmup";

const ASSETS = fileURLToPath(new URL("../../../../assets/", import.meta.url));
const manifest = JSON.parse(readFileSync(`${ASSETS}manifest.json`, "utf8")) as ArtManifest;
const KINDS: CreatureRef[] = [
  { kind: "hatchling" },
  ...([0, 1, 2, 3] as Element[]).flatMap((element) => (["attack", "endurance"] as const).map((path): CreatureRef => ({ kind: "creature", element, path }))),
];

describe("warm-up frames: no step ever shows an empty frame", () => {
  // The hatchling vanished for a moment on its first feint: the warm-up never loaded the attack frames ahead (the
  // battle playback does), so the first attack frame was still on its way when the feint swapped to it.
  for (const ref of KINDS)
    for (const who of ["me", "rival"] as const)
      it(`${ref.kind === "hatchling" ? "hatchling" : `${ref.element}/${ref.path}`} as ${who}: every beat plays drawn frames that are loaded ahead`, () => {
        const ahead = new Set(warmFrames(manifest, ref, who));
        for (const b of WARMUP_LOOP) {
          const played = actionFrames(manifest, ref, "plain", warmAction(b[who]), warmView(who));
          expect(played.urls.length).toBeGreaterThan(0);
          for (const url of played.urls) {
            expect(ahead.has(url)).toBe(true);
            expect(existsSync(`${ASSETS}${url.replace(/^\/art\//, "")}`)).toBe(true);
          }
        }
      });
  it("loads only the idle and attack frames (the warm-up plays no hit)", () => {
    const urls = warmFrames(manifest, { kind: "hatchling" }, "me");
    expect(urls.some((u) => u.includes("back-attack-1"))).toBe(true);
    expect(urls.some((u) => u.includes("back-idle-1"))).toBe(true);
    expect(urls.some((u) => u.includes("hit"))).toBe(false);
  });
});

const swap = (b: WarmBeat): WarmBeat => ({ ...b, me: b.rival, rival: b.me });

describe("warm-up loop: the same for every battle, and it tells nothing", () => {
  it("is symmetric: the second half is the first with the two sides swapped (nobody always feints first)", () => {
    const half = WARMUP_LOOP.length / 2;
    expect(Number.isInteger(half)).toBe(true);
    WARMUP_LOOP.slice(half).forEach((b, i) => expect(b).toEqual(swap(WARMUP_LOOP[i]!)));
  });
  it("gives each side the same moves for the same time over one loop", () => {
    const tally = (side: "me" | "rival") => {
      const t: Record<string, number> = {};
      for (const b of WARMUP_LOOP) {
        const k = `${b[side].move}:${b[side].attack}`;
        t[k] = (t[k] ?? 0) + b.ms;
      }
      return t;
    };
    expect(tally("me")).toEqual(tally("rival"));
  });
  it("never plays a hit frame or anything but idle and a feint's attack frames", () => {
    for (const b of WARMUP_LOOP) for (const s of [b.me, b.rival]) expect(["rest", "step", "feint", "hop", "sway", "bump"]).toContain(s.move);
    // a feint is the only move that plays the attack frames
    for (const b of WARMUP_LOOP) for (const s of [b.me, b.rival]) expect(s.attack).toBe(s.move === "feint");
  });
  it("starts and ends at rest, so it can stop at a loop boundary without a jump", () => {
    expect(WARMUP_LOOP[0]!.me.move).toBe("rest");
    expect(WARMUP_LOOP[0]!.rival.move).toBe("rest");
    expect(WARMUP_LOOP_MS).toBe(WARMUP_LOOP.reduce((a, b) => a + b.ms, 0));
  });
});

describe("warmupAt: where the loop is after some time", () => {
  it("walks the beats and wraps around", () => {
    expect(warmupAt(0)).toMatchObject({ index: 0, cycle: 0 });
    expect(warmupAt(WARMUP_LOOP[0]!.ms)).toMatchObject({ index: 1, cycle: 0 });
    expect(warmupAt(WARMUP_LOOP_MS + 1)).toMatchObject({ index: 0, cycle: 1 });
  });
  it("says how long the current beat still lasts", () => {
    expect(warmupAt(10).left).toBe(WARMUP_LOOP[0]!.ms - 10);
  });
  it("treats a negative or broken clock as the start", () => {
    expect(warmupAt(-5)).toMatchObject({ index: 0, cycle: 0 });
    expect(warmupAt(Number.NaN)).toMatchObject({ index: 0, cycle: 0 });
  });
});

describe("warmScene: who stands in the warm-up", () => {
  const hatch = { kind: "hatchling" } as const;
  const c = { id: 7, evolvedAt: 0, evoClass: "none", element: 2, guessAffinity: 1 } as const;
  const d = { id: 9, evolvedAt: 0, evoClass: "none", element: 1, guessAffinity: 0 } as const;
  it("shows a hunchling as a hunchling", () => {
    const s = warmScene({ c, d, battleNo: 2, evolved: false, defenderEvolved: false, role: "challenger" });
    expect(s.me).toMatchObject({ id: 7, ref: hatch });
    expect(s.rival).toMatchObject({ id: 9, ref: hatch });
  });
  it("never shows an evolution carried by THIS battle before its reveal", () => {
    const evolvedNow = { ...c, evolvedAt: 3, evoClass: "radiant" } as const;
    const s = warmScene({ c: evolvedNow, d, battleNo: 3, evolved: true, defenderEvolved: false, role: "challenger" });
    expect(s.me.ref).toEqual(hatch);
  });
  it("shows an evolution from an earlier battle", () => {
    const evolvedBefore = { ...c, evolvedAt: 2, evoClass: "plain" } as const;
    const s = warmScene({ c: evolvedBefore, d, battleNo: 4, evolved: false, defenderEvolved: false, role: "challenger" });
    expect(s.me.ref.kind).toBe("creature");
  });
  it("puts the defender's owner on the near side", () => {
    const s = warmScene({ c, d, battleNo: 2, evolved: false, defenderEvolved: false, role: "defender" });
    expect(s.me.id).toBe(9);
    expect(s.rival.id).toBe(7);
  });
});
