// Ranked seasons, pure logic (contracts/contracts/season/SeasonVaultV2.sol is the reference for every rule here):
// the configuration gate, the season clock, the season's stage (open / ended / counting / finalized), the player's
// ticket state, the live standings in the vault's ranking order, the finalize order from the stored keys, the prize
// table grouped into rank ranges, the 6-decimal test token, the guided ticket flow, the closing plan and the
// front-end lock of careers that count for a ticket still waiting to be counted.

export type Hex = `0x${string}`;

// ---- configuration ------------------------------------------------------------------------------------------------

/**
 * How the vault takes a ticket's price. "operator" (SeasonVaultV2, the default): the wallet gives the vault the
 * token's operator right, then `buyTicket` pulls the price. "call" (SeasonVaultV3): one player transaction,
 * `token.confidentialTransferAndCall(vault, encryptedPrice, proof, "0x")`, whose hook records the same deposit.
 */
export type VaultKind = "operator" | "call";

/**
 * An earlier vault of the same game (after a switch): read only, for its last finished season. `numberOffset`: added
 * to its own season index for the number players see (see shownSeason).
 */
export type EarlierVault = { vault: Hex; deployBlock: number; numberOffset: number };

export type SeasonConfig = {
  vault: Hex;
  faucet: Hex;
  token: Hex;
  deployBlock: number;
  trial: boolean;
  kind: VaultKind;
  /**
   * Added to the vault's own season index for the number players see: a new vault counts its seasons from 0 again,
   * so the vault that follows one with Season 0 has offset 1. Contract calls always use the raw index.
   */
  numberOffset: number;
  /** Earlier vaults, newest first (empty unless the live vault was switched). */
  earlier: readonly EarlierVault[];
  /**
   * The last season index of this vault players may enter (absent: no limit). A later season of the vault opens on
   * chain all the same, but the site sells no ticket for it: the next season players can enter is elsewhere.
   */
  lastIndex?: number;
  /** When that next season opens (unix seconds; absent: unknown). Only read when `lastIndex` is set. */
  nextOpensAt?: number;
};

/** The season number players see for a vault's own season index (contract calls keep the raw index). */
export const shownSeason = (index: number, offset: number): number => index + offset;

const isAddress = (a: unknown): a is Hex => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
const offsetFrom = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);

/**
 * The season keys of deployments/sepolia.json. Besides the four addresses and block (all required for a season):
 * `seasonVaultKind` "operator" | "call" (absent: "operator"), `seasonNumberOffset` (absent: 0), `seasonEarlier`
 * [{ "vault": "0x…", "deployBlock": n, "numberOffset": n }] (absent: none).
 */
export type SeasonFields = {
  seasonVault?: unknown;
  seasonFaucet?: unknown;
  seasonToken?: unknown;
  seasonDeployBlock?: unknown;
  seasonVaultKind?: unknown;
  seasonNumberOffset?: unknown;
  seasonEarlier?: unknown;
  seasonLastIndex?: unknown;
  seasonNextOpensAt?: unknown;
};

/**
 * The entry limit keys, `seasonLastIndex` (a whole number >= 0) and `seasonNextOpensAt` (unix seconds > 0); a
 * malformed or absent key is left out (no limit, unknown opening).
 */
export function entryLimitFrom(dep: { seasonLastIndex?: unknown; seasonNextOpensAt?: unknown }): { lastIndex?: number; nextOpensAt?: number } {
  const last = dep.seasonLastIndex;
  const opens = dep.seasonNextOpensAt;
  return {
    ...(typeof last === "number" && Number.isInteger(last) && last >= 0 ? { lastIndex: last } : {}),
    ...(typeof opens === "number" && Number.isInteger(opens) && opens > 0 ? { nextOpensAt: opens } : {}),
  };
}

/** The well-formed entries of an earlier-vaults list (malformed entries are left out; anything else: none). */
export function earlierVaultsFrom(list: unknown): EarlierVault[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => {
    const v = (e ?? {}) as { vault?: unknown; deployBlock?: unknown; numberOffset?: unknown };
    return isAddress(v.vault) && typeof v.deployBlock === "number" && v.deployBlock > 0 ? [{ vault: v.vault, deployBlock: v.deployBlock, numberOffset: offsetFrom(v.numberOffset) }] : [];
  });
}

