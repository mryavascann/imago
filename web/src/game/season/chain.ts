// Chain reads of the ranked season (SeasonVault, Faucet, the confidential test token) over the public RPC, through
// the game's read helper (game/chain.ts: same RPC fallback and freshness pin), and the vault's events from its
// deploy block. Reads of many tickets run a few at a time (public RPCs rate-limit bursts).
import { Interface, type Result } from "ethers";
import { getContractLogs, readContract } from "../chain";
import type { SeasonConfig, SeasonClock, StandingRow } from "./model";
import type { Hex } from "../types";

export const vaultInterface = new Interface([
  "function genesis() view returns (uint64)",
  "function firstLength() view returns (uint64)",
  "function length() view returns (uint64)",
  "function price() view returns (uint64)",
  "function careers() view returns (uint8)",
  "function maxTickets() view returns (uint16)",
  "function seasonInfo(uint256 season) view returns (uint64 start, uint64 end, uint256 confirmed, uint256 pendingTickets, uint64 pool, bool closed)",
  "function ticketList(uint256 season) view returns (address[])",
  "function ticketOf(uint256 season, address wallet) view returns (tuple(uint8 state, uint32 order, uint32 startIndex, uint64 depositId, bytes32 paid))",
  "function standing(uint256 season, address wallet) view returns (int256 scoreX2, uint256 radiant, uint256 scarred, uint32[] counted)",
  "function winners(uint256 season) view returns (tuple(address wallet, uint64 amount)[])",
  "function pendingDeposits(uint256 season) view returns (uint256[])",
  "function getDeposit(uint256 depositId) view returns (tuple(address from, uint64 amount, uint32 season, bool ticket, uint32 pos, bytes32 paid))",
  "function buyTicket() returns (uint256 depositId)",
  "function confirm(uint256 depositId, bytes cleartexts, bytes proof)",
  "function closeSeason(uint256 season, address[] ranked)",
  "event Deposited(uint256 indexed depositId, uint256 indexed season, address indexed from, uint64 amount, bool ticket, uint32 order, uint32 startIndex, bytes32 paid)",
  "event Resolved(uint256 indexed depositId, uint256 indexed season, address indexed from, bool paid)",
  "event PrizePaid(uint256 indexed season, uint256 rank, address indexed wallet, uint64 amount)",
  "event TreasuryPaid(uint256 indexed season, address indexed treasury, uint64 amount)",
  "event SeasonClosed(uint256 indexed season, uint256 tickets, uint64 pool, uint64 paid, uint64 carried)",
  "error NoOpenSeason()",
  "error NotOperator(address wallet)",
  "error AlreadyHasTicket(uint256 season, address wallet)",
  "error SeasonFull(uint256 season)",
  "error ZeroAmount()",
  "error UnknownDeposit(uint256 depositId)",
  "error NoTicket(uint256 season, address wallet)",
  "error SeasonNotEnded(uint256 season)",
  "error SeasonAlreadyClosed(uint256 season)",
  "error PreviousSeasonOpen(uint256 season)",
  "error PendingTickets(uint256 season, uint256 count)",
  "error WrongTicketCount(uint256 expected, uint256 given)",
  "error NotATicket(address wallet)",
  "error WrongOrder(uint256 index)",
  "error LowGas(uint256 left, uint256 needed)",
]);

export const faucetInterface = new Interface([
  "function drip()",
  "function claimed(address wallet) view returns (bool)",
  "function DRIP() view returns (uint64)",
  "error AlreadyClaimed(address wallet)",
]);

export const tokenInterface = new Interface([
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
]);

const n = (v: unknown) => Number(v);
const big = (v: unknown) => BigInt(v as bigint);

export type VaultParams = SeasonClock & { price: bigint; careers: number; maxTickets: number };

const paramsCache = new Map<string, Promise<VaultParams>>();

/** The vault's immutable parameters (read once per page load). */
export function readVaultParams(cfg: SeasonConfig): Promise<VaultParams> {
  let p = paramsCache.get(cfg.vault);
  if (!p) {
    const one = (fn: string) => readContract(cfg.vault, vaultInterface, fn, [], "latest").then((r) => r[0]);
    p = Promise.all(["genesis", "firstLength", "length", "price", "careers", "maxTickets"].map(one)).then(([g, f, l, price, c, m]) => ({
      genesis: n(g),
      firstLength: n(f),
      length: n(l),
      price: big(price),
      careers: n(c),
      maxTickets: n(m),
    }));
    p.catch(() => paramsCache.delete(cfg.vault));
    paramsCache.set(cfg.vault, p);
  }
  return p;
}

