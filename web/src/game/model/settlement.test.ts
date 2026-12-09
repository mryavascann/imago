import { describe, expect, it } from "vitest";
import type { Hex } from "../types";
import { buildSettlement, classFromBits, clearToNumber, decodeSettlementCleartexts, encodeSettlementCleartexts, settlementFromClear } from "./settlement";

const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

describe("settlement cleartexts", () => {
  it("encode as the contract decodes: (bool, bool) and (bool, bool, bool, bool, uint8)", () => {
    const plain = { won: true, valid: true };
    const p = encodeSettlementCleartexts(plain);
    expect(p.length).toBe(2 + 2 * 64);
    expect(decodeSettlementCleartexts(p, false)).toEqual(plain);

    const evolved = { won: false, valid: true, evolution: { radiant: false, elementRight: true, element: 3 } };
    const e = encodeSettlementCleartexts(evolved);
    expect(e.length).toBe(2 + 5 * 64);
    expect(e.slice(-2)).toBe("03");
    expect(decodeSettlementCleartexts(e, true)).toEqual(evolved);
  });

  it("reads per-handle clear values in settlement order, whatever their shape and key case", () => {
    const handles = [h(0xa), h(0xb)];
    expect(settlementFromClear(handles, { [h(0xa).toUpperCase().replace("0X", "0x")]: true, [h(0xb)]: 0n })).toEqual({ won: true, valid: false });
    const five = [h(1), h(2), h(3), h(4), h(5)];
    expect(settlementFromClear(five, { [h(1)]: 1n, [h(2)]: true, [h(3)]: false, [h(4)]: "true", [h(5)]: 2n })).toEqual({
      won: true,
      valid: true,
      evolution: { radiant: false, elementRight: true, element: 2 },
    });
    expect(() => settlementFromClear([h(1)], {})).toThrow();
    expect(() => settlementFromClear(handles, { [h(0xa)]: true })).toThrow(/no value/);
  });

  it("builds the settlement only when the relayer's encoding matches its values", () => {
    const handles = [h(1), h(2)];
    const ok = buildSettlement(9, handles, {
      clearValues: { [h(1)]: false, [h(2)]: true },
      abiEncodedClearValues: encodeSettlementCleartexts({ won: false, valid: true }),
      decryptionProof: "0x1234",
    });
    expect(ok.values).toEqual({ won: false, valid: true });
    expect(ok.proof).toBe("0x1234");
    expect(() =>
      buildSettlement(9, handles, {
        clearValues: { [h(1)]: true, [h(2)]: true },
        abiEncodedClearValues: encodeSettlementCleartexts({ won: false, valid: true }),
        decryptionProof: "0x",
      }),
    ).toThrow(/does not match/);
  });

  it("maps the two public bits to the class", () => {
    expect(classFromBits(true, true)).toBe("radiant");
    expect(classFromBits(false, true)).toBe("plain");
    expect(classFromBits(false, false)).toBe("scarred");
    expect(clearToNumber(7n)).toBe(7);
    expect(() => clearToNumber("x")).toThrow();
  });
});
