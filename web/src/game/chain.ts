// Chain reads of the game contract over the public RPC (never the wallet): views, block-pinned reads and events.
import { Interface, type Log, type Result } from "ethers";
import artifact from "../abi/ImagoGame.json";
import { withLogCopy } from "../chain/logSnapshot";
import { noteOwnBlock, withLogRead, withRead } from "../chain/rpc";
import { createStore } from "../lib/store";
import { sleep } from "../lib/time";
import { createFreshness, justCreated, noteCreated, noteReceipt, pinFor, readFresh, type IdKind } from "./fresh";
import { DEPLOYMENT, GAME } from "./deployment";
import { END_REASON, EVO_CLASS, STATUS, type Battle, type BattleHandles, type Creature, type CreatureHandles, type Hex, type PoolCounts } from "./types";

export const gameInterface = new Interface(artifact.abi);

type BlockTag = number | "latest";

// ---- freshness after our own transactions (see fresh.ts) ---------------------------------------------------------

const freshness = createFreshness();
/** True while a read waits for the RPC node to catch up with one of our own transactions. */
export const chainCatchingUp = createStore(false);

/** Call with the block of every own confirmed transaction: reads right after it are pinned to that block. */
export function noteOwnReceipt(blockNumber: number): void {
  noteReceipt(freshness, blockNumber, Date.now());
  // and reads or sends that reach a node behind it are retried quietly for a while (chain/catchUp.ts)
  noteOwnBlock(blockNumber);
}

/** Call with an id our own transaction just created: a "no such creature / battle" answer for it is retried. */
export function noteCreatedId(kind: IdKind, id: number): void {
  noteCreated(freshness, kind, id, Date.now());
}

/** Name of the game contract's custom error in a failed call, if it is one (local copy: errors.ts imports this file). */
function revertName(err: unknown): string | null {
  let e = err as Record<string, unknown> | undefined;
  for (let i = 0; e && i < 6; i++) {
    for (const v of [e.data, (e.info as { error?: { data?: unknown } })?.error?.data, (e.error as { data?: unknown })?.data]) {
      if (typeof v === "string" && /^0x[0-9a-fA-F]{8}/.test(v)) {
        try {
          return gameInterface.parseError(v)?.name ?? "revert";
        } catch {
          return "revert";
        }
      }
    }
    e = (e.cause ?? e.error) as Record<string, unknown> | undefined;
  }
  return (err as { code?: string })?.code === "CALL_EXCEPTION" ? "revert" : null;
}

const UNKNOWN_ID: Record<string, IdKind> = { UnknownCreature: "creature", UnknownBattle: "battle" };

async function call(fn: string, args: unknown[], blockTag?: BlockTag): Promise<Result> {
  const data = gameInterface.encodeFunctionData(fn, args);
  const once = async (tag: BlockTag) => gameInterface.decodeFunctionResult(fn, await withRead((p) => p.call({ to: GAME, data, blockTag: tag })));
  if (blockTag !== undefined) return once(blockTag);
  const id = typeof args[0] === "number" || typeof args[0] === "bigint" ? Number(args[0]) : null;
  return readFresh(once, {
    pin: pinFor(freshness, Date.now()),
    isRevert: (err) => revertName(err) !== null,
    isFreshNotFound: (err) => {
      const kind = UNKNOWN_ID[revertName(err) ?? ""];
      return !!kind && id !== null && justCreated(freshness, kind, id, Date.now());
    },
    onLag: (on) => chainCatchingUp.set(on),
    sleep,
  });
}

/**
 * A view call on another contract (the season vault, its faucet, the token) with the same freshness rule as the
 * game's reads: right after one of our own transactions the read is pinned to that block.
 */
export async function readContract(to: Hex, iface: Interface, fn: string, args: unknown[] = [], blockTag?: BlockTag): Promise<Result> {
  const data = iface.encodeFunctionData(fn, args);
  const once = async (tag: BlockTag) => iface.decodeFunctionResult(fn, await withRead((p) => p.call({ to, data, blockTag: tag })));
  if (blockTag !== undefined) return once(blockTag);
  return readFresh(once, {
    pin: pinFor(freshness, Date.now()),
    isRevert: (err) => (err as { code?: string })?.code === "CALL_EXCEPTION" || /revert/i.test(String((err as Error)?.message)),
    isFreshNotFound: () => false,
    onLag: (on) => chainCatchingUp.set(on),
    sleep,
  });
}

const n = (v: unknown) => Number(v);
const hexes = (xs: unknown) => [...(xs as Iterable<unknown>)].map((x) => String(x) as Hex);

