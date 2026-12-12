import { describe, expect, it } from "vitest";
import { createPresealer, presealKey } from "./preseal";

type Enc = { handles: string[]; inputProof: string };
const deferred = () => {
  let resolve!: (v: Enc) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<Enc>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
};
const enc = (tag: string): Enc => ({ handles: [tag], inputProof: `0x${tag}` });

describe("presealKey: one key per account, creature and exact values", () => {
  it("ignores the account's letter case and changes with any value", () => {
    expect(presealKey("0xAbC", 4, [4, 4, 4, 4, 0])).toBe(presealKey("0xabc", 4, [4, 4, 4, 4, 0]));
    expect(presealKey("0xabc", 4, [4, 4, 4, 4, 0])).not.toBe(presealKey("0xabc", 4, [4, 4, 4, 4, 1]));
    expect(presealKey("0xabc", 4, [4, 4, 4, 4, 0])).not.toBe(presealKey("0xabc", 5, [4, 4, 4, 4, 0]));
  });
});

describe("presealer: encrypts the setup on screen ahead of the click", () => {
  it("hands the sealed inputs to the battle once, for the same key only", async () => {
    const p = createPresealer<Enc>();
    p.want("a", async () => enc("a"));
    expect(p.take("b")).toBeNull();
    await expect(p.take("a")).resolves.toEqual(enc("a"));
    expect(p.take("a")).toBeNull();
  });
  it("runs one encryption at a time: a newer setup waits, the older one is dropped when it was never started", async () => {
    const p = createPresealer<Enc>();
    const first = deferred();
    let started: string[] = [];
    p.want("a", () => (started.push("a"), first.promise));
    p.want("b", async () => (started.push("b"), enc("b")));
    p.want("c", async () => (started.push("c"), enc("c")));
    expect(started).toEqual(["a"]);
    first.resolve(enc("a"));
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(["a", "c"]);
    await expect(p.take("c")).resolves.toEqual(enc("c"));
    started = [];
  });
  it("a click on a setup still waiting in line starts nothing twice: take returns null and the battle encrypts itself", () => {
    const p = createPresealer<Enc>();
    p.want("a", () => new Promise<Enc>(() => {}));
    p.want("b", async () => enc("b"));
    expect(p.take("b")).toBeNull();
  });
  it("asks again for the same key do nothing", () => {
    const p = createPresealer<Enc>();
    let runs = 0;
    p.want("a", async () => (runs++, enc("a")));
    p.want("a", async () => (runs++, enc("a")));
    expect(runs).toBe(1);
  });
  it("forgets a failed encryption (the battle then encrypts itself)", async () => {
    const p = createPresealer<Enc>();
    const d = deferred();
    p.want("a", () => d.promise);
    d.reject(new Error("relayer down"));
    await Promise.resolve();
    await Promise.resolve();
    expect(p.take("a")).toBeNull();
  });
  it("clear drops everything", () => {
    const p = createPresealer<Enc>();
    p.want("a", async () => enc("a"));
    p.clear();
    expect(p.take("a")).toBeNull();
  });
});
