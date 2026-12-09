import { describe, expect, it } from "vitest";
import { STAT_NAMES } from "../types";
import { AFFINITY_SIGNS, ATTUNED_REMINDER, FOCUS_FEEDBACK } from "./terms";

describe("focus feedback", () => {
  it("has one sentence per focus, naming that stat, in the same order as the affinity signs", () => {
    expect(FOCUS_FEEDBACK).toHaveLength(4);
    FOCUS_FEEDBACK.forEach((line, i) => {
      expect(line.startsWith(`If ${STAT_NAMES[i]} is your affinity`)).toBe(true);
      expect(AFFINITY_SIGNS[i]!.stat).toBe(STAT_NAMES[i]);
    });
    expect(ATTUNED_REMINDER).toMatch(/“Attuned!” is the only certain sign/);
    expect(ATTUNED_REMINDER).toMatch(/about half/);
  });
});
