// The ticket run's sending order: a guest sends every planned transaction back to back (fixed gas for a buy whose
// operator block is not mined yet), a browser wallet waits for each receipt; a failure stops the run on its step.
import type { TransactionReceipt } from "ethers";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../fhe/api", () => ({ decryptPrivate: vi.fn(), pickClear: vi.fn(), withDecryptRetry: vi.fn() }));
vi.mock("../decrypt", () => ({ getSettlement: vi.fn(), publicProof: vi.fn() }));

const { BUY_GAS_FIXED, CALL_BUY_GAS_FIXED, runTicket } = await import("./flows");
type Deps = Parameters<typeof runTicket>[1];
type Plan = Parameters<typeof runTicket>[0];

const DEPOSIT = { depositId: 5, paid: "0xpaid" as const };

/** Fake chain: every call is logged in order; `fail` makes one call of one step throw. */
function fake(backToBack: boolean, fail?: { at: "prepare" | "send" | "receipt" | "proof"; step: string }) {
  const log: string[] = [];
  const marks: [string, string, string | undefined][] = [];
  const sent: { step: string; gas: bigint }[] = [];
  const stepOf = (data: string) => data.replace("data:", "");
  const boom = (at: string, step: string) => {
    if (fail && fail.at === at && fail.step === step) throw new Error(`${at} ${step} failed`);
  };
  const d: Deps = {
    backToBack,
    encode: (step) => ({ to: "0xvault", data: `data:${step}` }),
    prepare: vi.fn(async (step: string) => {
      log.push(`prepare ${step}`);
      boom("prepare", step);
      return { to: "0xvault", data: `data:${step}`, gas: 100_000n };
    }),
    send: vi.fn(async (p) => {
      const step = stepOf(p.data);
      log.push(`send ${step}`);
      boom("send", step);
      sent.push({ step, gas: p.gas });
      return `0xhash-${step}`;
    }),
    receipt: vi.fn(async (hash: string) => {
      const step = hash.replace("0xhash-", "");
      log.push(`receipt ${step}`);
      boom("receipt", step);
      return { hash, blockNumber: 1 } as unknown as TransactionReceipt;
    }),
    deposit: (r) => ((r as unknown as { hash: string }).hash === "0xhash-buy" ? DEPOSIT : null),
    proof: vi.fn(async (paid) => {
      log.push(`proof ${paid}`);
      boom("proof", "confirm");
      return { value: true, cleartexts: "0xclear" as const, proof: "0xproof" as const };
    }),
    on: (id, state, hash) => {
      marks.push([id, state, hash]);
    },
  };
  /** The last state each step was marked with. */
  const last = () => Object.fromEntries(marks.map(([id, state]) => [id, state]));
  return { d, log, sent, marks, last };
}

const FULL: Plan = ["faucet", "operator", "buy", "proof"];

