import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEMO_LINK, DEMO_URL, DISCLAIMER, PROGRAM_PARTS, REPO_LINK, REPO_URL, disclaimerLines, programLines } from "./disclaimer";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const text = (f: string) => readFileSync(f, "utf8");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : [`${d}/${f}`]));

describe("the disclaimer", () => {
  it("carries the required sentence word for word, then the network", () => {
    expect(DISCLAIMER).toBe("This project is not audited, endorsed or operated by Zama. Use at your own risk. Sepolia testnet.");
    expect(DISCLAIMER.startsWith("This project is not audited, endorsed or operated by Zama. Use at your own risk.")).toBe(true);
  });

  it("is the one shared line: the entry screen, the village footer and How to play use it, no old copy is left", () => {
    const files = walk(SRC.replace(/[\\/]$/, "")).filter((f) => /\.(tsx?|css)$/.test(f) && !f.endsWith("disclaimer.ts") && !f.endsWith("disclaimer.test.ts"));
    expect(files.filter((f) => text(f).includes("not audited, endorsed or operated by Zama"))).toEqual([]);
    for (const f of ["components/game/EntryScreen.tsx", "pages/game/Village.tsx", "pages/HowToPlay.tsx"]) expect(text(SRC + f), f).toContain("DISCLAIMER");
  });

  it("the code on GitHub is linked next to it wherever it is shown, in a new tab", () => {
    expect(REPO_URL).toBe("https://github.com/mryavascann/imago");
    expect(REPO_LINK).toBe("Code on GitHub");
    for (const f of ["components/game/EntryScreen.tsx", "pages/game/Village.tsx", "pages/HowToPlay.tsx"]) {
      const t = text(SRC + f);
      expect(t, f).toMatch(/\{DISCLAIMER\} ·\{" "\}\s*<a href=\{REPO_URL\} target="_blank" rel="noreferrer"[^\n]*\n\s*\{REPO_LINK\}\s*<\/a>/);
    }
  });

  it("the 2-min demo is linked beside “Watch a verified career” on the entry screen, in a new tab, a press of its own", () => {
    expect(DEMO_URL).toBe("https://youtu.be/6To6px8eSLE");
    expect(DEMO_LINK).toBe("Watch the 2-min demo");
    const invite = text(SRC + "components/game/WatchInvite.tsx");
    expect(invite).toMatch(/<a\s+href=\{DEMO_URL\}\s+target="_blank"\s+rel="noreferrer"/);
    expect(invite).toContain("{DEMO_LINK}");
    // the same look as the watch link (one class, so one height) and its own press: the entry screen enters on a
    // press anywhere, so the link stops it (as the code on GitHub does)
    expect(invite).toMatch(/href=\{DEMO_URL\}[^>]*className="button watch-invite-link/);
    expect(invite).toMatch(/href=\{DEMO_URL\}[^>]*onClick=\{\(e\) => e\.stopPropagation\(\)\}/);
    // the entry screen asks for it; the village keeps its corner as it was
    expect(text(SRC + "components/game/EntryScreen.tsx")).toMatch(/<WatchInvite[^>]*demo=/);
    expect(text(SRC + "pages/game/Village.tsx")).not.toMatch(/demo=/);
  });

  it("numbers and dates read in English whatever the browser's language: no toLocale*String without a locale", () => {
    const files = walk(SRC.replace(/[\\/]$/, "")).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    const hits = files.flatMap((f) => text(f).split("\n").map((l, i) => [f, i + 1, l] as const)).filter(([, , l]) => /\.toLocale(Date|Time)?String\(\s*\)/.test(l));
    expect(hits.map(([f, n]) => `${f}:${n}`)).toEqual([]);
  });

  it("the unevolved creature is called the hunchling wherever the player reads it (identifiers keep `hatchling`)", () => {
    const html = readFileSync(`${SRC}../index.html`, "utf8");
    expect(html).not.toMatch(/hatchling/i);
    // words a player reads: the capitalised name, the plural, the possessive (identifiers are lower-case singular)
    const files = walk(SRC.replace(/[\\/]$/, "")).filter((f) => f.endsWith(".tsx") || (f.endsWith(".ts") && !f.endsWith(".test.ts")));
    const hits = files.flatMap((f) => readFileSync(f, "utf8").split("\n").map((l, i) => [f, i + 1, l] as const)).filter(([, , l]) => /Hatchling|hatchlings|hatchling's/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l));
    expect(hits.map(([f, n]) => `${f}:${n}`)).toEqual([]);
  });

  it("the program line names the program and says Built on, never Powered by", () => {
    expect(PROGRAM_PARTS.join(" · ")).toBe("Zama Developer Program · Season 5 · Confidential Gaming · Built on Zama FHEVM");
    const files = walk(SRC.replace(/[\\/]$/, "")).filter((f) => /\.(tsx?|css)$/.test(f) && !f.endsWith("disclaimer.test.ts"));
    expect(files.filter((f) => /powered by/i.test(readFileSync(f, "utf8")))).toEqual([]);
    for (const f of ["components/game/EntryScreen.tsx", "pages/game/Village.tsx"]) expect(readFileSync(SRC + f, "utf8"), f).toContain("ProgramLine");
  });

  it("the program line takes one line on wide screens, two on phones (breaks only between its parts)", () => {
    expect(programLines(1280)).toBe(1);
    expect(programLines(768)).toBe(1);
    expect(programLines(375)).toBe(2);
    expect(programLines(320)).toBeLessThanOrEqual(3);
  });

  it("wraps to one line on wide screens, two on phones, three only on very narrow ones (12 px Fredoka, 92 % wide; the link counted)", () => {
    // 600 px: the disclaimer alone would fit on one line, with " · Code on GitHub" it takes two
    expect(disclaimerLines(600)).toBe(2);
    expect(disclaimerLines(1280)).toBe(1);
    expect(disclaimerLines(1024)).toBe(1);
    expect(disclaimerLines(375)).toBe(2);
    expect(disclaimerLines(360)).toBe(2);
    expect(disclaimerLines(250)).toBe(3);
  });
});