export function parseCreature(id: number, v: Result): Creature {
  return {
    id,
    owner: String(v.owner) as Hex,
    mode: n(v.mode),
    status: STATUS[n(v.status)] ?? "none",
    endReason: END_REASON[n(v.endReason)] ?? "none",
    seed: Boolean(v.seed),
    battlesPlayed: n(v.battlesPlayed),
    wins: n(v.wins),
    hearts: n(v.hearts),
    defenses: n(v.defenses),
    opponent: n(v.opponent),
    arena: n(v.arena),
    inPool: Boolean(v.inPool),
    evolvedAt: n(v.evolvedAt),
    evoClass: EVO_CLASS[n(v.evoClass)] ?? "none",
    guessElement: n(v.guessElement),
    guessAffinity: n(v.guessAffinity),
    element: n(v.element),
    form: n(v.form),
    cardX2: n(v.cardX2),
    scoreX2: n(v.scoreX2),
    lastBattle: n(v.lastBattle),
    lastBattleSettled: Boolean(v.lastBattleSettled),
    setupBattle: n(v.setupBattle),
    lastActive: n(v.lastActive),
    popped: Boolean(v.popped),
    battles: [...(v.battles as Iterable<unknown>)].map(n),
    candidates: [...(v.candidates as Iterable<unknown>)].map(n),
    seedKind: n(v.seedKind),
    reservedFor: n(v.reservedFor),
  };
}

export async function readCreature(id: number, blockTag?: BlockTag): Promise<Creature> {
  const r = await call("getCreature", [id], blockTag);
  return parseCreature(id, r[0] as Result);
}

export async function readBattle(battleId: number, blockTag?: BlockTag): Promise<Battle> {
  const b = (await call("getBattle", [battleId], blockTag))[0] as Result;
  return {
    id: battleId,
    challenger: n(b.challenger),
    defender: n(b.defender),
    defenderSetup: n(b.defenderSetup),
    arena: n(b.arena),
    battleNo: n(b.battleNo),
    evolved: Boolean(b.evolved),
    defenderEvolved: Boolean(b.defenderEvolved),
    settled: Boolean(b.settled),
    challengerWins: Boolean(b.challengerWins),
    diceRevealed: Boolean(b.diceRevealed),
    autoEvolve: Boolean(b.autoEvolve),
    weakHit: n(b.weakHit),
    winner: String(b.winner) as Hex,
    setup: String(b.setup) as Hex,
    dice: String(b.dice) as Hex,
  };
}

export async function readCreatureHandles(id: number): Promise<CreatureHandles> {
  const r = await call("getCreatureHandles", [id]);
  const nature = r[0] as Result;
  const evo = r[1] as Result;
  const record = r[2] as Result;
  return {
    element: String(nature.element) as Hex,
    affinity: String(nature.affinity) as Hex,
    evolved: Boolean(evo.evolved),
    evoCode: String(evo.code) as Hex,
    recordValid: String(record.valid) as Hex,
    seedSetup: String(r[3]) as Hex,
  };
}

/** Creature ids owned by `owner`, in hatch order (seeds included). */
export async function readCreaturesOf(owner: Hex): Promise<number[]> {
  return [...((await call("creaturesOf", [owner]))[0] as Iterable<unknown>)].map(n);
}

/** Whether this wallet may still start its first game (it has not hatched any creature yet). */
export async function readFirstGameOpen(owner: Hex): Promise<boolean> {
  return Boolean((await call("firstGameOpen", [owner]))[0]);
}

export async function readStock(): Promise<{ count: number; ids: number[] }> {
  const [c, s] = await Promise.all([call("stockCount", []), call("getStock", [])]);
  return { count: n(c[0]), ids: [...(s[0] as Iterable<unknown>)].map(n) };
}

/** Handles `publish` checks for these creatures and battles, in order (ExitLib.publishHandles). */
export async function readPublishHandles(creatureIds: number[], battleIds: number[]): Promise<Hex[]> {
  return hexes((await call("publishHandles", [creatureIds, battleIds]))[0]);
}

const ZERO_HANDLE = `0x${"0".repeat(64)}`;
export const isZeroHandle = (h: string) => h === ZERO_HANDLE || BigInt(h) === 0n;

// ---- battle view handles (emitted in BattleHandles, never stored) -------------------------------------------

const handlesKey = (battleId: number) => `imago:${GAME.toLowerCase()}:v2:handles:${battleId}`;

