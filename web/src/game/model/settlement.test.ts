import { evolutionCode } from "@imago/rules";
import { describe, expect, it } from "vitest";
import type { Hex } from "../types";
import {
  buildSettlement,
  classFromBits,
  clearToBigInt,
  clearToNumber,
  decodeSettlementCleartexts,
  encodeSettlementCleartexts,
  evolutionFromCode,
  settlementFromClear,
} from "./settlement";

const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

describe("settlement cleartexts", () => {
  it("encode as the contract decodes: (bool, bool) and (bool, bool, uint8 evolution code)", () => {
    const plain = { won: true, valid: true };
    const p = encodeSettlementCleartexts(plain);
    expect(p.length).toBe(2 + 2 * 64);
    expect(decodeSettlementCleartexts(p, false)).toEqual(plain);

    // Plain Water: element 3, element right, affinity wrong (code from the rules engine)
    const code = evolutionCode({ element: 3, affinity: 1 }, 3, 2);
    expect(code).toBe(7);
    const evolved = { won: false, valid: true, evolution: evolutionFromCode(code) };
    const e = encodeSettlementCleartexts(evolved);
    expect(e.length).toBe(2 + 3 * 64);
    expect(e.slice(-2)).toBe("07");
    expect(decodeSettlementCleartexts(e, true)).toEqual(evolved);
    expect(evolved.evolution).toMatchObject({ element: 3, elementRight: true, radiant: false, class: "plain" });
  });

  it("decodes every class from the engine's evolution code", () => {
    for (let element = 0; element < 4; element++)
      for (let affinity = 0; affinity < 4; affinity++) {
        expect(evolutionFromCode(evolutionCode({ element, affinity }, element, affinity))).toMatchObject({ element, class: "radiant" });
        expect(evolutionFromCode(evolutionCode({ element, affinity }, element, (affinity + 1) % 4))).toMatchObject({ element, class: "plain" });
        expect(evolutionFromCode(evolutionCode({ element, affinity }, (element + 1) % 4, affinity))).toMatchObject({ element, class: "scarred" });
      }
  });

  it("reads per-handle clear values in settlement order, whatever their shape and key case", () => {
    const handles = [h(0xa), h(0xb)];
    expect(settlementFromClear(handles, { [h(0xa).toUpperCase().replace("0X", "0x")]: true, [h(0xb)]: 0n })).toEqual({ won: true, valid: false });
    const three = [h(1), h(2), h(3)];
    expect(settlementFromClear(three, { [h(1)]: 1n, [h(2)]: true, [h(3)]: 14n })).toEqual({
      won: true,
      valid: true,
      evolution: { code: 14, element: 2, elementRight: true, radiant: true, class: "radiant" },
    });
    expect(() => settlementFromClear([h(1)], {})).toThrow();
    expect(() => settlementFromClear([h(1), h(2), h(3), h(4), h(5)], {})).toThrow();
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
    const withCode = buildSettlement(10, [h(1), h(2), h(3)], {
      clearValues: { [h(1)]: true, [h(2)]: true, [h(3)]: 1n },
      abiEncodedClearValues: encodeSettlementCleartexts({ won: true, valid: true, evolution: evolutionFromCode(1) }),
      decryptionProof: "0x",
    });
    expect(withCode.values.evolution?.class).toBe("scarred");
  });

  it("maps the two public bits to the class", () => {
    expect(classFromBits(true, true)).toBe("radiant");
    expect(classFromBits(false, true)).toBe("plain");
    expect(classFromBits(false, false)).toBe("scarred");
    expect(clearToNumber(7n)).toBe(7);
    expect(clearToBigInt("18446744073709551615")).toBe(2n ** 64n - 1n);
    expect(() => clearToNumber("x")).toThrow();
  });
});