/**
 * The season contracts of this build, or null (then the app behaves as if seasons did not exist yet). `override`
 * "trial" (a dev-only query flag) points the app at `trial`, the trial instance, which only dev builds pass.
 */
export function seasonConfigFrom(dep: SeasonFields | null | undefined, override: string | null, trial: Omit<SeasonConfig, "trial"> | null): SeasonConfig | null {
  if (trial && override === "trial") return { ...trial, trial: true };
  if (!dep) return null;
  const { seasonVault, seasonFaucet, seasonToken, seasonDeployBlock } = dep;
  if (!isAddress(seasonVault) || !isAddress(seasonFaucet) || !isAddress(seasonToken)) return null;
  if (typeof seasonDeployBlock !== "number" || !(seasonDeployBlock > 0)) return null;
  const kind: VaultKind = dep.seasonVaultKind === "call" ? "call" : "operator";
  const earlier = earlierVaultsFrom(dep.seasonEarlier).filter((e) => e.vault.toLowerCase() !== seasonVault.toLowerCase());
  return { vault: seasonVault, faucet: seasonFaucet, token: seasonToken, deployBlock: seasonDeployBlock, trial: false, kind, numberOffset: offsetFrom(dep.seasonNumberOffset), earlier, ...entryLimitFrom(dep) };
}

/** The dev-only trial instance (trial.ts), or null while its vault or deploy block is not filled in. */
export function trialConfig(
  t: { vault: string; faucet: string; token: string; deployBlock: number },
  more: { kind?: VaultKind; numberOffset?: number; earlier?: readonly { vault: string; deployBlock: number; numberOffset?: number }[]; lastIndex?: number; nextOpensAt?: number } = {},
): Omit<SeasonConfig, "trial"> | null {
  if (!isAddress(t.vault) || !isAddress(t.faucet) || !isAddress(t.token) || !(t.deployBlock > 0)) return null;
  return {
    vault: t.vault,
    faucet: t.faucet,
    token: t.token,
    deployBlock: t.deployBlock,
    kind: more.kind ?? "operator",
    numberOffset: offsetFrom(more.numberOffset),
    earlier: earlierVaultsFrom(more.earlier ?? []),
    ...entryLimitFrom({ seasonLastIndex: more.lastIndex, seasonNextOpensAt: more.nextOpensAt }),
  };
}

/** The read-only config of an earlier vault (same faucet and token, its own number offset; never a ticket target). */
export function earlierConfig(cfg: SeasonConfig, e: EarlierVault): SeasonConfig {
  return { vault: e.vault, faucet: cfg.faucet, token: cfg.token, deployBlock: e.deployBlock, trial: cfg.trial, kind: "operator", numberOffset: e.numberOffset, earlier: [] };
}

// ---- clock --------------------------------------------------------------------------------------------------------

export type SeasonClock = { genesis: number; firstLength: number; length: number };

/** SeasonVaultV2.seasonAt: the season open at unix time `t` (`open` false before genesis). */
export function seasonAt(t: number, c: SeasonClock): { open: boolean; season: number } {
  if (t < c.genesis) return { open: false, season: 0 };
  const firstEnd = c.genesis + c.firstLength;
  if (t < firstEnd) return { open: true, season: 0 };
  return { open: true, season: 1 + Math.floor((t - firstEnd) / c.length) };
}

