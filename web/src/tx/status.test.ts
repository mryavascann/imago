import { describe, expect, it } from "vitest";
import { advance, fail, pendingSlot, runningTime, startAction, visiblePhases, type KV } from "./status";

function memoryKV(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe("action status", () => {
  it("moves forward and records time per phase", () => {
    let s = startAction("encrypting", 0);
    s = advance(s, "awaiting-signature", {}, 1500);
    s = advance(s, "sent", { txHash: "0xabc" }, 4000);
    s = advance(s, "confirmed", { blockNumber: 7 }, 16_000);
    s = advance(s, "decrypting", {}, 16_000);
    s = advance(s, "done", {}, 19_000);
    expect(s.phase).toBe("done");
    expect(s.txHash).toBe("0xabc");
    expect(s.blockNumber).toBe(7);
    expect(s.durations).toEqual({ encrypting: 1500, "awaiting-signature": 2500, sent: 12_000, confirmed: 0, decrypting: 3000 });
  });

  it("can skip phases but never go back", () => {
    let s = startAction("awaiting-signature", 0);
    s = advance(s, "confirmed", {}, 10);
    expect(() => advance(s, "sent")).toThrow(/Cannot go back/);
    s = advance(s, "done", {}, 20);
    expect(() => advance(s, "failed")).toThrow(/already done/);
  });

  it("remembers where it failed", () => {
    const s = fail(advance(startAction("encrypting", 0), "sent", { txHash: "0x1" }, 5), "reverted", "tx", 9);
    expect(s.phase).toBe("failed");
    expect(s.failedAt).toBe("sent");
    expect(s.error).toBe("reverted");
  });

  it("lists visible phases", () => {
    expect(visiblePhases("encrypting", true)).toEqual(["encrypting", "awaiting-signature", "sent", "confirmed", "decrypting", "done"]);
    expect(visiblePhases("awaiting-signature", false)).toEqual(["awaiting-signature", "sent", "confirmed", "done"]);
  });
});

describe("pendingSlot", () => {
  it("round-trips records with bigint and drops other versions", () => {
    const kv = memoryKV();
    const slot = pendingSlot<{ id: bigint; s: ReturnType<typeof startAction> }>("t", 1, kv);
    slot.save({ id: 12345678901234567890n, s: startAction("sent", 1) });
    expect(slot.load()).toEqual({ id: 12345678901234567890n, s: startAction("sent", 1) });
    expect(pendingSlot("t", 2, kv).load()).toBeNull();
    slot.clear();
    expect(slot.load()).toBeNull();
  });

  it("survives garbage in storage", () => {
    const kv = memoryKV();
    kv.setItem("imago:pending:x", "{not json");
    expect(pendingSlot("x", 1, kv).load()).toBeNull();
  });

  it("storage full or blocked: save and clear do not throw (the flow still ends its busy state)", () => {
    const boom = () => {
      throw new DOMException("QuotaExceededError");
    };
    const slot = pendingSlot<{ a: number }>("full", 1, { getItem: () => null, setItem: boom, removeItem: boom });
    expect(() => slot.save({ a: 1 })).not.toThrow();
    expect(() => slot.clear()).not.toThrow();
  });
});

describe("runningTime: the active step's counter", () => {
  it("counts from the first second, in minutes once the seconds stop saying anything", () => {
    expect([0, 1, 12, 99, 100, 185].map(runningTime)).toEqual(["", "1 s", "12 s", "99 s", "1 min", "3 min"]);
  });
});
