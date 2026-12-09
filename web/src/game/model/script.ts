// Battle script: the decrypted private view of one owner, turned into the steps the Arena plays, in strike order.
// Only what the owner is allowed to see: own and received hit ranges, crits, surge, who strikes first, own bar,
// the rival's faint (from the strike count), own element effect (challenger only) and "Attuned!".
import {
  compareToExpected,
  viewFor,
  type BarLevel,
  type ExpectedRange,
  type OwnerView,
  type PrivateView,
} from "@imago/rules";

export type Role = "challenger" | "defender";
export type Who = "me" | "rival";

/** Decrypted values: shared = hit buckets x6 + flags; own = this owner's two own values. */
export type DecryptedView = { role: Role; shared: number[]; own: number[] };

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
  if (d.shared.length !== 7 || d.own.length !== 2) throw new Error("A battle view has 7 shared and 2 own values.");
  const [o0, o1] = d.own as [number, number];
  return {
    hitView: d.shared.slice(0, 6),
    flags: d.shared[6]!,
    barsA: d.role === "challenger" ? o0 : 0,
    extraA: d.role === "challenger" ? o1 : 0,
    barsB: d.role === "defender" ? o0 : 0,
    attunedShownB: d.role === "defender" ? o1 : 0,
  };
}

export function ownerView(d: DecryptedView): OwnerView {
  return viewFor(toPrivateView(d), d.role);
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