/** SeasonVaultV2.seasonWindow. */
export function seasonWindow(season: number, c: SeasonClock): { start: number; end: number } {
  const firstEnd = c.genesis + c.firstLength;
  if (season === 0) return { start: c.genesis, end: firstEnd };
  const start = firstEnd + (season - 1) * c.length;
  return { start, end: start + c.length };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Time left in a season, short; "ended" once over. */
export function countdownText(secondsLeft: number): string {
  const s = Math.floor(secondsLeft);
  if (s <= 0) return "ended";
  if (s < 60) return `${s} s left`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${pad2(s % 60)} s left`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ${pad2(Math.floor((s % 3600) / 60))} min left`;
  return `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h left`;
}

/** The last ten minutes of a season. */
export const LAST_CALL_SECONDS = 600;

/** The warning of the last ten minutes (whole minutes, as the countdown shows them), or null outside them. */
export function lastCallText(secondsLeft: number): string | null {
  const s = Math.floor(secondsLeft);
  if (s <= 0 || s > LAST_CALL_SECONDS) return null;
  const when = s < 60 ? "under a minute" : `${Math.floor(s / 60)} min`;
  return `Season ends in ${when}: battles after that do not count`;
}

// ---- the season's stage ---------------------------------------------------------------------------------------------

/** SeasonVaultV2 PHASE_* constants. */
export const PHASE = { upcoming: 0, open: 1, ended: 2, counting: 3, finalized: 4 } as const;

export type SeasonStage =
  | { kind: "upcoming" }
  | { kind: "open" }
  /** Ended, nothing counted yet (`total` confirmed tickets). */
  | { kind: "ended"; done: 0; total: number; pendingTickets: number }
  /** Counting: `done` of `total` confirmed tickets counted. */
  | { kind: "counting"; done: number; total: number; pendingTickets: number }
  /** Finalized: `done` of `total` paid ranks paid. */
  | { kind: "finalized"; done: number; total: number; allPaid: boolean };

/** The season's stage from the vault's `phase(season)` and its pending tickets (`seasonInfo`). */
export function seasonStage(phase: { p: number; done: number; total: number }, pendingTickets: number): SeasonStage {
  switch (phase.p) {
    case PHASE.upcoming:
      return { kind: "upcoming" };
    case PHASE.open:
      return { kind: "open" };
    case PHASE.ended:
      return { kind: "ended", done: 0, total: phase.total, pendingTickets };
    case PHASE.counting:
      return { kind: "counting", done: phase.done, total: phase.total, pendingTickets };
    default:
      return { kind: "finalized", done: phase.done, total: phase.total, allPaid: phase.done >= phase.total };
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One short line for the stage of an ended season. */
export function stageText(s: SeasonStage): string {
  switch (s.kind) {
    case "upcoming":
      return "Not open yet.";
    case "open":
      return "Open.";
    case "ended":
      return s.total === 0 && s.pendingTickets === 0 ? "Ended with no ticket." : "Ended: waiting to be counted.";
    case "counting":
      return `Counting: ${s.done} of ${plural(s.total, "ticket")}.`;
    case "finalized":
      return s.total === 0 ? "Closed: no ranked ticket, the pool went on." : s.allPaid ? "Closed: every prize paid." : `Closed: ${s.done} of ${s.total} prizes paid.`;
  }
}

// ---- the player's ticket ----------------------------------------------------------------------------------------------

/** SeasonVaultV2.Ticket (state 0 None, 1 Pending, 2 Confirmed). */
export type TicketView = { state: number; order: number; startIndex: number; depositId: number; counted: boolean; played: boolean; rank: number; paid: Hex; key: bigint };

export type MyTicket =
  | { kind: "none" }
  | { kind: "pending" }
  /** Confirmed, not counted yet. */
  | { kind: "confirmed" }
  /** Counted, the season not finalized yet (`played` false: it will not be ranked). */
  | { kind: "counted"; played: boolean }
  /** Finalized and ranked ("placed"): `prize` fixed (0 below the paid ranks), `paid` once `pay` reached its rank. */
  | { kind: "placed"; rank: number; prize: bigint; paid: boolean }
  /** Finalized and not ranked (no counted career fought). */
  | { kind: "unranked" };

export function myTicketState(t: TicketView, season: { finalized: boolean; paidRanks: number }, prize: bigint): MyTicket {
  if (t.state === 1) return { kind: "pending" };
  if (t.state !== 2) return { kind: "none" };
  if (season.finalized) return t.rank > 0 ? { kind: "placed", rank: t.rank, prize, paid: t.rank <= season.paidRanks } : { kind: "unranked" };
  if (t.counted) return { kind: "counted", played: t.played };
  return { kind: "confirmed" };
}

/** One line about the player's ticket in an ENDED season (null without a ticket). */
export function myTicketText(season: number, t: MyTicket, unit: string): string | null {
  const s = `Season ${season}:`;
  switch (t.kind) {
    case "none":
      return null;
    case "pending":
      return `${s} your ticket waits for the proof of its payment.`;
    case "confirmed":
      return `${s} your ticket is not counted yet.`;
    case "counted":
      return t.played ? `${s} your score is locked in.` : `${s} none of your counted careers fought, so your ticket is not ranked.`;
    case "unranked":
      return `${s} not ranked (none of your counted careers fought).`;
    case "placed":
      if (t.prize === 0n) return `${s} rank ${t.rank}, no prize.`;
      return `${s} rank ${t.rank}, ${formatTokenExact(t.prize)} ${unit}, ${t.paid ? "paid" : "waiting to be paid"}.`;
  }
}

// ---- ranking ------------------------------------------------------------------------------------------------------

/** A confirmed ticket with its live standing (the vault's `standing`) and its ticket order. */
export type StandingRow = {
  wallet: string;
  scoreX2: number;
  radiant: number;
  scarred: number;
  order: number;
  creatures: number[];
  played: boolean;
  unsettled: number;
};

const U32 = (1n << 32n) - 1n;

/** SeasonVaultV2._key: bigger is better (score, then more Radiant, then fewer Scarred, then the earlier ticket). */
export function rankKey(scoreX2: number | bigint, radiant: number, scarred: number, order: number): bigint {
  return ((BigInt(scoreX2) + (1n << 40n)) << 96n) | (BigInt(radiant) << 64n) | ((U32 - BigInt(scarred)) << 32n) | (U32 - BigInt(order));
}

const desc = (a: bigint, b: bigint) => (a > b ? -1 : a < b ? 1 : 0);

export type RankedRow<T> = T & { rank: number | null };

/**
 * The live standings: played tickets in the vault's order (its key, descending) with ranks 1, 2, …; then the tickets
 * none of whose counted careers has fought yet (rank null: "not ranked yet"), in ticket order.
 */
export function rankStandings<T extends StandingRow>(rows: readonly T[]): RankedRow<T>[] {
  const played = rows.filter((r) => r.played).sort((a, b) => desc(rankKey(a.scoreX2, a.radiant, a.scarred, a.order), rankKey(b.scoreX2, b.radiant, b.scarred, b.order)));
  const rest = rows.filter((r) => !r.played).sort((a, b) => a.order - b.order);
  return [...played.map((r, i) => ({ ...r, rank: i + 1 })), ...rest.map((r) => ({ ...r, rank: null }))];
}

/**
 * The `ranked` argument of `finalize`: exactly the counted tickets that played, by their STORED key (`ticketOf.key`,
 * written by `count`), descending. Throws if a ticket is not counted yet (finalize would refuse it).
 */
export function finalizeOrder(tickets: readonly { wallet: string; counted: boolean; played: boolean; key: bigint }[]): string[] {
  const missing = tickets.find((t) => !t.counted);
  if (missing) throw new Error(`The ticket of ${missing.wallet} is not counted yet.`);
  return tickets
    .filter((t) => t.played)
    .sort((a, b) => desc(a.key, b.key))
    .map((t) => t.wallet);
}

// ---- prizes -------------------------------------------------------------------------------------------------------

export type PrizeGroup = { from: number; to: number; label: string; amount: bigint };

/** The prize list (rank 1 first) grouped into rank ranges with equal prizes: "1", "2", "3", "4–5", "6–10", … */
export function prizeGroups(prizes: readonly bigint[]): PrizeGroup[] {
  const out: PrizeGroup[] = [];
  prizes.forEach((amount, i) => {
    const rank = i + 1;
    const last = out[out.length - 1];
    if (last && last.amount === amount) last.to = rank;
    else out.push({ from: rank, to: rank, label: "", amount });
  });
  for (const g of out) g.label = g.from === g.to ? String(g.from) : `${g.from}–${g.to}`;
  return out;
}

/** The prize of a live rank in the current projection (0 below the paid ranks; null while not ranked). */
export function prizeNow(prizes: readonly bigint[], rank: number | null): bigint | null {
  if (rank === null || rank < 1) return null;
  return prizes[rank - 1] ?? 0n;
}

// ---- amounts ------------------------------------------------------------------------------------------------------

export const TOKEN_DECIMALS = 6;
const UNIT = 10n ** BigInt(TOKEN_DECIMALS);

/** A test cUSDT amount (6 decimals): two decimals (cut, never rounded up) from 1 up; the exact small value below 1. */
export function formatToken(amount: bigint): string {
  const neg = amount < 0n;
  const v = neg ? -amount : amount;
  const whole = v / UNIT;
  const frac = (v % UNIT).toString().padStart(TOKEN_DECIMALS, "0");
  let decimals = frac.slice(0, 2);
  if (whole === 0n && frac !== "000000") {
    const trimmed = frac.replace(/0+$/, "");
    decimals = trimmed.length > 2 ? trimmed : trimmed.padEnd(2, "0");
  }
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${decimals}`;
}

/** A prize, exactly: every decimal the token has, trailing zeros trimmed, at least two ("72.525", "43.55625", "3.00"). */
export function formatTokenExact(amount: bigint): string {
  const neg = amount < 0n;
  const v = neg ? -amount : amount;
  const frac = (v % UNIT).toString().padStart(TOKEN_DECIMALS, "0").replace(/0+$/, "").padEnd(2, "0");
  return `${neg ? "-" : ""}${(v / UNIT).toLocaleString("en-US")}.${frac}`;
}

/** The same for a short button label: a whole amount without its ".00" ("50", "3"); any other value as formatToken. */
export function formatTokenShort(amount: bigint): string {
  return amount % UNIT === 0n ? formatToken(amount).slice(0, -3) : formatToken(amount);
}

// ---- the guided ticket flow ---------------------------------------------------------------------------------------

export type TicketStep = "none" | "proof" | "confirmed";

/** The ticket as the chain shows it; a pending one carries the deposit its proof needs. */
export type TicketFlow = { step: TicketStep; depositId?: number; paid?: string };

/** The flow as the chain shows it after a reload (`ticketOf`: state 0 None, 1 Pending, 2 Confirmed). */
export function ticketResume(t: { state: number; depositId: number; paid: string }): TicketFlow {
  if (t.state === 1) return { step: "proof", depositId: t.depositId, paid: t.paid };
  if (t.state === 2) return { step: "confirmed" };
  return { step: "none" };
}

/** The steps of one "Buy a ticket" run: the faucet, the operator right, the buy, the proof with `confirm`. */
export type TicketStepId = "faucet" | "operator" | "buy" | "proof";
/** "encrypting": the buy step of a "call" vault while the price is encrypted in the browser (nothing sent yet). */
export type StepState = "todo" | "encrypting" | "active" | "done" | "failed";
export type TicketRunStep = { id: TicketStepId; state: StepState; hash?: string };

export const TICKET_STEP_TEXT: Record<TicketStepId, string> = {
  faucet: "Free test cUSDT from the faucet",
  operator: "Permission for the season to take the ticket price (30 days)",
  buy: "Ticket bought",
  proof: "Payment proven and recorded",
};

/** The step texts of a "call" vault (one player transaction buys the ticket; no operator step exists). */
export const TICKET_STEP_TEXT_CALL: Record<TicketStepId, string> = { ...TICKET_STEP_TEXT, buy: "Ticket bought (one transaction)" };

/** The step texts for a vault kind. */
export const ticketStepText = (kind: VaultKind): Record<TicketStepId, string> => (kind === "call" ? TICKET_STEP_TEXT_CALL : TICKET_STEP_TEXT);

/** What the buy step shows while the price is being encrypted in the browser ("call" vaults). */
export const ENCRYPTING_TEXT = "Encrypting…";

/**
 * The ordered steps of a ticket run from the chain's state: a pending ticket resumes at the proof, a confirmed one
 * needs nothing; otherwise the faucet (only for a wallet that never received the token and has not claimed it yet),
 * the operator right (only on an "operator" vault, and only when the vault does not have it), the buy and the proof.
 * A "call" vault (`kind`) never has an operator step: its buy is the one transfer-and-call transaction.
 */
export function ticketPlan(s: { ticket: TicketFlow; claimed: boolean; isOperator: boolean; hasBalanceHandle: boolean; kind?: VaultKind }): TicketStepId[] {
  if (s.ticket.step === "proof") return ["proof"];
  if (s.ticket.step === "confirmed") return [];
  const out: TicketStepId[] = [];
  if (!s.hasBalanceHandle && !s.claimed) out.push("faucet");
  if ((s.kind ?? "operator") === "operator" && !s.isOperator) out.push("operator");
  out.push("buy", "proof");
  return out;
}

export const ticketRunStart = (plan: readonly TicketStepId[]): TicketRunStep[] => plan.map((id) => ({ id, state: "todo" }));

/** The run with one step's state (and its hash, once known) changed. */
export function ticketRunMark(run: readonly TicketRunStep[], id: TicketStepId, state: StepState, hash?: string): TicketRunStep[] {
  return run.map((x) => (x.id === id ? { ...x, state, ...(hash ? { hash } : {}) } : x));
}

/** What a payment that did not arrive means, by whether the faucet is still there to fill the balance. */
export const rejectedText = (claimed: boolean) =>
  claimed ? "The payment did not arrive: your balance is below the ticket price." : "The payment did not arrive: no ticket. Get test cUSDT and try again.";

// ---- closing --------------------------------------------------------------------------------------------------------

/** Wallets per `count` call and ranks per `pay` call. */
export const COUNT_PAGE = 20;
export const PAY_PAGE = 8;

export type CloseStep = "confirm" | "count" | "finalize" | "pay";

export type CloseInput = {
  /** The season has ended by the chain's clock. */
  ended: boolean;
  /** The season before it is finalized (or this is season 0). */
  previousFinalized: boolean;
  finalized: boolean;
  /** Unresolved deposits of the season (`pendingDeposits`). */
  pendingDeposits: number;
  /** Confirmed tickets not counted yet. */
  uncounted: number;
  paidRanks: number;
  /** Paid ranks k (`phase().total` once finalized). */
  payable: number;
};

/**
 * What closing the season still needs, in order (empty: nothing left). Pending deposits and counting are allowed
 * before the season before it is finalized; finalize is not, so then the list stops before it ("blocked").
 */
export function closePlan(c: CloseInput): { steps: CloseStep[]; blocked: "not-ended" | "previous-open" | null } {
  if (c.finalized) return { steps: c.paidRanks < c.payable ? ["pay"] : [], blocked: null };
  if (!c.ended) return { steps: [], blocked: "not-ended" };
  const steps: CloseStep[] = [];
  if (c.pendingDeposits > 0) steps.push("confirm");
  if (c.uncounted > 0) steps.push("count");
  if (!c.previousFinalized) return { steps, blocked: "previous-open" };
  steps.push("finalize", "pay");
  return { steps, blocked: null };
}

/**
 * The season the "Close season N" control works on: the oldest closed season with prizes still to pay
 * (`closed`: closed seasons that had tickets, with paid ranks of payable), else the vault's `nextToClose()` (the
 * earliest ended season with a ticket that is not closed yet; null when none). Empty seasons are never offered:
 * the vault skips them.
 */
export function pickSeasonToClose(closed: readonly { season: number; paidRanks: number; payable: number }[], nextToClose: number | null): number | null {
  const unpaid = closed.filter((c) => c.paidRanks < c.payable).sort((x, y) => x.season - y.season)[0];
  return unpaid ? unpaid.season : nextToClose;
}

/** The latest closed season that had a ticket (for the "last finished season" panel), or null: skipped seasons never count. */
export function lastFinishedSeason(closed: readonly { season: number; confirmed: number; finalized: boolean }[]): number | null {
  const real = closed.filter((c) => c.finalized && c.confirmed > 0).map((c) => c.season);
  return real.length ? Math.max(...real) : null;
}

/**
 * What a season's pool holds besides its tickets, in words (null when nothing). Open season: the projected reserve
 * seed goes to it only if a ticket ranks; the carry comes from the empty seasons just before it. Closed season: the
 * seed it took (the carry is not shown by the vault once closed).
 */
export function poolNote(p: { seed: bigint; carry: bigint; closed: boolean }): string | null {
  const parts: string[] = [];
  if (p.seed > 0n) parts.push(`${formatToken(p.seed)} from the reserve${p.closed ? "" : " if a ticket ranks"}`);
  if (!p.closed && p.carry > 0n) parts.push(`${formatToken(p.carry)} carried over`);
  return parts.length ? `with ${parts.join(" and ")}` : null;
}

/** A confirmed ticket's part of its season's pool (SeasonVaultV2/V3 POOL_BPS: 85%; 10% treasury, 5% next season). */
const POOL_BPS = 8_500n;

/**
 * The line under a closed season's title: its pool, then the tickets. A vault's first season (index 0) takes nothing
 * from earlier seasons (no 5% shares, no dust, no skipped pools), so its pool is exactly what the treasury seeded,
 * 85% of each confirmed ticket and the reserve's seed: shown in those parts. Any other season, a price not read, or
 * parts that do not add up: the pool with its reserve seed and the ticket count, as before.
 */
export function closedPoolLine(
  p: { season: number; pool: bigint; seed: bigint; confirmed: number; ranked: number; price: bigint | null },
  unit: string,
): string {
  const head = `Pool ${formatToken(p.pool)} ${unit}`;
  const tickets = p.price === null ? null : BigInt(p.confirmed) * ((p.price * POOL_BPS) / 10_000n);
  const seeded = tickets === null ? -1n : p.pool - tickets - p.seed;
  if (p.season === 0 && tickets !== null && seeded >= 0n) {
    const parts: string[] = [];
    if (seeded > 0n) parts.push(`${formatToken(seeded)} seeded`);
    if (tickets > 0n) parts.push(`${formatToken(tickets)} from ${p.confirmed} ticket${p.confirmed === 1 ? "" : "s"}`);
    if (p.seed > 0n) parts.push(`${formatToken(p.seed)} from the reserve`);
    return `${head}${parts.length ? ` (${parts.join(", ")})` : ""} · ${p.ranked} ranked.`;
  }
  const note = poolNote({ seed: p.seed, carry: 0n, closed: true });
  return `${head}${note ? ` (${note})` : ""} · ${p.confirmed} ticket${p.confirmed === 1 ? "" : "s"}, ${p.ranked} ranked.`;
}

/**
 * The ended seasons where the player's own uncounted ticket may be (newest first): those not closed yet
 * (from `next`, the vault's nextToFinalize, up to the open season `current`), at most `lookBack` of them.
 */
export function ownLookBack(current: number, next: number, lookBack: number): number[] {
  const out: number[] = [];
  for (let s = current - 1; s >= Math.max(next, current - lookBack, 0); s--) out.push(s);
  return out;
}

// ---- the front-end lock --------------------------------------------------------------------------------------------

/**
 * A career that counts for the player's ticket in an ENDED season that is not counted yet: its Battle action waits
 * for the count (a battle now would be late play and could only lower the ticket).
 */
export function countLock(creatureId: number, s: { ended: boolean; ticket: Pick<TicketView, "state" | "counted">; creatures: readonly number[] }): boolean {
  return s.ended && s.ticket.state === 2 && !s.ticket.counted && s.creatures.includes(creatureId);
}

/** Whether a confirmed or pending ticket in the OPEN season counts this career (for the last-ten-minutes warning). */
export function countsInOpenSeason(creatureId: number, s: { ticket: Pick<TicketView, "state">; creatures: readonly number[] }): boolean {
  return s.ticket.state !== 0 && s.creatures.includes(creatureId);
}

/**
 * The Nest's ticket chip for the open season's confirmed ticket. The vault counts the first `careers` free-play eggs
 * hatched after the ticket, in hatch order: while some are left the next hatch is one of them (`counts`); once all are
 * hatched the chip says the ticket is full and a new egg will not count. `label` is all the chip shows (beside the
 * drawn ticket); `text`, the whole sentence, is its tooltip and accessible name.
 */
export function ticketCountsBadge(
  open: { season: number; shown?: number; ticket: Pick<TicketView, "state">; creatures: readonly number[] } | null,
  careers: number,
): { label: string; text: string; counts: boolean } | null {
  if (!open || open.ticket.state !== 2) return null;
  const season = open.shown ?? open.season;
  if (open.creatures.length >= careers)
    return { label: "Ranked full", text: `Your Season ${season} ticket already counts ${careers} careers. Wins in them still count; a new egg will not.`, counts: false };
  const n = open.creatures.length + 1;
  return { label: `Ranked ${n}/${careers}`, text: `Your Season ${season} ticket counts this career: ${n} of ${careers} so far.`, counts: true };
}

/** The Ranked rule line: which careers a ticket counts (the vault's own rule: first eggs after buying, in hatch order). */
export function ticketRuleText(price: bigint, careers: number, unit: string): string {
  return `One ticket per season (${formatToken(price)} ${unit}): the first ${careers} eggs you hatch after buying it count, in hatch order (your first game does not).`;
}

/** Your part on Ranked, with a confirmed ticket: the eggs it still counts, or that every counted career is hatched. */
export function ticketLeftText(careers: number, done: number): string {
  const left = careers - done;
  if (left <= 0) return `All ${careers} counted eggs are hatched. Their wins still count; new eggs do not.`;
  return `Your ticket counts your next ${left === 1 ? "egg" : `${left} eggs`}.`;
}

export const lockText = (season: number) => `Season ${season} is being counted: one moment, or count it now`;

// ---- the Ranked screen's layout ----------------------------------------------------------------------------------------

/**
 * Where the Ranked screen puts things. Before the vault's first season opens (`open` false: the chain's clock is
 * before genesis) there is no ticket button, only the opening countdown. A season with no ticket yet (always so before
 * genesis) has the last finished season of this vault and of each earlier vault right beside the standings; once
 * tickets exist they move below everything.
 */
export function rankedLayout(s: { open: boolean; tickets: number; lastFinal: number | null; earlier: number }) {
  const empty = s.tickets === 0;
  return {
    ticketButton: s.open,
    lastBeside: empty && s.lastFinal !== null,
    lastBelow: !empty && s.lastFinal !== null,
    earlierBeside: empty && s.earlier > 0,
    earlierBelow: !empty && s.earlier > 0,
  };
}

/** Where the player names themself on the Ranked screen: a pencil beside their own row of the standings, else in Your part. */
export function nameSpot(s: { standings: boolean; ownRow: boolean }): "row" | "panel" {
  return s.standings && s.ownRow ? "row" : "panel";
}

// ---- the entry limit (after the vault's last season players may enter) -----------------------------------------------

/**
 * Whether players may enter the vault's season open now. "open": as always (also before genesis, when nothing is
 * open yet). "closed": the season open on chain is past the config's `lastIndex`: the site sells no ticket for it and
 * shows no open season of this vault; `last` is the last season players could enter (index and shown number),
 * `nextShown` the number of the next season players can enter (elsewhere), `opensAt` when it opens (null: unknown).
 */
export type SeasonEntry = { kind: "open" } | { kind: "closed"; last: number; lastShown: number; nextShown: number; opensAt: number | null };

export function seasonEntry(at: { open: boolean; season: number }, cfg: Pick<SeasonConfig, "numberOffset" | "lastIndex" | "nextOpensAt">): SeasonEntry {
  if (cfg.lastIndex === undefined || !at.open || at.season <= cfg.lastIndex) return { kind: "open" };
  const lastShown = shownSeason(cfg.lastIndex, cfg.numberOffset);
  return { kind: "closed", last: cfg.lastIndex, lastShown, nextShown: lastShown + 1, opensAt: cfg.nextOpensAt ?? null };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A unix time as "13 Dec 2026, 14:00 UTC". */
export function utcText(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

/** The header's clock while entry is closed: the countdown to the next season's opening, or "soon". */
export function nextSeasonClock(now: number, opensAt: number | null): { label: string; text: string } {
  if (opensAt !== null && opensAt > now) return { label: "Opens in", text: countdownText(opensAt - now).replace(/ left$/, "") };
  return { label: "Opens", text: "soon" };
}

/** The headline's line while entry is closed. */
export function closedEntryText(e: Extract<SeasonEntry, { kind: "closed" }>, now: number): string {
  const when = e.opensAt !== null && e.opensAt > now ? `opens on ${utcText(e.opensAt)}` : "opens soon";
  return `Season ${e.lastShown} has ended. Season ${e.nextShown} ${when}.`;
}

/**
 * The Ranked screen while entry is closed: no ticket button; the last season players could enter keeps its live
 * standings and projected prizes until it is closed (`lastFinal` reaches it), then its final table; finished seasons
 * of this and earlier vaults sit in the main column (there is no open season to put them under).
 */
export function closedLayout(s: { last: number; lastFinal: number | null; earlier: number }) {
  const liveStandings = s.lastFinal !== s.last;
  return { ticketButton: false, liveStandings, prizes: liveStandings, lastBeside: s.lastFinal !== null, earlierBeside: s.earlier > 0 };
}

/** The open season a ticket line may talk about: none while entry is closed (no invitation to a season that cannot be entered). */
export function enterableOpen<T extends { season: number }>(open: T | null, cfg: Pick<SeasonConfig, "lastIndex">): T | null {
  return open && (cfg.lastIndex === undefined || open.season <= cfg.lastIndex) ? open : null;
}

/** The header's clock: time left in the open season, or the time until the first season opens. */
export function rankedClock(now: number, c: SeasonClock, season: number, open: boolean): { label: string; text: string } {
  if (open) return { label: "Time left", text: countdownText(seasonWindow(season, c).end - now) };
  return { label: "Opens in", text: countdownText(c.genesis - now).replace(/ left$/, "") };
}