describe("runTicket for a guest (back to back)", () => {
  it("sends drip, operator and buy before the first receipt wait; the buy gets the fixed gas", async () => {
    const f = fake(true);
    await expect(runTicket(FULL, f.d)).resolves.toEqual({ paid: true });
    const firstReceipt = f.log.findIndex((l) => l.startsWith("receipt"));
    expect(f.log.slice(0, firstReceipt).filter((l) => l.startsWith("send"))).toEqual(["send faucet", "send operator", "send buy"]);
    // the buy is never estimated while the operator block of this run is unmined
    expect(f.log).not.toContain("prepare buy");
    expect(f.sent.find((s) => s.step === "buy")!.gas).toBe(BUY_GAS_FIXED);
    expect(BUY_GAS_FIXED).toBe(2_500_000n);
    // receipts in order, then the proof and the confirm
    expect(f.log.slice(firstReceipt)).toEqual(["receipt faucet", "receipt operator", "receipt buy", "proof 0xpaid", "prepare confirm", "send confirm", "receipt confirm"]);
    expect(f.last()).toEqual({ faucet: "done", operator: "done", buy: "done", proof: "done" });
    // the hash is known per step (the proof step carries the confirm's)
    expect(f.marks).toContainEqual(["buy", "done", "0xhash-buy"]);
    expect(f.marks).toContainEqual(["proof", "done", "0xhash-confirm"]);
  });

  it("with nothing unmined before it, the buy is estimated as usual", async () => {
    const f = fake(true);
    await runTicket(["buy", "proof"], f.d);
    expect(f.log.slice(0, 2)).toEqual(["prepare buy", "send buy"]);
    expect(f.sent[0]!.gas).toBe(100_000n);
  });

  it("the confirm is sent with the proof of the bought deposit", async () => {
    const f = fake(true);
    await runTicket(["operator", "buy", "proof"], f.d);
    expect(f.d.prepare).toHaveBeenCalledWith("confirm", [5, "0xclear", "0xproof"]);
  });

  for (const fail of [
    { at: "prepare", step: "faucet", failed: "faucet", sends: [] },
    { at: "send", step: "operator", failed: "operator", sends: ["faucet"] },
    { at: "send", step: "buy", failed: "buy", sends: ["faucet", "operator"] },
    { at: "receipt", step: "operator", failed: "operator", sends: ["faucet", "operator", "buy"] },
    { at: "receipt", step: "buy", failed: "buy", sends: ["faucet", "operator", "buy"] },
    { at: "proof", step: "confirm", failed: "proof", sends: ["faucet", "operator", "buy"] },
    { at: "receipt", step: "confirm", failed: "proof", sends: ["faucet", "operator", "buy", "confirm"] },
  ] as const) {
    it(`a failure at ${fail.at} of ${fail.step} marks ${fail.failed} failed and sends nothing further`, async () => {
      const f = fake(true, fail);
      await expect(runTicket(FULL, f.d)).rejects.toThrow(`${fail.at} ${fail.step} failed`);
      expect(f.sent.map((s) => s.step)).toEqual(fail.sends);
      expect(f.last()[fail.failed]).toBe("failed");
      // steps after the failed one that were not sent yet were never started (one already sent shows its own outcome)
      const sentSteps: readonly string[] = fail.sends;
      const after = FULL.slice(FULL.indexOf(fail.failed) + 1).filter((id) => !sentSteps.includes(id));
      for (const id of after) expect(f.last()[id] ?? "todo").toBe("todo");
    });
  }
});

describe("runTicket for a browser wallet (strictly serial)", () => {
  it("each send waits for the previous receipt; every transaction is estimated", async () => {
    const f = fake(false);
    await expect(runTicket(FULL, f.d)).resolves.toEqual({ paid: true });
    expect(f.log).toEqual([
      "prepare faucet",
      "send faucet",
      "receipt faucet",
      "prepare operator",
      "send operator",
      "receipt operator",
      "prepare buy",
      "send buy",
      "receipt buy",
      "proof 0xpaid",
      "prepare confirm",
      "send confirm",
      "receipt confirm",
    ]);
    expect(f.sent.every((s) => s.gas === 100_000n)).toBe(true);
  });

  for (const fail of [
    { at: "prepare", step: "operator", failed: "operator", sends: ["faucet"] },
    { at: "receipt", step: "faucet", failed: "faucet", sends: ["faucet"] },
    { at: "receipt", step: "operator", failed: "operator", sends: ["faucet", "operator"] },
    { at: "send", step: "buy", failed: "buy", sends: ["faucet", "operator"] },
    { at: "prepare", step: "confirm", failed: "proof", sends: ["faucet", "operator", "buy"] },
  ] as const) {
    it(`a failure at ${fail.at} of ${fail.step} marks ${fail.failed} failed and sends nothing further`, async () => {
      const f = fake(false, fail);
      await expect(runTicket(FULL, f.d)).rejects.toThrow(`${fail.at} ${fail.step} failed`);
      expect(f.sent.map((s) => s.step)).toEqual(fail.sends);
      expect(f.last()[fail.failed]).toBe("failed");
      const after = FULL.slice(FULL.indexOf(fail.failed) + 1);
      for (const id of after) expect(f.last()[id] ?? "todo").toBe("todo");
    });
  }
});

