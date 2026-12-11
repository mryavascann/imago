// Battle script: the decrypted private view of one owner, turned into the steps the Arena plays, in strike order.
// Only what the owner is allowed to see: own and received hit ranges, crits, surge, who strikes first, own bar,
// the rival's faint (from the strike count), own element effect (challenger only) and "Attuned!".
import {
  compareToExpected,
  packView,
  unpackView,
  viewFor,
  type BarLevel,
  type ExpectedRange,
  type OwnerView,
  type PrivateView,
} from "@imago/rules";

export type Role = "challenger" | "defender";
export type Who = "me" | "rival";

/**
 * Decrypted view handles of one owner: `shared` = the packed shared view (euint64: 6 hit buckets + flags, as a
 * decimal string so it survives JSON), `own` = this owner's packed own view (euint16 ownChallenger / euint8
 * ownDefender). Unpacked only with @imago/rules.
 */
export type DecryptedView = { role: Role; shared: string; own: number };

export type Step =
  | { kind: "first"; who: Who; surge: boolean }
  | { kind: "attuned" }
  | { kind: "round"; round: number }
  | {
      kind: "strike";
      round: number;
      by: Who;
      label: string;
      bucket: number;
      crit: boolean;
      surge: boolean;
      effectiveness: string | null;
      expected: { label: string; compare: "above" | "inside" | "below" } | null;
    }
  | { kind: "noStrike"; round: number; by: Who }
  | { kind: "bar"; level: BarLevel }
  | { kind: "faint"; who: Who };

/** The PrivateView shape of @imago/rules from one owner's decrypted values (the other owner's part is unknown: 0). */
export function toPrivateView(d: DecryptedView): PrivateView {
  if (typeof d.shared !== "string" || !/^\d+$/.test(d.shared) || !Number.isInteger(d.own) || d.own < 0)
    throw new Error("A battle view is one packed shared value and one packed own value.");
  const own = d.role === "challenger" ? { ownChallenger: d.own } : { ownDefender: d.own };
  const v = unpackView({ shared: d.shared, ...own });
  return {
    hitView: v.hitView,
    flags: v.flags,
    barsA: v.barsA ?? 0,
    extraA: v.extraA ?? 0,
    barsB: v.barsB ?? 0,
    attunedShownB: v.attunedShownB ?? 0,
  };
}

export function ownerView(d: DecryptedView): OwnerView {
  return viewFor(toPrivateView(d), d.role);
}

/** The owner's DecryptedView of an engine result (what the contract's handles would decrypt to): Watch and tests. */
export function viewFromEngine(pv: PrivateView, role: Role): DecryptedView {
  const p = packView(pv);
  return { role, shared: p.shared.toString(), own: role === "challenger" ? p.ownChallenger : p.ownDefender };
}

/**
 * Steps of the battle as one owner sees it.
 * @param suppressAttuned true for a Radiant creature: attunement is permanent, "Attuned!" is never shown.
 * @param expected the owner's "expected" range for this battle (null when the setup is not known on this device).
 */
export function buildScript(view: OwnerView, { suppressAttuned = false, expected = null }: { suppressAttuned?: boolean; expected?: ExpectedRange | null } = {}): Step[] {
  const iAmFirst = (view.role === "challenger") === view.challengerFirst;
  const steps: Step[] = [{ kind: "first", who: iAmFirst ? "me" : "rival", surge: view.surge }];
  if (view.attunedShown && !suppressAttuned) steps.push({ kind: "attuned" });
  const effect = view.role === "challenger" ? (view.effectivenessText ?? null) : null;

  for (let r = 0; r < 3; r++) {
    const rv = view.rounds[r]!;
    steps.push({ kind: "round", round: r + 1 });
    for (let pos = 0; pos < 2; pos++) {
      const index = 2 * r + pos;
      const by: Who = (pos === 0) === iAmFirst ? "me" : "rival";
      if (index >= view.strikes) {
        // the battle ended at the previous strike: the one struck there fainted and cannot strike
        steps.push({ kind: "noStrike", round: r + 1, by });
        return steps;
      }
      const hit = by === "me" ? rv.myHit : rv.receivedHit;
      steps.push({
        kind: "strike",
        round: r + 1,
        by,
        label: hit.label,
        bucket: hit.bucket,
        crit: hit.crit,
        surge: view.surge && r === 0 && pos === 0,
        effectiveness: by === "me" ? effect : null,
        expected: by === "me" && expected ? { label: expected.label, compare: compareToExpected(expected, hit.bucket) } : null,
      });
      if (by === "rival") steps.push({ kind: "bar", level: rv.bar });
      const last = index === view.strikes - 1;
      if (by === "rival" && rv.bar === "fainted") {
        steps.push({ kind: "faint", who: "me" });
      } else if (by === "me" && last && view.strikes < 6) {
        steps.push({ kind: "faint", who: "rival" });
      }
    }
  }
  return steps;
}

