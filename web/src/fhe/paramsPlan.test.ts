import { describe, expect, it } from "vitest";
import { bytesMatch, fallbackAfter, parseKeyUrl, parseManifest, planParams, type Manifest } from "./paramsPlan";

const RELAYER = "https://relayer.testnet.zama.org";
const keyurl = (pk = "111", crs = "222") => ({
  status: "succeeded",
  response: {
    fheKeyInfo: [{ fhePublicKey: { dataId: pk, urls: [`https://bucket/PublicKey/${pk}`] } }],
    crs: { "2048": { dataId: crs, urls: [`https://bucket/CRS/${crs}`] } },
  },
});
const manifest = (pk = "111", crs = "222", relayerUrl = RELAYER): Manifest =>
  parseManifest({
    relayerUrl,
    publicKey: { id: pk, file: "publicKey-aa.bin", bytes: 33018, sha256: "AA" },
    crs: { id: crs, file: "crs2048-bb.bin", bytes: 4571368, sha256: "bb", capacity: 2048 },
  })!;

describe("parseKeyUrl", () => {
  it("reads the first key and the 2048 CRS", () => {
    expect(parseKeyUrl(keyurl())).toEqual({ publicKey: { id: "111", url: "https://bucket/PublicKey/111" }, crs: { id: "222", url: "https://bucket/CRS/222" } });
  });
  it("rejects unexpected shapes", () => {
    expect(parseKeyUrl(null)).toBeNull();
    expect(parseKeyUrl({ response: {} })).toBeNull();
    expect(parseKeyUrl({ response: { fheKeyInfo: [{ fhePublicKey: { dataId: "1", urls: [] } }], crs: { "2048": { dataId: "2", urls: ["u"] } } } })).toBeNull();
  });
});

describe("parseManifest", () => {
  it("accepts a complete manifest and lowercases hashes", () => {
    expect(manifest().publicKey.sha256).toBe("aa");
  });
  it("rejects missing fields, wrong capacity and path tricks", () => {
    expect(parseManifest({})).toBeNull();
    expect(parseManifest({ ...manifest(), crs: { ...manifest().crs, capacity: 1024 } })).toBeNull();
    expect(parseManifest({ ...manifest(), publicKey: { ...manifest().publicKey, file: "../x.bin" } })).toBeNull();
  });
});

describe("planParams", () => {
  it("uses the bundled copy when both ids match what keyurl announces", () => {
    const plan = planParams({ announced: parseKeyUrl(keyurl()), manifest: manifest(), relayerUrl: RELAYER + "/" });
    expect(plan).toEqual({
      source: "bundled",
      publicKey: { id: "111", url: "/fhe/publicKey-aa.bin", bytes: 33018, sha256: "aa" },
      crs: { id: "222", url: "/fhe/crs2048-bb.bin", bytes: 4571368, sha256: "bb" },
    });
  });
  it("falls back to the announced URLs on a key rotation (either id)", () => {
    for (const [pk, crs] of [["999", "222"], ["111", "999"]] as const) {
      const plan = planParams({ announced: parseKeyUrl(keyurl(pk, crs)), manifest: manifest(), relayerUrl: RELAYER });
      expect(plan.source).toBe("relayer");
      if (plan.source === "relayer") expect([plan.publicKey.url, plan.crs.url]).toEqual([`https://bucket/PublicKey/${pk}`, `https://bucket/CRS/${crs}`]);
    }
  });
  it("never uses the bundled copy when keyurl cannot be read", () => {
    expect(planParams({ announced: null, manifest: manifest(), relayerUrl: RELAYER }).source).toBe("sdk");
  });
  it("ignores a copy made for another relayer, or no copy at all", () => {
    expect(planParams({ announced: parseKeyUrl(keyurl()), manifest: manifest("111", "222", "https://other"), relayerUrl: RELAYER }).source).toBe("relayer");
    expect(planParams({ announced: parseKeyUrl(keyurl()), manifest: null, relayerUrl: RELAYER }).source).toBe("relayer");
  });
});

describe("fallbackAfter", () => {
  it("bundled -> relayer -> sdk", () => {
    const announced = parseKeyUrl(keyurl());
    const bundled = planParams({ announced, manifest: manifest(), relayerUrl: RELAYER });
    const next = fallbackAfter(bundled, announced, "hash mismatch");
    expect(next.source).toBe("relayer");
    expect(fallbackAfter(next, announced, "network").source).toBe("sdk");
  });
});

describe("bytesMatch", () => {
  it("checks size and hash when known", () => {
    const f = { id: "1", url: "/x", bytes: 3, sha256: "ab" };
    expect(bytesMatch(f, { bytes: 3, sha256: "AB" })).toBe(true);
    expect(bytesMatch(f, { bytes: 4, sha256: "ab" })).toBe(false);
    expect(bytesMatch(f, { bytes: 3, sha256: "cd" })).toBe(false);
    expect(bytesMatch({ id: "1", url: "/x" }, { bytes: 10 })).toBe(true);
    expect(bytesMatch({ id: "1", url: "/x" }, { bytes: 0 })).toBe(false);
  });
});
