// Sealing ahead: while the player looks at a complete setup, the browser already encrypts it, so "Seal and battle"
// usually finds its encrypted inputs ready instead of spending 5-8 s on them after the click. Only the ciphertexts and
// their input proof are made (the same request the battle sends anyway); nothing is sent to the game, and the result
// is used only for exactly the same account, creature and values. One encryption runs at a time; the newest wanted
// setup waits for it and older ones are dropped.

export const presealKey = (account: string, creatureId: number, values: readonly number[]) => `${account.toLowerCase()}|${creatureId}|${values.join(",")}`;

export function createPresealer<T>() {
  let done: { key: string; promise: Promise<T> } | null = null;
  let running: { key: string; promise: Promise<T> } | null = null;
  let queued: { key: string; run: () => Promise<T> } | null = null;

  const start = (key: string, run: () => Promise<T>) => {
    const promise = run();
    const entry = { key, promise };
    running = entry;
    promise.then(
      () => {
        if (running === entry) {
          running = null;
          done = entry;
        }
        next();
      },
      () => {
        if (running === entry) running = null;
        next();
      },
    );
  };
  const next = () => {
    if (running || !queued) return;
    const q = queued;
    queued = null;
    start(q.key, q.run);
  };

  return {
    /** Encrypt this setup ahead (after the one running now, if any). */
    want(key: string, run: () => Promise<T>) {
      if (done?.key === key || running?.key === key) return;
      if (running) queued = { key, run };
      else start(key, run);
    },
    /** The encrypted inputs of exactly this setup (ready or still running), once; null when there are none. */
    take(key: string): Promise<T> | null {
      const hit = done?.key === key ? done : running?.key === key ? running : null;
      if (!hit) return null;
      if (done === hit) done = null;
      else running = null;
      if (queued?.key === key) queued = null;
      return hit.promise;
    },
    clear() {
      done = running = null;
      queued = null;
    },
  };
}
