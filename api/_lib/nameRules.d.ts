// Types of nameRules.js for the web app (its typecheck reads this, not the JS).
export const NAME_MIN: number;
export const NAME_MAX: number;
export const RESERVED_PARTS: readonly string[];
export const RESERVED_WORDS: readonly string[];
export const NAME_TEXT: Readonly<{ length: string; chars: string; letter: string; spaces: string; address: string; reserved: string; blocked: string }>;
export type NameCheck = { ok: true; name: string } | { ok: false; reason: string };
export function checkName(input: unknown): NameCheck;
export function nameKey(name: string): string;

export type NameKind = "player" | "creature";
export const NAME_CHAIN_ID: number;
export const NAME_WINDOW_S: number;
export const NAME_SKEW_S: number;
export const NAME_DOMAIN: Readonly<{ name: string; version: string; chainId: number }>;
export const NAME_TYPES: Readonly<{ Name: readonly Readonly<{ name: string; type: string }>[] }>;
export function nameTarget(kind: NameKind, target: unknown): string | null;
export type NameMessage = { kind: NameKind; target: string; name: string; issuedAt: number };
export function nameTypedData(m: NameMessage): {
  types: Record<string, { name: string; type: string }[]>;
  primaryType: "Name";
  domain: { name: string; version: string; chainId: number };
  message: NameMessage;
};
