import { describe, expect, it } from "vitest";
import { createFreshness, justCreated, noteCreated, noteReceipt, PIN_MS, pinFor, readFresh, type BlockTag } from "./fresh";

const revert = (name: string) => Object.assign(new Error(`execution reverted: ${name}`), { revert: name });
const isRevert = (e: unknown) => !!(e as { revert?: string }).revert;
const noSleep = async () => undefined;

describe("reads after our own transactions", () => {
  it("pins reads to the last own receipt for a while, then reads at latest again", () => {
    const f = createFreshness();
    expect(pinFor(f, 1000)).toBeNull();
    noteReceipt(f, 500, 1000);
    expect(pinFor(f, 1000 + PIN_MS - 1)).toBe(500);
    expect(pinFor(f, 1000 + PIN_MS)).toBeNull();
    noteReceipt(f, 499, 2000); // an older receipt never lowers the floor
    expect(pinFor(f, 2000)).toBe(500);
    noteReceipt(f, 510, 3000);
    expect(pinFor(f, 3000)).toBe(510);
  });

  it("retries a lagging node (pinned block unknown) until it answers", async () => {
    let calls = 0;
    const tags: BlockTag[] = [];
    const lags: boolean[] = [];
    const v = await readFresh(
      async (tag) => {
        tags.push(tag);
        if (++calls < 3) throw new Error("header not found");
        return "creature #36";
      },
      { pin: 500, isRevert, isFreshNotFound: () => false, onLag: (l) => lags.push(l), sleep: noSleep },
    );
    expect(v).toBe("creature #36");
    expect(tags).toEqual([500, 500, 500]);
    expect(lags).toEqual([true, false]);
  });

  it("retries 'no such creature' for an id we just created, and shows any other revert at once", async () => {
    const f = createFreshness();
    noteCreated(f, "creature", 36, 0);
    expect(justCreated(f, "creature", 36, 1000)).toBe(true);
    expect(justCreated(f, "creature", 35, 1000)).toBe(false);
    let calls = 0;
    const v = await readFresh(
      async () => {
        if (++calls < 4) throw revert("UnknownCreature");
        return 36;
      },
      { pin: null, isRevert, isFreshNotFound: (e) => (e as { revert?: string }).revert === "UnknownCreature", sleep: noSleep },
    );
    expect(v).toBe(36);
    await expect(
      readFresh(
        async () => {
          throw revert("NotOwner");
        },
        { pin: 500, isRevert, isFreshNotFound: () => false, sleep: noSleep },
      ),
    ).rejects.toThrow("NotOwner");
  });

  it("does not retry network errors when nothing is pinned (the RPC layer handles those), and ends with one read at latest", async () => {
    await expect(
      readFresh(
        async () => {
          throw new Error("boom");
        },
        { pin: null, isRevert, isFreshNotFound: () => false, sleep: noSleep },
      ),
    ).rejects.toThrow("boom");
    const tags: BlockTag[] = [];
    const v = await readFresh(
      async (tag) => {
        tags.push(tag);
        if (tag !== "latest") throw new Error("missing trie node");
        return "ok";
      },
      { pin: 500, isRevert, isFreshNotFound: () => false, tries: 3, sleep: noSleep },
    );
    expect(v).toBe("ok");
    expect(tags).toEqual([500, 500, 500, "latest"]);
  });
});
