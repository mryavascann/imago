import { describe, expect, it } from "vitest";
import { SIGN_LINE, signProblem, signSlowLine, UNLOCK_RETRY, UNLOCK_SLOW, unlockView } from "./unlockWords";

const idle = { waiting: false };
const first = () => ({ waiting: true });
const view = (x: Partial<Parameters<typeof unlockView>[0]>) =>
  unlockView({ pub: idle, priv: idle, sign: { asking: false, seconds: 0, sinceLast: 0 }, wallet: null, waited: 0, waitedAll: 0, privFailed: false, resultKnown: false, ...x });
const asking = (seconds: number, sinceLast = seconds) => ({ asking: true, seconds, sinceLast });

describe("unlockView: waiting for the network", () => {
  it("says nothing when nothing is being unlocked", () => {
    expect(view({})).toEqual({ line: null, more: null, askAgain: false, tryNow: false, skip: false });
  });
  it("names what is being unlocked, in one line for both", () => {
    expect(view({ pub: first() }).line).toBe("Unlocking the result of your battle… Usually 10-15 seconds.");
    expect(view({ priv: first() }).line).toBe("Unlocking your battle signs… Usually 10-15 seconds.");
    expect(view({ pub: first(), priv: first(), wallet: "Phantom" }).line).toBe("Unlocking the result and your battle signs… Usually 10-15 seconds.");
  });
  it("from 25 s: says it is slow and offers fresh requests; a healthy battle (up to 16 s) never sees it", () => {
    expect(view({ pub: first(), waited: 16 }).tryNow).toBe(false);
    expect(view({ pub: first(), waited: 25 })).toMatchObject({ line: UNLOCK_SLOW, tryNow: true });
  });
  it("from 40 s with the result known: the result without the signs (also right after 'Try again now')", () => {
    expect(view({ priv: first(), waited: 39, waitedAll: 39, resultKnown: true }).skip).toBe(false);
    expect(view({ priv: first(), waited: 2, waitedAll: 41, resultKnown: true }).skip).toBe(true);
    expect(view({ pub: first(), priv: first(), waited: 60, waitedAll: 60 }).skip).toBe(false); // no result to skip to
  });
  it("a failed private view still leads to the result, at once", () => {
    expect(view({ privFailed: true, resultKnown: true }).skip).toBe(true);
  });
});

describe("unlockView: waiting for the wallet's signature", () => {
  it("says exactly that at once, also while the result is still being unlocked or asked again", () => {
    for (const pub of [idle, first()]) expect(view({ pub, priv: first(), sign: asking(0), wallet: "Phantom" }).line).toBe(SIGN_LINE);
  });
  it("offers to ask again after a few seconds, then the way to the result and a tested wallet", () => {
    const at = (s: number) => view({ priv: first(), sign: asking(s), wallet: "Phantom", resultKnown: true });
    expect(at(1)).toMatchObject({ askAgain: false, skip: false, more: null });
    expect(at(6)).toMatchObject({ askAgain: true, skip: false });
    expect(at(15)).toMatchObject({ askAgain: true, skip: true });
    // just asked again: the way to the result stays
    expect(view({ priv: first(), sign: asking(20, 1), wallet: "Phantom", resultKnown: true })).toMatchObject({ askAgain: false, skip: true });
    expect(at(15).more).toBe("No window? Ask again, or close and reopen Phantom. Tested with MetaMask and Phantom (in Phantom, turn on Testnet Mode).");
    expect(signSlowLine("Rabby")).toContain("Tested with MetaMask and Phantom (in Phantom, turn on Testnet Mode).");
    expect(signSlowLine("MetaMask")).not.toMatch(/tested with/i);
  });
  it("time spent on the signature is not network time: no 'slow' line for it", () => {
    expect(view({ priv: first(), sign: asking(60), wallet: "Phantom", waited: 60, waitedAll: 60 }).tryNow).toBe(false);
  });
  it("a guest signs without a window: never told to open a wallet", () => {
    expect(view({ priv: first(), sign: asking(3), wallet: null })).toMatchObject({ line: "Unlocking your battle signs… Usually 10-15 seconds.", askAgain: false });
  });
});

describe("signProblem: the signature did not come", () => {
  it("declined, refused by the wallet, no account, wrong network: each in plain words with a way on", () => {
    expect(signProblem("rejected", "x", "Phantom")!.message).toMatch(/You declined the signature/);
    const refused = signProblem("wallet", "SIGNING_FAILED …", "Phantom")!;
    expect(refused.message).toMatch(/^Phantom could not sign/);
    expect(refused.message).toMatch(/Tested with MetaMask and Phantom \(in Phantom, turn on Testnet Mode\)\.$/);
    expect(refused.actions).toContain("retry");
    expect(signProblem("wallet", "x", "MetaMask")!.message).not.toMatch(/tested with/i);
    expect(signProblem("wallet", "Your wallet is not on Sepolia.", "Phantom")!.actions).toContain("switch-network");
    expect(signProblem("no-wallet", "Your wallet is locked.", "Phantom")!.message).toBe("Your wallet is locked.");
    expect(signProblem("timeout", "x", "Phantom")).toBeNull();
  });
  it("no internal words, no apologies, no count of signatures anywhere", () => {
    const all = [SIGN_LINE, signSlowLine("Phantom"), UNLOCK_RETRY, UNLOCK_SLOW, signProblem("rejected", "x", "P")!.message, signProblem("wallet", "x", "P")!.message];
    for (const t of all) expect(t).not.toMatch(/relayer|attempt|sorry|permit|once|twice|one signature|\d/i);
  });
});
