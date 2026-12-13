// The name rules shared by /api/names and the web app (api/_lib/nameRules.js).
import { describe, expect, it } from "vitest";
import { NAME_TEXT, RESERVED_PARTS, RESERVED_WORDS, checkName, nameKey, nameTarget, nameTypedData } from "../_lib/nameRules.js";

const ok = (n) => expect(checkName(n)).toEqual({ ok: true, name: n });
const no = (n, reason) => expect(checkName(n)).toEqual({ ok: false, reason });

describe("checkName", () => {
  it("takes 3 to 16 characters of letters, digits, space, _ - and .", () => {
    for (const n of ["Ann", "Ember", "Big Bo", "b_u-g.r4", "A".repeat(16), "Stone Cold 99", "x_x", "R2D2"]) ok(n);
    no("Al", NAME_TEXT.length);
    no("A".repeat(17), NAME_TEXT.length);
    for (const n of ["Bugra!", "Buğra", "née", "tab\there", "a/b/c", "emoji 🐉", "<b>hi</b>", "name#1", "a,b,c"]) no(n, n.length > 16 ? NAME_TEXT.length : NAME_TEXT.chars);
  });

  it("clearing (the empty string) passes; anything not a string does not", () => {
    expect(checkName("")).toEqual({ ok: true, name: "" });
    for (const v of [null, undefined, 12, {}, ["Ann"]]) expect(checkName(v).ok).toBe(false);
  });

  it("no leading, trailing or double spaces (nothing is trimmed)", () => {
    no(" Ember", NAME_TEXT.spaces);
    no("Ember ", NAME_TEXT.spaces);
    no("Big  Bo", NAME_TEXT.spaces);
  });

  it("at least one letter, and nothing like a wallet address", () => {
    no("123", NAME_TEXT.letter);
    no("...", NAME_TEXT.letter);
    no("0x34F7aB", NAME_TEXT.address);
    no("0XABCDEF", NAME_TEXT.address);
    ok("Ox Bow");
  });

  it("reserved words, case-insensitively, also inside a name and through separators or look-alike digits", () => {
    for (const w of RESERVED_PARTS) {
      no(w, NAME_TEXT.reserved);
      no(w.toUpperCase(), NAME_TEXT.reserved);
      no(`x${w}x`.slice(0, 16), NAME_TEXT.reserved);
    }
    for (const n of ["The Zama Fan", "Z.a.m.a", "Za_ma", "1mago", "IMAGO team", "adm1n", "SupportDesk", "Officially"]) no(n, NAME_TEXT.reserved);
  });

  it("team, you and rival are refused as words, not inside other words", () => {
    for (const w of RESERVED_WORDS) {
      no(w, NAME_TEXT.reserved);
      no(w.toUpperCase(), NAME_TEXT.reserved);
      no(`my ${w}`, NAME_TEXT.reserved);
      no(`${w}_one`, NAME_TEXT.reserved);
    }
    no("Y0u", NAME_TEXT.reserved);
    no("Your rival", NAME_TEXT.reserved);
    for (const n of ["Steam", "Young", "Arrival", "Bayou", "Teamwork"]) ok(n);
  });

  it("a small profanity blocklist", () => {
    for (const n of ["fuck", "FuckYou2", "sh1t", "big.shit", "Dick", "my ass", "c0ck"]) expect(checkName(n).ok).toBe(false);
    no("Fuckface", NAME_TEXT.blocked);
    // whole words only for the short ones: ordinary names stay fine
    for (const n of ["Dickens", "Peacock", "Grape", "Essex", "Class", "Bassist", "Cucumber"]) ok(n);
  });

  it("player names are one name whatever the case", () => {
    expect(nameKey("Ember")).toBe(nameKey("EMBER"));
    expect(nameKey("Ember")).not.toBe(nameKey("Ember."));
  });
});

describe("the signed message", () => {
  it("one spelling per target: a player in lower case, a creature in decimal", () => {
    const a = "0x34F7AfcF693e0F28F244fD2F145D2EAB78f74484";
    expect(nameTarget("player", a)).toBe(a.toLowerCase());
    expect(nameTarget("player", "0x123")).toBeNull();
    expect(nameTarget("creature", 226)).toBe("226");
    expect(nameTarget("creature", "226")).toBe("226");
    for (const t of ["0", "-1", "012", "1.5", "4294967296", 0, 1.5, "abc"]) expect(nameTarget("creature", t)).toBeNull();
    expect(nameTarget("other", "1")).toBeNull();
  });

  it("is EIP-712 typed data of the domain 'Imago names' on Sepolia, ready for eth_signTypedData_v4", () => {
    const t = nameTypedData({ kind: "creature", target: "226", name: "Ember", issuedAt: 1765600000 });
    expect(t.domain).toEqual({ name: "Imago names", version: "1", chainId: 11155111 });
    expect(t.primaryType).toBe("Name");
    expect(t.types.Name.map((f) => f.name)).toEqual(["kind", "target", "name", "issuedAt"]);
    expect(t.types.EIP712Domain.map((f) => f.name)).toEqual(["name", "version", "chainId"]);
    expect(JSON.parse(JSON.stringify(t)).message).toEqual({ kind: "creature", target: "226", name: "Ember", issuedAt: 1765600000 });
  });
});
