// Settlement of a battle: the public decryption of `settlementHandles(battleId)` in that order,
//   [winner, challenger validity]                                      (plain battle)
//   [winner, challenger validity, radiant, elementRight, element]     (the battle that carried the evolution)
// ABI-encoded exactly as ImagoGame._settle decodes it, plus the KMS proof. The proof is attached to the NEXT
// battle transaction (or to `settle`).
import { AbiCoder } from "ethers";
import type { Hex } from "../types";

export type SettlementValues = {
  won: boolean;
  valid: boolean;
  /** Only for the battle that carried the evolution. */
  evolution?: { radiant: boolean; elementRight: boolean; element: number };
};

export type Settlement = {
  battleId: number;
  handles: Hex[];
  cleartexts: Hex;
  proof: Hex;
  values: SettlementValues;
};

const coder = AbiCoder.defaultAbiCoder();
const PLAIN = ["bool", "bool"];
const EVOLVED = ["bool", "bool", "bool", "bool", "uint8"];

/** The cleartexts the contract expects for these values. */
export function encodeSettlementCleartexts(v: SettlementValues): Hex {
  if (v.evolution) return coder.encode(EVOLVED, [v.won, v.valid, v.evolution.radiant, v.evolution.elementRight, v.evolution.element]) as Hex;
  return coder.encode(PLAIN, [v.won, v.valid]) as Hex;
}

/** Decodes cleartexts the way ImagoGame._settle does (`evolved` = the battle carried the evolution). */
export function decodeSettlementCleartexts(data: Hex, evolved: boolean): SettlementValues {
  if (evolved) {
    const [won, valid, radiant, elementRight, element] = coder.decode(EVOLVED, data);
    return { won: Boolean(won), valid: Boolean(valid), evolution: { radiant: Boolean(radiant), elementRight: Boolean(elementRight), element: Number(element) } };
  }
  const [won, valid] = coder.decode(PLAIN, data);
  return { won: Boolean(won), valid: Boolean(valid) };
}

/** Normalizes a decrypted ebool / euint8 (boolean, bigint, number or string) to a number. */
export function clearToNumber(v: unknown): number {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return v;
  if (v === "true") return 1;
  if (v === "false") return 0;
  const x = Number(v);
  if (!Number.isFinite(x)) throw new Error(`Unexpected decrypted value ${String(v)}`);
  return x;
}

function lookup(record: Record<string, unknown>, handle: string): unknown {
  const key = Object.keys(record).find((k) => k.toLowerCase() === handle.toLowerCase());
  if (key === undefined) throw new Error(`The relayer returned no value for ${handle.slice(0, 10)}…`);
  return record[key];
}

/** Values from the per-handle clear values, in settlement order. */
export function settlementFromClear(handles: readonly Hex[], clear: Record<string, unknown>): SettlementValues {
  if (handles.length !== 2 && handles.length !== 5) throw new Error(`A settlement has 2 or 5 handles, got ${handles.length}`);
  const x = handles.map((h) => clearToNumber(lookup(clear, h)));
  const base = { won: x[0] === 1, valid: x[1] === 1 };
  if (handles.length === 2) return base;
  return { ...base, evolution: { radiant: x[2] === 1, elementRight: x[3] === 1, element: x[4]! } };
}

/**
 * Builds the settlement to send from a public decryption with proof. The relayer's ABI encoding must decode (as
 * the contract decodes it) to the same values as the per-handle results; otherwise the contract would read
 * something else than what the screen shows, so we refuse to send it.
 */
export function buildSettlement(
  battleId: number,
  handles: readonly Hex[],
  decryption: { clearValues: Record<string, unknown>; abiEncodedClearValues: Hex; decryptionProof: Hex },
): Settlement {
  const values = settlementFromClear(handles, decryption.clearValues);
  const evolved = handles.length === 5;
  const decoded = decodeSettlementCleartexts(decryption.abiEncodedClearValues, evolved);
  if (JSON.stringify(decoded) !== JSON.stringify(values)) throw new Error("The relayer's encoded settlement does not match its values; try again.");
  return { battleId, handles: [...handles], cleartexts: decryption.abiEncodedClearValues, proof: decryption.decryptionProof, values };
}

/** Evolution class from the two public bits (radiant, elementRight). */
export function classFromBits(radiant: boolean, elementRight: boolean): "radiant" | "plain" | "scarred" {
  return radiant ? "radiant" : elementRight ? "plain" : "scarred";
}
