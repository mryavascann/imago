// Probe contract helpers (reads over the public RPC).
import { Interface, ZeroAddress, ZeroHash, type Log, type TransactionReceipt } from "ethers";
import artifact from "../abi/Probe.json";
import { PROBE_ADDRESS } from "../config";
import { sleep } from "../lib/time";
import { withRead } from "./rpc";

export const probeInterface = new Interface(artifact.abi);

export type Hex = `0x${string}`;

export type ProbeRound = {
  player: Hex;
  hit: Hex;
  mine: Hex;
  sealed: Hex;
  settled: boolean;
  hitClear: boolean;
};

export async function readRound(id: bigint, blockTag?: number): Promise<ProbeRound> {
  const data = probeInterface.encodeFunctionData("getRound", [id]);
  const raw = await withRead((p) => p.call({ to: PROBE_ADDRESS, data, blockTag }));
  const r = probeInterface.decodeFunctionResult("getRound", raw);
  return {
    player: r[0] as Hex,
    hit: r[1] as Hex,
    mine: r[2] as Hex,
    sealed: r[3] as Hex,
    settled: Boolean(r[4]),
    hitClear: Boolean(r[5]),
  };
}

/**
 * Reads a round at (or after) `atBlock` until `ready(round)` holds. Load-balanced public RPCs sometimes answer from a
 * node one block behind the receipt: we pin the block and re-read (a lagging node errors or returns an empty round).
 */
export async function readRoundWhen(
  id: bigint,
  atBlock: number,
  ready: (r: ProbeRound) => boolean,
  { tries = 30, intervalMs = 1_000 } = {},
): Promise<{ round: ProbeRound; reads: number }> {
  let lastErr: unknown;
  for (let reads = 1; reads <= tries; reads++) {
    try {
      const round = await readRound(id, atBlock);
      if (ready(round)) return { round, reads };
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Round ${id} not visible on the RPC after ${tries} reads${lastErr ? ` (${(lastErr as Error).message})` : ""}`);
}

export const roundExists = (r: ProbeRound) => r.player !== ZeroAddress && r.hit !== ZeroHash;

export type PlayedEvent = { id: bigint; player: Hex; inputAllowedToContract: boolean; txHash: string; blockNumber: number };

export function playedFromReceipt(receipt: TransactionReceipt): PlayedEvent | null {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== PROBE_ADDRESS.toLowerCase()) continue;
    const parsed = safeParse(log);
    if (parsed?.name === "Played")
      return {
        id: parsed.args[0] as bigint,
        player: parsed.args[1] as Hex,
        inputAllowedToContract: Boolean(parsed.args[2]),
        txHash: receipt.hash,
        blockNumber: receipt.blockNumber,
      };
  }
  return null;
}

function safeParse(log: Pick<Log, "topics" | "data">) {
  try {
    return probeInterface.parseLog({ topics: [...log.topics], data: log.data });
  } catch {
    return null;
  }
}

/** Played events of `player` since `fromBlock` (used to recover a transaction sent while the page was reloading). */
export async function findPlayed(player: Hex, fromBlock: number): Promise<PlayedEvent[]> {
  const ev = probeInterface.getEvent("Played")!;
  const topics = probeInterface.encodeFilterTopics(ev, [null, player]);
  const logs = await withRead((p) => p.getLogs({ address: PROBE_ADDRESS, topics, fromBlock, toBlock: "latest" }));
  return logs.flatMap((log) => {
    const parsed = safeParse(log);
    return parsed
      ? [{ id: parsed.args[0] as bigint, player: parsed.args[1] as Hex, inputAllowedToContract: Boolean(parsed.args[2]), txHash: log.transactionHash, blockNumber: log.blockNumber }]
      : [];
  });
}

/** Settled event for round `id` since `fromBlock`, if any. */
export async function findSettled(id: bigint, fromBlock: number): Promise<{ txHash: string; blockNumber: number } | null> {
  const ev = probeInterface.getEvent("Settled")!;
  const topics = probeInterface.encodeFilterTopics(ev, [id]);
  const logs = await withRead((p) => p.getLogs({ address: PROBE_ADDRESS, topics, fromBlock, toBlock: "latest" }));
  const log = logs[0];
  return log ? { txHash: log.transactionHash, blockNumber: log.blockNumber } : null;
}

/** Decodes a revert reason from Probe's custom errors when possible. */
export function decodeProbeError(err: unknown): string | null {
  const e = err as { data?: string; info?: { error?: { data?: string } }; error?: { data?: string } };
  const data = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
  if (typeof data !== "string") return null;
  try {
    const parsed = probeInterface.parseError(data);
    return parsed ? `${parsed.name}(${parsed.args.map(String).join(", ")})` : null;
  } catch {
    return null;
  }
}
