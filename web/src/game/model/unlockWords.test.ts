import { describe, expect, it } from "vitest";
import { UNLOCK_RETRY, unlockLine } from "./unlockWords";

const idle = { waiting: false, attempt: 0 };
const first = (attempt = 0) => ({ waiting: true, attempt });

describe("unlockLine: one plain line while the battle is being unlocked", () => {
  it("says nothing when nothing is being unlocked", () => {
    expect(unlockLine({ pub: idle, priv: idle, wallet: false })).toBeNull();
  });
  it("names what is being unlocked, in one line for both", () => {
    expect(unlockLine({ pub: first(), priv: idle, wallet: false })).toBe("Unlocking the result of your battle…");
    expect(unlockLine({ pub: idle, priv: first(), wallet: false })).toBe("Unlocking your battle signs…");
    expect(unlockLine({ pub: first(), priv: first(), wallet: false })).toBe("Unlocking the result and your battle signs…");
  });
  it("tells a wallet player the one thing they may have to do", () => {
    expect(unlockLine({ pub: first(), priv: first(), wallet: true })).toMatch(/your wallet may ask you to sign once/);
  });
  it("on a retry: says it is normal, that it keeps trying, and that nothing is needed (never 'relayer' or attempt numbers)", () => {
    for (const x of [
      { pub: first(1), priv: first(), wallet: true },
      { pub: idle, priv: first(3), wallet: false },
      { pub: first(2), priv: idle, wallet: false },
    ]) {
      const line = unlockLine(x)!;
      expect(line).toBe(UNLOCK_RETRY);
      expect(line).toMatch(/nothing to do/i);
      expect(line).not.toMatch(/relayer|attempt|\d/);
    }
  });
});