export type SeasonInfo = { season: number; start: number; end: number; confirmed: number; pendingTickets: number; pool: bigint; closed: boolean };

export async function readSeasonInfo(cfg: SeasonConfig, season: number): Promise<SeasonInfo> {
  const r = await readContract(cfg.vault, vaultInterface, "seasonInfo", [season]);
  return { season, start: n(r.start), end: n(r.end), confirmed: n(r.confirmed), pendingTickets: n(r.pendingTickets), pool: big(r.pool), closed: Boolean(r.closed) };
}

export type TicketView = { state: number; order: number; startIndex: number; depositId: number; paid: Hex };

const parseTicket = (t: Result): TicketView => ({ state: n(t.state), order: n(t.order), startIndex: n(t.startIndex), depositId: n(t.depositId), paid: String(t.paid) as Hex });

export async function readTicketOf(cfg: SeasonConfig, season: number, wallet: Hex): Promise<TicketView> {
  return parseTicket((await readContract(cfg.vault, vaultInterface, "ticketOf", [season, wallet]))[0] as Result);
}

/** Runs `fn` over `items`, `limit` at a time, keeping the order. */
export async function mapLimited<T, U>(items: readonly T[], limit: number, fn: (x: T) => Promise<U>): Promise<U[]> {
  const out = new Array<U>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Every confirmed ticket of a season with its live standing (the vault's own `standing`) and its ticket order. */
export async function readStandings(cfg: SeasonConfig, season: number): Promise<StandingRow[]> {
  const list = [...((await readContract(cfg.vault, vaultInterface, "ticketList", [season]))[0] as Iterable<unknown>)].map((a) => String(a) as Hex);
  return mapLimited(list, 4, async (wallet) => {
    const [st, t] = await Promise.all([readContract(cfg.vault, vaultInterface, "standing", [season, wallet]), readTicketOf(cfg, season, wallet)]);
    return { wallet, scoreX2: n(st.scoreX2), radiant: n(st.radiant), scarred: n(st.scarred), order: t.order, counted: [...(st.counted as Iterable<unknown>)].map(n) };
  });
}

export async function readWinners(cfg: SeasonConfig, season: number): Promise<{ wallet: Hex; amount: bigint }[]> {
  const r = (await readContract(cfg.vault, vaultInterface, "winners", [season]))[0] as Iterable<Result>;
  return [...r].map((p) => ({ wallet: String(p.wallet) as Hex, amount: big(p.amount) }));
}

export async function readPendingDeposits(cfg: SeasonConfig, season: number): Promise<number[]> {
  return [...((await readContract(cfg.vault, vaultInterface, "pendingDeposits", [season]))[0] as Iterable<unknown>)].map(n);
}

export async function readDepositHandle(cfg: SeasonConfig, depositId: number): Promise<Hex> {
  const d = (await readContract(cfg.vault, vaultInterface, "getDeposit", [depositId]))[0] as Result;
  return String(d.paid) as Hex;
}

export async function readClaimed(cfg: SeasonConfig, wallet: Hex): Promise<boolean> {
  return Boolean((await readContract(cfg.faucet, faucetInterface, "claimed", [wallet]))[0]);
}

export async function readIsOperator(cfg: SeasonConfig, wallet: Hex): Promise<boolean> {
  return Boolean((await readContract(cfg.token, tokenInterface, "isOperator", [wallet, cfg.vault]))[0]);
}

export async function readBalanceHandle(cfg: SeasonConfig, wallet: Hex): Promise<Hex> {
  return String((await readContract(cfg.token, tokenInterface, "confidentialBalanceOf", [wallet]))[0]) as Hex;
}

export type ClosedSeason = { season: number; tickets: number; pool: bigint; paid: bigint; carried: bigint; txHash: string; blockNumber: number };

/** Closed seasons from the vault's `SeasonClosed` events (newest first), with their closing transaction. */
export async function readClosedSeasons(cfg: SeasonConfig): Promise<ClosedSeason[]> {
  const logs = await getContractLogs(cfg.vault, vaultInterface, "SeasonClosed", [], cfg.deployBlock);
  return logs
    .map((l) => ({ season: n(l.args.season), tickets: n(l.args.tickets), pool: big(l.args.pool), paid: big(l.args.paid), carried: big(l.args.carried), txHash: l.txHash, blockNumber: l.blockNumber }))
    .sort((a, b) => b.season - a.season);
}
