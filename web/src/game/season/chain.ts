// Chain reads of the ranked season (SeasonVaultV2, the faucet, the confidential test token) over the public RPC,
// through the game's read helper (game/chain.ts: same RPC fallback, freshness pin and catch-up after our own
// transactions), the season clock from the latest block's timestamp (the vault's clock, not this device's), and the
// vault's events. Reads of many tickets run a few at a time (public RPCs rate-limit bursts).
import { Interface, type Result } from "ethers";
import { withRead } from "../../chain/rpc";
import { getContractLogs, readContract } from "../chain";
import { payoutScanFrom, payoutTxs, type PayoutTxs } from "./payouts";
import type { SeasonConfig, SeasonClock, StandingRow, TicketView } from "./model";
import type { Hex } from "../types";

export const vaultInterface = new Interface([
  "function genesis() view returns (uint64)",
  "function firstLength() view returns (uint64)",
  "function length() view returns (uint64)",
  "function price() view returns (uint64)",
  "function careers() view returns (uint8)",
  "function maxTickets() view returns (uint16)",
  "function paidBps() view returns (uint16)",
  "function seedPerSeason() view returns (uint64)",
  "function bands() view returns (uint16[8] weights, uint16[5] limitsBps)",
  "function nextToFinalize() view returns (uint256)",
  "function nextToClose() view returns (bool any, uint256 season)",
  "function projectedSeed(uint256 season) view returns (uint64)",
  "function projectedCarry(uint256 season) view returns (uint64)",
  "function seasonInfo(uint256 season) view returns (tuple(uint64 start, uint64 end, uint256 confirmed, uint256 pendingTickets, uint64 pool, uint64 seed, bool finalized, uint256 countedTickets, uint256 playedTickets, uint256 ranked, uint256 paidRanks))",
  "function phase(uint256 season) view returns (uint8 p, uint256 done, uint256 total)",
  "function prizeTable(uint256 season) view returns (uint64[] prizes, uint64 dust)",
  "function ticketList(uint256 season) view returns (address[])",
  "function uncounted(uint256 season) view returns (address[])",
  "function rankedList(uint256 season) view returns (address[])",
  "function ticketOf(uint256 season, address wallet) view returns (tuple(uint8 state, uint32 order, uint32 startIndex, uint64 depositId, bool counted, bool played, uint32 rank, bytes32 paid, uint256 key))",
  "function standing(uint256 season, address wallet) view returns (int256 scoreX2, uint256 radiant, uint256 scarred, uint32[] creatures, bool played, uint32 unsettled)",
  "function prizeOf(uint256 season, address wallet) view returns (uint64)",
  "function pendingDeposits(uint256 season) view returns (uint256[])",
  "function getDeposit(uint256 depositId) view returns (tuple(address from, uint64 amount, uint32 season, uint8 kind, uint32 pos, bytes32 paid))",
  "function buyTicket() returns (uint256 depositId)",
  "function confirm(uint256 depositId, bytes cleartexts, bytes proof)",
  "function count(uint256 season, address[] wallets)",
  "function finalize(uint256 season, address[] ranked)",
  "function pay(uint256 season, uint256 max)",
  "event Deposited(uint256 indexed depositId, uint256 indexed season, address indexed from, uint64 amount, uint8 kind, uint32 order, uint32 startIndex, bytes32 paid)",
  "event Resolved(uint256 indexed depositId, uint256 indexed season, address indexed from, bool paid)",
  "event ReserveFunded(uint256 indexed depositId, uint64 amount, uint64 reserve)",
  "event Seeded(uint256 indexed season, uint64 amount, uint64 reserveLeft)",
  "event Counted(uint256 indexed season, address indexed wallet, int256 scoreX2, uint256 radiant, uint256 scarred, bool played)",
  "event Finalized(uint256 indexed season, uint256 ranked, uint256 paidRanks, uint64 pool, uint64 floor, uint64 dust)",
  "event PrizePaid(uint256 indexed season, uint256 rank, address indexed wallet, uint64 amount)",
  "event TreasuryPaid(uint256 indexed season, address indexed treasury, uint64 amount)",
  "error NoOpenSeason()",
  "error NotOperator(address wallet)",
  "error NotTreasury()",
  "error AlreadyHasTicket(uint256 season, address wallet)",
  "error SeasonFull(uint256 season)",
  "error ZeroAmount()",
  "error UnknownDeposit(uint256 depositId)",
  "error NoTicket(uint256 season, address wallet)",
  "error SeasonNotEnded(uint256 season)",
  "error SeasonFinalized(uint256 season)",
  "error NotFinalized(uint256 season)",
  "error PreviousSeasonOpen(uint256 season)",
  "error PendingTickets(uint256 season, uint256 count)",
  "error UncountedTickets(uint256 season, uint256 uncounted)",
  "error NotCountable(address wallet)",
  "error Unsettled(uint256 creatureId)",
  "error WrongTicketCount(uint256 expected, uint256 given)",
  "error NotRanked(address wallet)",
  "error WrongOrder(uint256 index)",
  "error AllPaid(uint256 season)",
  "error LowGas(uint256 left, uint256 needed)",
  "error BadParameters()",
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

/**
 * The token's transfer-and-call (the one-transaction ticket of a SeasonVaultV3, selector 0xde642119) with the vault's
 * errors, which its hook reverts with through the token.
 */
export const tokenCallInterface = new Interface([
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  ...vaultInterface.fragments.filter((f) => f.type === "error").map((f) => f.format("full")),
  "error NotToken(address caller)",
]);

const n = (v: unknown) => Number(v);
const big = (v: unknown) => BigInt(v as bigint);
const addresses = (v: unknown) => [...(v as Iterable<unknown>)].map((a) => String(a) as Hex);
const vault = (cfg: SeasonConfig, fn: string, args: unknown[] = []) => readContract(cfg.vault, vaultInterface, fn, args);

// ---- the chain's clock ------------------------------------------------------------------------------------------------

const nowSec = () => Math.floor(Date.now() / 1000);
/** Seconds the chain's clock (the latest block's timestamp, the vault's `block.timestamp`) is behind this device's (negative: ahead). */
let chainLag = 0;
/** Unix time by the chain's clock (as of the last `syncChainClock`). */
export const chainNow = () => nowSec() - chainLag;
/** Reads the latest block and sets the chain's clock from its timestamp. */
export async function syncChainClock(): Promise<number> {
  const block = await withRead((p) => p.getBlock("latest"));
  // negative when this device's clock is behind the chain: chainNow() still follows the latest block
  if (block) chainLag = nowSec() - block.timestamp;
  return chainNow();
}

// ---- parameters ---------------------------------------------------------------------------------------------------

export type VaultParams = SeasonClock & { price: bigint; careers: number; maxTickets: number; paidBps: number; seedPerSeason: bigint; weights: number[]; limitsBps: number[] };

const paramsCache = new Map<string, Promise<VaultParams>>();

/** The vault's immutable parameters (read once per page load). */
export function readVaultParams(cfg: SeasonConfig): Promise<VaultParams> {
  let p = paramsCache.get(cfg.vault);
  if (!p) {
    const one = (fn: string) => readContract(cfg.vault, vaultInterface, fn, [], "latest").then((r) => r[0]);
    p = Promise.all([
      Promise.all(["genesis", "firstLength", "length", "price", "careers", "maxTickets", "paidBps", "seedPerSeason"].map(one)),
      readContract(cfg.vault, vaultInterface, "bands", [], "latest"),
    ]).then(([[g, f, l, price, c, m, paid, seed], b]) => ({
      genesis: n(g),
      firstLength: n(f),
      length: n(l),
      price: big(price),
      careers: n(c),
      maxTickets: n(m),
      paidBps: n(paid),
      seedPerSeason: big(seed),
      weights: [...(b.weights as Iterable<unknown>)].map(n),
      limitsBps: [...(b.limitsBps as Iterable<unknown>)].map(n),
    }));
    p.catch(() => paramsCache.delete(cfg.vault));
    paramsCache.set(cfg.vault, p);
  }
  return p;
}

export async function readDripAmount(cfg: SeasonConfig): Promise<bigint> {
  return big((await readContract(cfg.faucet, faucetInterface, "DRIP", [], "latest"))[0]);
}

// ---- seasons ------------------------------------------------------------------------------------------------------

/** SeasonVaultV2.SeasonView (`pool`: finalized, the prize pool; otherwise the projected pool, the seed included). */
export type SeasonView = {
  season: number;
  start: number;
  end: number;
  confirmed: number;
  pendingTickets: number;
  pool: bigint;
  seed: bigint;
  finalized: boolean;
  countedTickets: number;
  playedTickets: number;
  ranked: number;
  paidRanks: number;
};

export async function readSeasonInfo(cfg: SeasonConfig, season: number): Promise<SeasonView> {
  const v = (await vault(cfg, "seasonInfo", [season]))[0] as Result;
  return {
    season,
    start: n(v.start),
    end: n(v.end),
    confirmed: n(v.confirmed),
    pendingTickets: n(v.pendingTickets),
    pool: big(v.pool),
    seed: big(v.seed),
    finalized: Boolean(v.finalized),
    countedTickets: n(v.countedTickets),
    playedTickets: n(v.playedTickets),
    ranked: n(v.ranked),
    paidRanks: n(v.paidRanks),
  };
}

export async function readPhase(cfg: SeasonConfig, season: number): Promise<{ p: number; done: number; total: number }> {
  const r = await vault(cfg, "phase", [season]);
  return { p: n(r.p), done: n(r.done), total: n(r.total) };
}

/** The first season not closed yet: every season below it is finalized or was skipped (empty). */
export async function readNextToFinalize(cfg: SeasonConfig): Promise<number> {
  return n((await vault(cfg, "nextToFinalize"))[0]);
}

/** The earliest ENDED season not closed yet that has a ticket (confirmed or pending), or null. */
export async function readNextToClose(cfg: SeasonConfig): Promise<number | null> {
  const r = await vault(cfg, "nextToClose");
  return Boolean(r.any) ? n(r.season) : null;
}

/** The pools an unclosed season takes from the empty seasons right before it (0 once closed). */
export async function readProjectedCarry(cfg: SeasonConfig, season: number): Promise<bigint> {
  return big((await vault(cfg, "projectedCarry", [season]))[0]);
}

/** How far back the screens look for closed seasons and for the player's own tickets (daily seasons: a month). */
export const LOOK_BACK_SEASONS = 30;

/** Closed seasons never change except their paid ranks; a closed season without a ticket (skipped) never changes. */
const emptyClosed = new Set<string>();

/**
 * The closed seasons that had a ticket among the last LOOK_BACK_SEASONS below `next` (nextToFinalize), newest
 * first, each with its phase (paid ranks of payable). Skipped seasons are remembered and not read again.
 */
export async function readClosedWithTickets(cfg: SeasonConfig, next: number): Promise<(SeasonView & { payable: number })[]> {
  const list = Array.from({ length: Math.min(LOOK_BACK_SEASONS, next) }, (_, i) => next - 1 - i).filter((s) => !emptyClosed.has(`${cfg.vault}:${s}`));
  const infos = await mapLimited(list, 4, (s) => readSeasonInfo(cfg, s));
  const withTickets = infos.filter((v) => {
    if (v.finalized && v.confirmed === 0 && v.pendingTickets === 0) {
      emptyClosed.add(`${cfg.vault}:${v.season}`);
      return false;
    }
    return v.finalized;
  });
  return mapLimited(withTickets, 4, async (v) => ({ ...v, payable: (await readPhase(cfg, v.season)).total }));
}

/** The prize of every paid rank (rank 1 first): fixed once finalized, else the projection for the tickets so far. */
export async function readPrizeTable(cfg: SeasonConfig, season: number): Promise<bigint[]> {
  return [...((await vault(cfg, "prizeTable", [season])).prizes as Iterable<unknown>)].map(big);
}

export async function readTicketList(cfg: SeasonConfig, season: number): Promise<Hex[]> {
  return addresses((await vault(cfg, "ticketList", [season]))[0]);
}

export async function readUncounted(cfg: SeasonConfig, season: number): Promise<Hex[]> {
  return addresses((await vault(cfg, "uncounted", [season]))[0]);
}

/**
 * The transactions that closed and paid a closed season (game/season/payouts.ts): its Finalized and PrizePaid events,
 * read from about the block where it ended (`end`, unix seconds) to the latest, filtered by the season's topic.
 */
export async function readSeasonPayouts(cfg: SeasonConfig, season: number, end: number): Promise<PayoutTxs> {
  const head = await withRead((p) => p.getBlock("latest"));
  if (!head) return payoutTxs(season, []);
  const from = payoutScanFrom({ head: head.number, headTime: head.timestamp, end, deployBlock: cfg.deployBlock });
  const [fin, paid] = await Promise.all([
    getContractLogs(cfg.vault, vaultInterface, "Finalized", [season], from),
    getContractLogs(cfg.vault, vaultInterface, "PrizePaid", [season], from),
  ]);
  return payoutTxs(season, [...fin, ...paid].map((l) => ({ ...l, args: l.args.toObject() })));
}

export async function readRankedList(cfg: SeasonConfig, season: number): Promise<Hex[]> {
  return addresses((await vault(cfg, "rankedList", [season]))[0]);
}

export async function readPrizeOf(cfg: SeasonConfig, season: number, wallet: Hex): Promise<bigint> {
  return big((await vault(cfg, "prizeOf", [season, wallet]))[0]);
}

// ---- tickets --------------------------------------------------------------------------------------------------------

const parseTicket = (t: Result): TicketView => ({
  state: n(t.state),
  order: n(t.order),
  startIndex: n(t.startIndex),
  depositId: n(t.depositId),
  counted: Boolean(t.counted),
  played: Boolean(t.played),
  rank: n(t.rank),
  paid: String(t.paid) as Hex,
  key: big(t.key),
});

export async function readTicketOf(cfg: SeasonConfig, season: number, wallet: Hex): Promise<TicketView> {
  return parseTicket((await vault(cfg, "ticketOf", [season, wallet]))[0] as Result);
}

export type Standing = Omit<StandingRow, "wallet" | "order">;

/** The vault's live standing of a wallet's ticket (it reverts NoTicket for a wallet without one). */
export async function readStanding(cfg: SeasonConfig, season: number, wallet: Hex): Promise<Standing> {
  const st = await vault(cfg, "standing", [season, wallet]);
  return {
    scoreX2: n(st.scoreX2),
    radiant: n(st.radiant),
    scarred: n(st.scarred),
    creatures: [...(st.creatures as Iterable<unknown>)].map(n),
    played: Boolean(st.played),
    unsettled: n(st.unsettled),
  };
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

export type StandingWithTicket = StandingRow & { ticket: TicketView };

/** Every confirmed ticket of a season with its live standing (the vault's own `standing`) and its ticket. */
export async function readStandings(cfg: SeasonConfig, season: number): Promise<StandingWithTicket[]> {
  const list = await readTicketList(cfg, season);
  return mapLimited(list, 4, async (wallet) => {
    const [st, t] = await Promise.all([readStanding(cfg, season, wallet), readTicketOf(cfg, season, wallet)]);
    return { wallet, ...st, order: t.order, ticket: t };
  });
}

/** The tickets of a season as `finalize` needs them (counted, played, the stored key). */
export async function readTicketsForFinalize(cfg: SeasonConfig, season: number): Promise<{ wallet: Hex; counted: boolean; played: boolean; key: bigint }[]> {
  const list = await readTicketList(cfg, season);
  return mapLimited(list, 4, async (wallet) => ({ wallet, ...(await readTicketOf(cfg, season, wallet)) }));
}

// ---- deposits, faucet, token ----------------------------------------------------------------------------------------

export async function readPendingDeposits(cfg: SeasonConfig, season: number): Promise<number[]> {
  return [...((await vault(cfg, "pendingDeposits", [season]))[0] as Iterable<unknown>)].map(n);
}

export async function readDepositHandle(cfg: SeasonConfig, depositId: number): Promise<Hex> {
  const d = (await vault(cfg, "getDeposit", [depositId]))[0] as Result;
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
