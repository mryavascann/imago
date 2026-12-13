// Player and creature names: the rules a name must pass and the EIP-712 message a change is signed as. One module for
// both sides: the /api/names function checks with it and the web app (web/src/names/) imports this very file for its
// live feedback, so the two can never disagree. Plain ESM without dependencies; its types: nameRules.d.ts.

export const NAME_MIN = 3;
export const NAME_MAX = 16;

/** Refused anywhere inside a name (case-insensitive, separators and look-alike digits ignored: "Z.4ma" is "zama"). */
export const RESERVED_PARTS = Object.freeze(["zama", "imago", "admin", "official", "support", "moderator"]);
/** Refused as a whole word only (the screens' own words; "Steam", "Young" and "Arrival" stay fine). */
export const RESERVED_WORDS = Object.freeze(["team", "you", "rival"]);

// a small blocklist: refused anywhere inside a name, or (short or ambiguous ones) as a whole word only
const BLOCKED_PARTS = [
  "fuck", "shit", "cunt", "bitch", "nigger", "nigga", "faggot", "whore", "slut", "asshole", "bastard", "retard",
  "porn", "penis", "vagina", "hitler", "wank", "twat", "kike", "dildo", "pussy", "boob", "jizz",
];
const BLOCKED_WORDS = ["fag", "dick", "cock", "rape", "nazi", "spic", "chink", "cum", "sex", "tits", "ass", "anal", "nude", "kkk"];

export const NAME_TEXT = Object.freeze({
  length: `${NAME_MIN} to ${NAME_MAX} characters`,
  chars: "Letters, digits, space, _ - and . only",
  letter: "At least one letter",
  spaces: "No space at the start or end, and no double space",
  address: "A name cannot look like a wallet address",
  reserved: "That word is reserved",
  blocked: "That name is not allowed",
});

const ALLOWED = /^[A-Za-z0-9 _.-]+$/;
const LOOKALIKE = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b" };
const fold = (s) => s.toLowerCase().replace(/[0-9]/g, (d) => LOOKALIKE[d] ?? d);

/**
 * Checks a name as typed (nothing is trimmed: the player sees what is refused). The empty string clears a name and
 * passes. Answers `{ ok: true, name }` or `{ ok: false, reason }` with one of NAME_TEXT's fixed lines.
 * @param {unknown} input
 * @returns {{ ok: true, name: string } | { ok: false, reason: string }}
 */
export function checkName(input) {
  if (typeof input !== "string") return { ok: false, reason: NAME_TEXT.chars };
  if (input === "") return { ok: true, name: "" };
  if (input.length < NAME_MIN || input.length > NAME_MAX) return { ok: false, reason: NAME_TEXT.length };
  if (!ALLOWED.test(input)) return { ok: false, reason: NAME_TEXT.chars };
  if (input.startsWith(" ") || input.endsWith(" ") || input.includes("  ")) return { ok: false, reason: NAME_TEXT.spaces };
  if (!/[A-Za-z]/.test(input)) return { ok: false, reason: NAME_TEXT.letter };
  if (/^0x[0-9a-f]/i.test(input)) return { ok: false, reason: NAME_TEXT.address };
  const words = input.split(/[ _.-]+/).filter(Boolean).map(fold);
  const flat = words.join("");
  if (RESERVED_PARTS.some((w) => flat.includes(w)) || RESERVED_WORDS.some((w) => words.includes(w))) return { ok: false, reason: NAME_TEXT.reserved };
  if (BLOCKED_PARTS.some((w) => flat.includes(w)) || BLOCKED_WORDS.some((w) => words.includes(w))) return { ok: false, reason: NAME_TEXT.blocked };
  return { ok: true, name: input };
}

/** The key a player name is unique under ("Ember" and "EMBER" are one name). */
export const nameKey = (name) => String(name).toLowerCase();

// ---- the signed message -----------------------------------------------------------------------------------------------

export const NAME_CHAIN_ID = 11155111;
/** How long a signed change stays valid (seconds after its issued-at time). */
export const NAME_WINDOW_S = 300;
/** How far ahead of the server's clock an issued-at time may be (seconds; a wallet's clock may run a little fast). */
export const NAME_SKEW_S = 30;

export const NAME_DOMAIN = Object.freeze({ name: "Imago names", version: "1", chainId: NAME_CHAIN_ID });
export const NAME_TYPES = Object.freeze({
  Name: Object.freeze([
    Object.freeze({ name: "kind", type: "string" }),
    Object.freeze({ name: "target", type: "string" }),
    Object.freeze({ name: "name", type: "string" }),
    Object.freeze({ name: "issuedAt", type: "uint256" }),
  ]),
});

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const ID_RE = /^[1-9][0-9]{0,9}$/;

/**
 * The one spelling of a change's target: a player is its address in lower case, a creature its number in decimal.
 * Null when the target is not one of these.
 * @param {"player" | "creature"} kind
 * @param {unknown} target
 */
export function nameTarget(kind, target) {
  if (kind === "player") {
    const t = typeof target === "string" ? target.toLowerCase() : "";
    return ADDRESS_RE.test(t) ? t : null;
  }
  if (kind === "creature") {
    const t = typeof target === "number" && Number.isSafeInteger(target) ? String(target) : typeof target === "string" ? target : "";
    return ID_RE.test(t) && Number(t) < 2 ** 32 ? t : null;
  }
  return null;
}

/**
 * The message of `eth_signTypedData_v4` (the domain's own type included, as wallets want it).
 * @param {{ kind: "player" | "creature", target: string, name: string, issuedAt: number }} m
 */
export function nameTypedData(m) {
  return {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
      ],
      Name: NAME_TYPES.Name.map((f) => ({ ...f })),
    },
    primaryType: "Name",
    domain: { ...NAME_DOMAIN },
    message: { kind: m.kind, target: m.target, name: m.name, issuedAt: m.issuedAt },
  };
}
