// Settlement of a battle: the public decryption of `settlementHandles(battleId)` in that order,
//   [winner, challenger validity]                   (plain battle)
//   [winner, challenger validity, evolution code]   (the battle that carried an evolution, or a first game's
//                                                     end-of-life guesses in battle 6)
// ABI-encoded exactly as CareerLib._settle decodes it, plus the KMS proof. The proof is attached to the NEXT
// battle transaction (or to `settle`). The evolution code is element + 4·[element right] + 8·[Radiant]
// (`decodeEvolutionCode` of @imago/rules).
import { decodeEvolutionCode, type EvolutionClass } from "@imago/rules";
import { AbiCoder } from "ethers";
import type { Hex } from "../types";

export type EvolutionOutcome = { code: number; element: number; elementRight: boolean; radiant: boolean; class: Exclude<EvolutionClass, "none"> };

export type SettlementValues = {
  won: boolean;
  valid: boolean;
  /** Only for a settlement with an evolution code (in-life evolution, or end-of-life guesses). */
  evolution?: EvolutionOutcome;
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
const WITH_CODE = ["bool", "bool", "uint8"];

/** The evolution outcome of a public evolution code. */
export function evolutionFromCode(code: number | bigint | string): EvolutionOutcome {
  const d = decodeEvolutionCode(code);
  return { code: Number(code), element: d.element, elementRight: d.elementRight, radiant: d.radiant, class: d.class };
}

/** The cleartexts the contract expects for these values. */
export function encodeSettlementCleartexts(v: SettlementValues): Hex {
  if (v.evolution) return coder.encode(WITH_CODE, [v.won, v.valid, v.evolution.code]) as Hex;
  return coder.encode(PLAIN, [v.won, v.valid]) as Hex;
}

/** Decodes cleartexts the way the contract does (`withCode` = the settlement has three handles). */
export function decodeSettlementCleartexts(data: Hex, withCode: boolean): SettlementValues {
  if (withCode) {
    const [won, valid, code] = coder.decode(WITH_CODE, data);
    return { won: Boolean(won), valid: Boolean(valid), evolution: evolutionFromCode(Number(code)) };
  }
  const [won, valid] = coder.decode(PLAIN, data);
  return { won: Boolean(won), valid: Boolean(valid) };
}

/** Normalizes a decrypted ebool / euintN (boolean, bigint, number or string) to a number. */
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

/** Normalizes a decrypted value to a bigint (packed euint64 values do not fit a JS number exactly). */
export function clearToBigInt(v: unknown): bigint {
  if (typeof v === "boolean") return v ? 1n : 0n;
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(v);
  if (v === "true") return 1n;
  if (v === "false") return 0n;
  return BigInt(String(v));
}

function lookup(record: Record<string, unknown>, handle: string): unknown {
  const key = Object.keys(record).find((k) => k.toLowerCase() === handle.toLowerCase());
  if (key === undefined) throw new Error(`The relayer returned no value for ${handle.slice(0, 10)}…`);
  return record[key];
}

/** Values from the per-handle clear values, in settlement order. */
export function settlementFromClear(handles: readonly Hex[], clear: Record<string, unknown>): SettlementValues {
  if (handles.length !== 2 && handles.length !== 3) throw new Error(`A settlement has 2 or 3 handles, got ${handles.length}`);
  const x = handles.map((h) => clearToNumber(lookup(clear, h)));
  const base = { won: x[0] === 1, valid: x[1] === 1 };
  if (handles.length === 2) return base;
  return { ...base, evolution: evolutionFromCode(x[2]!) };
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
  const decoded = decodeSettlementCleartexts(decryption.abiEncodedClearValues, handles.length === 3);
  if (JSON.stringify(decoded) !== JSON.stringify(values)) throw new Error("The relayer's encoded settlement does not match its values; try again.");
  return { battleId, handles: [...handles], cleartexts: decryption.abiEncodedClearValues, proof: decryption.decryptionProof, values };
}

/** Evolution class from the two public bits (radiant, elementRight). */
export function classFromBits(radiant: boolean, elementRight: boolean): "radiant" | "plain" | "scarred" {
  return radiant ? "radiant" : elementRight ? "plain" : "scarred";
}
