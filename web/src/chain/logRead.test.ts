// Event logs are asked from RPCs that keep the chain's history, in order, each call falling through to the next one:
// a public node that prunes old receipts ("pruned history unavailable") must not end a scan another node can serve.
import { describe, expect, it, vi } from "vitest";
import { createLogReader, isRangeRefusal } from "./logRead";

const pruned = Object.assign(new Error("could not coalesce error"), { error: { code: 4444, message: "pruned history unavailable" } });
const limited = new Error('eth_getLogs is limited to a 10,000 range');
const net = new Error("Failed to fetch");

function reader(urls: string[], t = { now: 0 }) {
  return createLogReader({ urls, now: () => t.now, coolMs: 30_000 });
}

describe("log reads over the history RPCs", () => {
  it("the first RPC that answers wins; the others are not asked", async () => {
    const r = reader(["a", "b", "c"]);
    const run = vi.fn(async (url: string) => `logs of ${url}`);
    expect(await r.read(run)).toBe("logs of a");
    expect(run.mock.calls.map((c) => c[0])).toEqual(["a"]);
  });

  it("pruned history on one node falls through to the next", async () => {
    const r = reader(["a", "b", "c"]);
    const run = vi.fn(async (url: string) => {
      if (url === "a") throw pruned;
      return url;
    });
    expect(await r.read(run)).toBe("b");
    // a refusal about the range is about this request, not the node: it is asked first again next time
    await r.read(run);
    expect(run.mock.calls.map((c) => c[0])).toEqual(["a", "b", "a", "b"]);
  });

  it("a node that is unreachable or rate limited is asked last for a while", async () => {
    const t = { now: 1_000 };
    const r = reader(["a", "b"], t);
    const run = vi.fn(async (url: string) => {
      if (url === "a") throw net;
      return url;
    });
    expect(await r.read(run)).toBe("b");
    expect(await r.read(run)).toBe("b");
    expect(run.mock.calls.map((c) => c[0])).toEqual(["a", "b", "b"]);
    t.now += 31_000;
    await r.read(run);
    expect(run.mock.calls.map((c) => c[0])).toEqual(["a", "b", "b", "a", "b"]);
  });

  it("when every node fails, a refusal about the range is the error thrown (the caller then asks a smaller window)", async () => {
    const r = reader(["a", "b", "c"]);
    const run = vi.fn(async (url: string) => {
      throw url === "a" ? net : url === "b" ? limited : pruned;
    });
    await expect(r.read(run)).rejects.toBe(limited);
    // without one, the last error
    const run2 = vi.fn(async (url: string) => {
      throw url === "c" ? pruned : net;
    });
    await expect(reader(["a", "b", "c"]).read(run2)).rejects.toBe(pruned);
  });

  it("a cooling node is still asked when it is the only one left", async () => {
    const r = reader(["a"]);
    let fail = true;
    const run = vi.fn(async (url: string) => {
      if (fail) throw net;
      return url;
    });
    await expect(r.read(run)).rejects.toBe(net);
    fail = false;
    expect(await r.read(run)).toBe("a");
  });

  it("knows a range refusal from other errors", () => {
    expect(isRangeRefusal(limited)).toBe(true);
    expect(isRangeRefusal(new Error("Requested range is over limit of 100"))).toBe(true);
    expect(isRangeRefusal(new Error("query returned more than 10000 results"))).toBe(true);
    expect(isRangeRefusal(pruned)).toBe(false);
    expect(isRangeRefusal(net)).toBe(false);
  });
});