describe("runTicket resuming a pending ticket", () => {
  it("goes straight to the proof of the pending deposit", async () => {
    const f = fake(false);
    await runTicket(["proof"], f.d, DEPOSIT);
    expect(f.log).toEqual(["proof 0xpaid", "prepare confirm", "send confirm", "receipt confirm"]);
  });
  it("a buy receipt without a deposit fails the buy step", async () => {
    const f = fake(false);
    f.d.deposit = () => null;
    await expect(runTicket(["buy", "proof"], f.d)).rejects.toThrow("no deposit");
    expect(f.last().buy).toBe("failed");
    expect(f.log).not.toContain("send confirm");
  });
  it("a proof step without a deposit is refused before anything is sent", async () => {
    const f = fake(false);
    await expect(runTicket(["proof"], f.d)).rejects.toThrow();
    expect(f.sent).toEqual([]);
  });
});

describe("runTicket: the site sends a browser wallet's confirm", () => {
  it("with the relay, the wallet sends no confirm; the proof step carries the relayed hash", async () => {
    const f = fake(false);
    const relay = vi.fn(async () => "0xhash-relayed");
    f.d.relayConfirm = relay;
    f.d.receipt = vi.fn(async (hash: string) => {
      f.log.push(`receipt ${hash.replace("0xhash-", "")}`);
      return { hash, blockNumber: 1 } as unknown as TransactionReceipt;
    });
    await expect(runTicket(FULL, f.d)).resolves.toEqual({ paid: true });
    expect(relay).toHaveBeenCalledWith(DEPOSIT, { value: true, cleartexts: "0xclear", proof: "0xproof" });
    expect(f.sent.map((s) => s.step)).toEqual(["faucet", "operator", "buy"]);
    expect(f.log).not.toContain("prepare confirm");
    expect(f.log.slice(-2)).toEqual(["proof 0xpaid", "receipt relayed"]);
    expect(f.marks).toContainEqual(["proof", "active", "0xhash-relayed"]);
    expect(f.marks).toContainEqual(["proof", "done", "0xhash-relayed"]);
  });

  for (const [name, relay] of [
    ["refuses", async () => null],
    ["throws", async () => Promise.reject(new Error("offline"))],
  ] as const) {
    it(`the relay ${name}: the wallet sends confirm as before`, async () => {
      const f = fake(false);
      f.d.relayConfirm = vi.fn(relay);
      await expect(runTicket(FULL, f.d)).resolves.toEqual({ paid: true });
      expect(f.log.slice(-4)).toEqual(["proof 0xpaid", "prepare confirm", "send confirm", "receipt confirm"]);
      expect(f.last().proof).toBe("done");
    });
  }

  it("a guest (no relay) is unchanged: it sends its own confirm", async () => {
    const f = fake(true);
    await runTicket(FULL, f.d);
    expect(f.d.relayConfirm).toBeUndefined();
    expect(f.sent.map((s) => s.step)).toEqual(["faucet", "operator", "buy", "confirm"]);
  });

  it("finishing a pending ticket goes through the relay too", async () => {
    const f = fake(false);
    f.d.relayConfirm = vi.fn(async () => "0xhash-relayed");
    await runTicket(["proof"], f.d, DEPOSIT);
    expect(f.d.relayConfirm).toHaveBeenCalledWith(DEPOSIT, expect.objectContaining({ proof: "0xproof" }));
    expect(f.sent).toEqual([]);
  });

  it("a relayed confirm that reverts fails the proof step", async () => {
    const f = fake(false, { at: "receipt", step: "relayed" });
    f.d.relayConfirm = vi.fn(async () => "0xhash-relayed");
    await expect(runTicket(FULL, f.d)).rejects.toThrow("receipt relayed failed");
    expect(f.last().proof).toBe("failed");
  });
});