export function parseBattleHandles(args: Result): BattleHandles {
  return {
    battleId: n(args.battleId),
    winner: String(args.winner) as Hex,
    shared: String(args.shared) as Hex,
    ownChallenger: String(args.ownChallenger) as Hex,
    ownDefender: String(args.ownDefender) as Hex,
    setup: String(args.setup) as Hex,
    dice: String(args.dice) as Hex,
    defenderValid: String(args.defenderValid) as Hex,
  };
}

/** Remembers handles read from a receipt (they never change), so no log query is needed later. */
export function rememberBattleHandles(h: BattleHandles) {
  try {
    globalThis.localStorage?.setItem(handlesKey(h.battleId), JSON.stringify(h));
  } catch {
    /* storage full or blocked */
  }
}

/** The view handles of a battle: from this browser's memory, else from its `BattleHandles` event. */
export async function readBattleHandles(battleId: number, fromBlock?: number): Promise<BattleHandles> {
  try {
    const raw = globalThis.localStorage?.getItem(handlesKey(battleId));
    if (raw) return JSON.parse(raw) as BattleHandles;
  } catch {
    /* fall through to the chain */
  }
  // a battle just confirmed may not be visible on a lagging node yet: re-read a few times
  for (let k = 0; ; k++) {
    const l = (await getGameLogs("BattleHandles", [battleId], fromBlock))[0];
    if (l) {
      const h = parseBattleHandles(l.args);
      rememberBattleHandles(h);
      return h;
    }
    if (k >= 5) throw new Error(`No BattleHandles event for battle #${battleId} on the RPC yet.`);
    await sleep(1_500);
  }
}

export async function readSettlementHandles(battleId: number, blockTag?: BlockTag): Promise<Hex[]> {
  return hexes((await call("settlementHandles", [battleId], blockTag))[0]);
}

export async function readPendingBattle(id: number): Promise<number> {
  return n((await call("pendingBattle", [id]))[0]);
}

export async function readPoolCounts(): Promise<PoolCounts> {
  const r = await call("poolCounts", []);
  return { unevolved: n(r[0]), evolved: n(r[1]), seeds: n(r[2]), players: n(r[3]) };
}

export async function readTotals(): Promise<{ creatures: number; battles: number; seeds: number; radiant: number }> {
  const [c, b, s, r] = await Promise.all([call("creatureCount", []), call("battleCount", []), call("seedCount", []), call("radiantCount", [])]);
  return { creatures: n(c[0]), battles: n(b[0]), seeds: n(s[0]), radiant: n(r[0]) };
}

/**
 * Reads at (or after) `atBlock` until `ready` holds. Load-balanced public RPCs sometimes answer from a node one
 * block behind the receipt: the block is pinned and the read repeated (a lagging node errors or returns old state).
 */
export async function readWhen<T>(
  read: (blockTag: BlockTag) => Promise<T>,
  atBlock: number,
  ready: (v: T) => boolean,
  { tries = 30, intervalMs = 1_000 } = {},
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const v = await read(atBlock);
      if (ready(v)) return v;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  // the pinned block may be pruned on some nodes: one last read at latest
  const v = await read("latest");
  if (ready(v)) return v;
  throw new Error(`State at block ${atBlock} not visible on the RPC after ${tries} reads${lastErr ? ` (${(lastErr as Error).message})` : ""}`);
}

// ---- events ------------------------------------------------------------------------------------------------------

export type ParsedLog = { name: string; args: Result; txHash: string; blockNumber: number; logIndex: number };

/** getLogs over [fromBlock, latest] in windows (public RPCs cap the range); shrinks the window when refused. */
export async function getGameLogs(event: string, args: unknown[], fromBlock = DEPLOYMENT.deployBlock): Promise<ParsedLog[]> {
  return getContractLogs(GAME, gameInterface, event, args, Math.max(fromBlock, DEPLOYMENT.deployBlock));
}