/** One battle's signs for the notes strip on the Setup screen. */
export type BattleSigns = {
  battleId: number;
  battleNo: number;
  arena: number;
  setup?: number[];
  focus?: number;
  myHits: { label: string; crit: boolean; compare?: "above" | "inside" | "below" }[];
  expected?: string;
  attuned: boolean;
  effectiveness: string | null;
  /** Who struck first, and whether that first strike had Surge. */
  first: Who;
  surge: boolean;
  /** Crits on own hits. */
  crits: number;
  /** Hits taken, as ranges. */
  taken: string[];
  won?: boolean;
};

/**
 * Who struck first, in the notes' words. The order is the same in every round (the faster side opens each one), so
 * one line per battle; it is the order the playback shows with its first sticker.
 */
export const firstWords = (who: Who): string => (who === "me" ? "You struck first" : "The rival struck first");

export function signsOf(input: {
  battleId: number;
  battleNo: number;
  arena: number;
  view: OwnerView;
  suppressAttuned: boolean;
  setup?: number[];
  focus?: number;
  expected?: ExpectedRange | null;
  won?: boolean;
}): BattleSigns {
  const strikes = buildScript(input.view, { suppressAttuned: input.suppressAttuned, expected: input.expected ?? null });
  return {
    battleId: input.battleId,
    battleNo: input.battleNo,
    arena: input.arena,
    setup: input.setup,
    focus: input.focus,
    myHits: strikes.flatMap((s) => (s.kind === "strike" && s.by === "me" ? [{ label: s.label, crit: s.crit, compare: s.expected?.compare }] : [])),
    expected: input.expected?.label,
    attuned: strikes.some((s) => s.kind === "attuned"),
    effectiveness: input.view.role === "challenger" ? (input.view.effectivenessText ?? null) : null,
    first: (strikes[0] as Extract<Step, { kind: "first" }>).who,
    surge: input.view.surge,
    crits: strikes.filter((s) => s.kind === "strike" && s.by === "me" && s.crit).length,
    taken: strikes.flatMap((s) => (s.kind === "strike" && s.by === "rival" ? [s.label] : [])),
    won: input.won,
  };
}

/**
 * Side-by-side reading of the notes: per focus and per arena, how many battles, how often "Attuned!" showed and how
 * many own hits landed above "expected". Only battles whose setup this browser remembers count for the focus.
 */
export type SignsSummary = {
  byFocus: { focus: number; battles: number; attuned: number; above: number; hits: number }[];
  byArena: { arena: number; battles: number; above: number; hits: number }[];
};

export function summarizeSigns(signs: BattleSigns[]): SignsSummary {
  const byFocus = new Map<number, SignsSummary["byFocus"][number]>();
  const byArena = new Map<number, SignsSummary["byArena"][number]>();
  for (const s of signs) {
    const above = s.myHits.filter((h) => h.compare === "above").length;
    const hits = s.myHits.filter((h) => h.compare).length;
    if (s.focus !== undefined) {
      const f = byFocus.get(s.focus) ?? { focus: s.focus, battles: 0, attuned: 0, above: 0, hits: 0 };
      f.battles++;
      f.attuned += s.attuned ? 1 : 0;
      f.above += above;
      f.hits += hits;
      byFocus.set(s.focus, f);
    }
    const a = byArena.get(s.arena) ?? { arena: s.arena, battles: 0, above: 0, hits: 0 };
    a.battles++;
    a.above += above;
    a.hits += hits;
    byArena.set(s.arena, a);
  }
  const order = <T extends { battles: number }>(xs: T[], k: (x: T) => number) => xs.sort((x, y) => k(x) - k(y));
  return { byFocus: order([...byFocus.values()], (x) => x.focus), byArena: order([...byArena.values()], (x) => x.arena) };
}
