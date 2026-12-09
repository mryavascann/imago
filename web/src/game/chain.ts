// Chain reads of the game contract over the public RPC (never the wallet): views, block-pinned reads and events.
import { Interface, type Log, type Result } from "ethers";
import artifact from "../abi/ImagoGame.json";
import { withRead } from "../chain/rpc";
import { sleep } from "../lib/time";
import { DEPLOYMENT, GAME } from "./deployment";
import { END_REASON, EVO_CLASS, STATUS, type Battle, type Creature, type CreatureHandles, type Hex, type PoolCounts } from "./types";

export const gameInterface = new Interface(artifact.abi);

type BlockTag = number | "latest";

async function call(fn: string, args: unknown[], blockTag: BlockTag = "latest"): Promise<Result> {
  const data = gameInterface.encodeFunctionData(fn, args);
  const raw = await withRead((p) => p.call({ to: GAME, data, blockTag }));
  return gameInterface.decodeFunctionResult(fn, raw);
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
    winner: String(b.winner) as Hex,
    shared: hexes(b.shared),
    own: hexes(b.own),
    setup: hexes(b.setup),
    dice: hexes(b.dice),
  };
}

export async function readCreatureHandles(id: number): Promise<CreatureHandles> {
  const r = await call("getCreatureHandles", [id]);
  const nature = r[0] as Result;
  const record = r[2] as Result;
  return {
    element: String(nature.element) as Hex,
    affinity: String(nature.affinity) as Hex,
    recordValid: String(record.valid) as Hex,
    seedSetup: hexes(r[3]),
  };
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

function parse(log: Log): ParsedLog | null {
  try {
    const p = gameInterface.parseLog({ topics: [...log.topics], data: log.data });
    return p ? { name: p.name, args: p.args, txHash: log.transactionHash, blockNumber: log.blockNumber, logIndex: log.index } : null;
  } catch {
    return null;
  }
}

/** getLogs over [fromBlock, latest] in windows (public RPCs cap the range); shrinks the window when refused. */
export async function getGameLogs(event: string, args: unknown[], fromBlock = DEPLOYMENT.deployBlock): Promise<ParsedLog[]> {
  const ev = gameInterface.getEvent(event);
  if (!ev) throw new Error(`Unknown event ${event}`);
  const topics = gameInterface.encodeFilterTopics(ev, args);
  const head = await withRead((p) => p.getBlockNumber());
  const out: ParsedLog[] = [];
  let step = 50_000;
  let hiccups = 0;
  for (let from = Math.max(fromBlock, DEPLOYMENT.deployBlock); ; ) {
    // the last window ends at "latest": a load-balanced RPC may answer from a node a block behind `head`
    const last = from + step - 1 >= head;
    const to: number | "latest" = last ? "latest" : from + step - 1;
    try {
      const logs = await withRead((p) => p.getLogs({ address: GAME, topics, fromBlock: from, toBlock: to }));
      for (const l of logs) {
        const parsed = parse(l);
        if (parsed) out.push(parsed);
      }
      if (last) break;
      from = (to as number) + 1;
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
}

/** Ids of the creatures hatched by `owner` (seeds included), oldest first. */
export async function findOwnedCreatures(owner: Hex): Promise<number[]> {
  const logs = await getGameLogs("Hatched", [null, owner]);
  return logs.map((l) => n(l.args.id));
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

/** Evolution handles published with a battle (all three are publicly decryptable from that battle on). */
export async function findEvolved(battleId: number, fromBlock?: number) {
  const logs = await getGameLogs("Evolved", [null, battleId], fromBlock);
  const l = logs[0];
  if (!l) return null;
  return {
    id: n(l.args.id),
    guessElement: n(l.args.guessElement),
    guessAffinity: n(l.args.guessAffinity),
    radiant: String(l.args.radiant) as Hex,
    elementRight: String(l.args.elementRight) as Hex,
    element: String(l.args.element) as Hex,
  };
}

export async function findRetired(id: number) {
  const l = (await getGameLogs("Retired", [id]))[0];
  return l ? { reason: END_REASON[n(l.args.reason)] ?? "none", scoreX2: n(l.args.scoreX2), txHash: l.txHash, blockNumber: l.blockNumber } : null;
}

export async function findSettledTx(battleId: number, fromBlock?: number) {
  const l = (await getGameLogs("BattleSettled", [battleId], fromBlock))[0];
  return l ? { txHash: l.txHash, blockNumber: l.blockNumber, wins: n(l.args.wins), hearts: n(l.args.hearts) } : null;
}
