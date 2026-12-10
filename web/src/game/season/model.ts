// Ranked seasons, pure logic (contracts/contracts/season/SeasonVault.sol is the reference for every rule here):
// the season clock, the ranking key, the prize split, the ticket's price split, amounts of the 6-decimal test token,
// the guided ticket flow as a state machine, and the configuration gate (no vault configured: no season anywhere).

export type Hex = `0x${string}`;

// ---- configuration ------------------------------------------------------------------------------------------------

export type SeasonConfig = { vault: Hex; faucet: Hex; token: Hex; deployBlock: number; trial: boolean };

const isAddress = (a: unknown): a is Hex => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);

export type SeasonFields = { seasonVault?: unknown; seasonFaucet?: unknown; seasonToken?: unknown; seasonDeployBlock?: unknown };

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
  return { vault: seasonVault, faucet: seasonFaucet, token: seasonToken, deployBlock: seasonDeployBlock, trial: false };
}

// ---- clock --------------------------------------------------------------------------------------------------------

export type SeasonClock = { genesis: number; firstLength: number; length: number };

/** SeasonVault.seasonAt: the season open at unix time `t` (`open` false before genesis). */
export function seasonAt(t: number, c: SeasonClock): { open: boolean; season: number } {
  if (t < c.genesis) return { open: false, season: 0 };
  const firstEnd = c.genesis + c.firstLength;
  if (t < firstEnd) return { open: true, season: 0 };
  return { open: true, season: 1 + Math.floor((t - firstEnd) / c.length) };
}

/** SeasonVault.seasonWindow. */
export function seasonWindow(season: number, c: SeasonClock): { start: number; end: number } {
  const firstEnd = c.genesis + c.firstLength;
  if (season === 0) return { start: c.genesis, end: firstEnd };
  const start = firstEnd + (season - 1) * c.length;
  return { start, end: start + c.length };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Time left in a season, short; "ended, waiting to be closed" once over. */
export function countdownText(secondsLeft: number): string {
  const s = Math.floor(secondsLeft);
  if (s <= 0) return "ended, waiting to be closed";
  if (s < 60) return `${s} s left`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${pad2(s % 60)} s left`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ${pad2(Math.floor((s % 3600) / 60))} min left`;
  return `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h left`;
}

// ---- ranking and prizes -------------------------------------------------------------------------------------------

export type StandingRow = { wallet: string; scoreX2: number; radiant: number; scarred: number; order: number; counted: number[] };

/** The vault's order (closeSeason / _key): score descending, then more Radiant, then fewer Scarred, then the earlier ticket. */
export function compareStandings(a: StandingRow, b: StandingRow): number {
  return b.scoreX2 - a.scoreX2 || b.radiant - a.radiant || a.scarred - b.scarred || a.order - b.order;
}

export function rankStandings<T extends StandingRow>(rows: readonly T[]): T[] {
  return [...rows].sort(compareStandings);
}

export const BPS = 10_000n;
const SPLITS: Record<number, bigint[]> = { 1: [10_000n], 2: [6_500n, 3_500n] };
const TOP3 = [5_000n, 3_000n, 2_000n];

/** closeSeason's prizes for `tickets` tickets: 1 → 100%; 2 → 65/35; 3 or more → 50/30/20 to the top three; rounded down. */
export function prizeSplit(pool: bigint, tickets: number): bigint[] {
  if (tickets <= 0) return [];
  const bps = SPLITS[tickets] ?? TOP3;
  return bps.map((b) => (pool * b) / BPS);
}

/** A confirmed ticket's price: 85% to its season's pool, 10% to the treasury, 5% to the next season's pool. */
export function ticketShares(price: bigint): { pool: bigint; treasury: bigint; next: bigint } {
  const pool = (price * 8_500n) / BPS;
  const treasury = (price * 1_000n) / BPS;
  return { pool, treasury, next: price - pool - treasury };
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

// ---- the guided ticket flow ---------------------------------------------------------------------------------------

export type TicketStep = "none" | "operator" | "buying" | "proof" | "confirming" | "confirmed" | "rejected";

export type TicketFlow = { step: TicketStep; depositId?: number; paid?: string; paidValue?: boolean };

export type TicketEvent =
  | { type: "operator-done" }
  | { type: "bought"; depositId: number; paid: string }
  | { type: "proof"; value: boolean }
  | { type: "confirmed" };

/** Where "Buy a ticket" starts for a wallet without a ticket: the operator right first if the vault does not have it. */
export function initialTicketFlow(s: { ticket: "none"; isOperator: boolean }): TicketFlow {
  return { step: s.isOperator ? "buying" : "operator" };
}

/** The flow as the chain shows it after a reload (`ticketOf`: state 0 None, 1 Pending, 2 Confirmed). */
export function ticketResume(t: { state: number; depositId: number; paid: string }): TicketFlow {
  if (t.state === 1) return { step: "proof", depositId: t.depositId, paid: t.paid };
  if (t.state === 2) return { step: "confirmed" };
  return { step: "none" };
}

export function ticketFlowStep(s: TicketFlow, e: TicketEvent): TicketFlow {
  switch (e.type) {
    case "operator-done":
      return s.step === "operator" ? { step: "buying" } : s;
    case "bought":
      return s.step === "buying" ? { step: "proof", depositId: e.depositId, paid: e.paid } : s;
    case "proof":
      return s.step === "proof" ? { ...s, step: "confirming", paidValue: e.value } : s;
    case "confirmed":
      return s.step === "confirming" ? { ...s, step: s.paidValue ? "confirmed" : "rejected" } : s;
  }
}
