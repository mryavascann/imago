// Reads that follow one of our own transactions. Load-balanced public RPCs sometimes answer from a node one block
// behind the receipt: the new creature "does not exist", the battle is "not settled", the card is "not published".
// So for a while after each own receipt every read is pinned to (at least) the receipt's block and repeated while the
// node has not seen that block yet; and a "no such creature / battle" answer for an id we have just created is
// repeated ("Waiting for the chain to catch up…") instead of being shown as an error.
//
// Pure apart from the clock and sleep passed in (tested in fresh.test.ts); chain.ts wires it to the RPC.

/** How long after an own receipt reads stay pinned to its block. */
export const PIN_MS = 90_000;
/** How long an id we created counts as "just created" (a not-found answer for it is retried). */
export const CREATED_MS = 5 * 60_000;

export type BlockTag = number | "latest";
export type IdKind = "creature" | "battle";

export type Freshness = {
  floor: number;
  floorAt: number;
  created: Map<string, number>;
};

export const createFreshness = (): Freshness => ({ floor: 0, floorAt: 0, created: new Map() });

/** Records the block of one of our own confirmed transactions. */
export function noteReceipt(f: Freshness, block: number, now: number): void {
  if (!Number.isFinite(block) || block <= 0) return;
  if (block >= f.floor) {
    f.floor = block;
    f.floorAt = now;
  }
}

/** Records an id our own transaction just created (hatch -> creature, battle -> battle). */
export function noteCreated(f: Freshness, kind: IdKind, id: number, now: number): void {
  f.created.set(`${kind}:${id}`, now);
}

/** The block reads are pinned to right now, or null (no recent own transaction). */
export function pinFor(f: Freshness, now: number): number | null {
  return f.floor > 0 && now - f.floorAt < PIN_MS ? f.floor : null;
}

export function justCreated(f: Freshness, kind: IdKind, id: number, now: number): boolean {
  const at = f.created.get(`${kind}:${id}`);
  return at !== undefined && now - at < CREATED_MS;
}

export type FreshOptions = {
  /** Block to pin to (null: read at latest). */
  pin: number | null;
  /** The error is a contract revert (the node answered; it is not lagging). */
  isRevert: (err: unknown) => boolean;
  /** The revert says the id does not exist (UnknownCreature / UnknownBattle) and that id was just created by us. */
  isFreshNotFound: (err: unknown) => boolean;
  /** Called with true while waiting for the node to catch up, false when done. */
  onLag?: (lagging: boolean) => void;
  tries?: number;
  intervalMs?: number;
  sleep: (ms: number) => Promise<void>;
};

/**
 * Runs `read` pinned to `pin` (or at latest). A lagging node (an error that is not a revert, e.g. "header not found"
 * for a pinned block) and a not-found for a just-created id are retried; other reverts are real answers. The last
 * attempt reads at latest (a pinned block may be pruned on some nodes).
 */
export async function readFresh<T>(read: (tag: BlockTag) => Promise<T>, o: FreshOptions): Promise<T> {
  const tries = o.tries ?? 30;
  const interval = o.intervalMs ?? 1_000;
  let lagging = false;
  const lag = (on: boolean) => {
    if (on !== lagging) {
      lagging = on;
      o.onLag?.(on);
    }
  };
  try {
    for (let i = 0; i < tries; i++) {
      try {
        return await read(o.pin ?? "latest");
      } catch (err) {
        const revert = o.isRevert(err);
        if (revert && !o.isFreshNotFound(err)) throw err;
        if (!revert && o.pin === null) throw err;
        lag(true);
        await o.sleep(interval);
      }
    }
    return await read("latest");
  } finally {
    lag(false);
  }
}