/** The same windowed getLogs for any contract (e.g. the season vault from its deploy block). */
export async function getContractLogs(address: Hex, iface: Interface, event: string, args: unknown[], fromBlock: number): Promise<ParsedLog[]> {
  const ev = iface.getEvent(event);
  if (!ev) throw new Error(`Unknown event ${event}`);
  const topics = iface.encodeFilterTopics(ev, args);
  const parse = (log: Pick<Log, "topics" | "data" | "transactionHash" | "blockNumber" | "index">): ParsedLog | null => {
    try {
      const p = iface.parseLog({ topics: [...log.topics], data: log.data });
      return p ? { name: p.name, args: p.args, txHash: log.transactionHash, blockNumber: log.blockNumber, logIndex: log.index } : null;
    } catch {
      return null;
    }
  };
  // the head of the node the logs come from (the history RPCs, rpc.ts withLogRead)
  let head = await withLogRead((p) => p.getBlockNumber());
  // right after one of our own transactions, wait until the node has its block (its events are in it)
  const pin = pinFor(freshness, Date.now());
  if (pin !== null && head < pin) {
    chainCatchingUp.set(true);
    for (let i = 0; head < pin && i < 30; i++) {
      await sleep(1_000);
      head = await withLogRead((p) => p.getBlockNumber());
    }
    chainCatchingUp.set(false);
  }
  /** [start, latest] over the history RPCs, in windows. */
  const scan = async (start: number): Promise<ParsedLog[]> => {
    const out: ParsedLog[] = [];
    if (start > head) return out;
    let step = 50_000;
    let hiccups = 0;
    for (let from = start; ; ) {
      // the last window ends at "latest": a load-balanced RPC may answer from a node a block behind `head`
      const last = from + step - 1 >= head;
      const to: number | "latest" = last ? "latest" : from + step - 1;
      try {
        const logs = await withLogRead((p) => p.getLogs({ address, topics, fromBlock: from, toBlock: to }));
        for (const l of logs) {
          const parsed = parse(l);
          if (parsed) out.push(parsed);
        }
        if (last) break;
        from = (to as number) + 1;
        // a few hiccups spread over a long scan are not one failing window
        hiccups = 0;
      } catch (err) {
        if (++hiccups <= 4) {
          if (step > 500 && /range|limit|too many|exceed|10000|response size/i.test(String((err as Error)?.message))) step = Math.floor(step / 5);
          await sleep(800 * hiccups);
          continue;
        }
        throw err;
      }
    }
    return out;
  };
  // when the history RPCs fail, the old part comes from the site's saved copy (chain/logSnapshot.ts)
  return (await withLogCopy({ address, topics, fromBlock, scan, fromCopy: parse })).logs;
}

/** Ids of the creatures hatched by `owner` (seeds included), oldest first (the contract's `creaturesOf`). */
export async function findOwnedCreatures(owner: Hex): Promise<number[]> {
  return readCreaturesOf(owner);
}

/** BattleFought events of a challenger since `fromBlock` (recovers a battle sent while the page reloaded). */
export async function findBattlesOf(challenger: number, fromBlock?: number) {
  const logs = await getGameLogs("BattleFought", [null, challenger], fromBlock);
  return logs.map((l) => ({ battleId: n(l.args.battleId), txHash: l.txHash, blockNumber: l.blockNumber }));
}

/** Transaction of a battle (for the Etherscan link). */
export async function findBattleTx(battleId: number, fromBlock?: number): Promise<{ txHash: string; blockNumber: number } | null> {
  const l = (await getGameLogs("BattleFought", [battleId], fromBlock))[0];
  return l ? { txHash: l.txHash, blockNumber: l.blockNumber } : null;
}

/**
 * The evolution code handle a battle carried (publicly decryptable from that battle on): `Evolved` for an in-life
 * evolution, `EndOfLifeGuesses` for a first game's battle 6.
 */
export async function findEvolved(battleId: number, fromBlock?: number) {
  const l = (await getGameLogs("Evolved", [null, battleId], fromBlock))[0] ?? (await getGameLogs("EndOfLifeGuesses", [null, battleId], fromBlock))[0];
  if (!l) return null;
  return {
    id: n(l.args.id),
    endOfLife: l.name === "EndOfLifeGuesses",
    guessElement: n(l.args.guessElement),
    guessAffinity: n(l.args.guessAffinity),
    evolution: String(l.args.evolution) as Hex,
  };
}

/** Publication events of these creatures and battles (`publish`), latest first. */
export async function findPublished(creatureIds: number[], battleIds: number[], fromBlock?: number) {
  const [cs, bs] = await Promise.all([
    creatureIds.length ? getGameLogs("CreaturePublished", [creatureIds], fromBlock) : Promise.resolve([]),
    battleIds.length ? getGameLogs("BattlePublished", [battleIds], fromBlock) : Promise.resolve([]),
  ]);
  return { creatures: cs, battles: bs };
}

export async function findRetired(id: number) {
  const l = (await getGameLogs("Retired", [id]))[0];
  return l ? { reason: END_REASON[n(l.args.reason)] ?? "none", scoreX2: n(l.args.scoreX2), txHash: l.txHash, blockNumber: l.blockNumber } : null;
}

export async function findSettledTx(battleId: number, fromBlock?: number) {
  const l = (await getGameLogs("BattleSettled", [battleId], fromBlock))[0];
  return l ? { txHash: l.txHash, blockNumber: l.blockNumber, wins: n(l.args.wins), hearts: n(l.args.hearts) } : null;
}