describe("runTicket on a 'call' vault (the price encrypted in the browser, one buy transaction)", () => {
  const ENC = ["0xvault", "0xhandle", "0xinputproof", "0x"];
  const withEncrypt = (f: ReturnType<typeof fake>, fail = false) => {
    f.d.encryptBuy = vi.fn(async () => {
      f.log.push("encrypt");
      if (fail) throw new Error("encrypt failed");
      return ENC;
    });
  };

  it("a guest: the encryption first, then the drip and the buy back to back; the buy gets the call's fixed gas", async () => {
    const f = fake(true);
    withEncrypt(f);
    await expect(runTicket(["faucet", "buy", "proof"], f.d)).resolves.toEqual({ paid: true });
    expect(f.log.slice(0, 4)).toEqual(["encrypt", "prepare faucet", "send faucet", "send buy"]);
    expect(f.log).not.toContain("prepare buy");
    expect(f.sent.find((s) => s.step === "buy")!.gas).toBe(CALL_BUY_GAS_FIXED);
    expect(CALL_BUY_GAS_FIXED).toBe(3_600_000n);
    // above the largest measured transfer-and-call (3.32M gas from the web app) even before sendPrepared's 30 %
    expect(CALL_BUY_GAS_FIXED > 3_330_000n).toBe(true);
    expect(f.sent.map((s) => s.step)).toEqual(["faucet", "buy", "confirm"]);
    // the buy step shows "encrypting" before anything is sent, then the usual states
    expect(f.marks[0]).toEqual(["buy", "encrypting", undefined]);
    expect(f.last()).toEqual({ faucet: "done", buy: "done", proof: "done" });
  });

  it("with nothing unmined before it, the buy is estimated with the encrypted arguments", async () => {
    const f = fake(true);
    withEncrypt(f);
    await runTicket(["buy", "proof"], f.d);
    expect(f.d.prepare).toHaveBeenCalledWith("buy", ENC);
    expect(f.log.slice(0, 3)).toEqual(["encrypt", "prepare buy", "send buy"]);
  });

  it("a browser wallet sends exactly one transaction itself (the buy); the site sends the confirm", async () => {
    const f = fake(false);
    withEncrypt(f);
    f.d.relayConfirm = vi.fn(async () => "0xhash-relayed");
    f.d.receipt = vi.fn(async (hash: string) => ({ hash, blockNumber: 1 }) as unknown as TransactionReceipt);
    await expect(runTicket(["buy", "proof"], f.d)).resolves.toEqual({ paid: true });
    expect(f.sent.map((s) => s.step)).toEqual(["buy"]);
    expect(f.d.prepare).toHaveBeenCalledWith("buy", ENC);
    expect(f.d.relayConfirm).toHaveBeenCalledWith(DEPOSIT, expect.objectContaining({ proof: "0xproof" }));
    expect(f.marks).toContainEqual(["proof", "done", "0xhash-relayed"]);
  });

  it("a payment that did not arrive (paid false at the proof) is reported as before, after the confirm", async () => {
    const f = fake(true);
    withEncrypt(f);
    f.d.proof = vi.fn(async () => ({ value: false, cleartexts: "0xclear" as const, proof: "0xproof" as const }));
    await expect(runTicket(["buy", "proof"], f.d)).resolves.toEqual({ paid: false });
    expect(f.sent.map((s) => s.step)).toEqual(["buy", "confirm"]);
  });

  it("a failed encryption fails the buy step and sends nothing (not even the drip)", async () => {
    const f = fake(true);
    withEncrypt(f, true);
    await expect(runTicket(["faucet", "buy", "proof"], f.d)).rejects.toThrow("encrypt failed");
    expect(f.sent).toEqual([]);
    expect(f.last().buy).toBe("failed");
    expect(f.last().faucet ?? "todo").toBe("todo");
  });

  it("resuming a pending ticket encrypts nothing", async () => {
    const f = fake(false);
    withEncrypt(f);
    await runTicket(["proof"], f.d, DEPOSIT);
    expect(f.d.encryptBuy).not.toHaveBeenCalled();
  });

  it("without encryptBuy the operator route is unchanged (buyTicket takes no arguments)", async () => {
    const f = fake(false);
    await runTicket(FULL, f.d);
    expect(f.d.prepare).toHaveBeenCalledWith("buy", []);
  });
});
