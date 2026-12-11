// The wallet's creatures as a React value, shared by the scenes: the last list read stays on screen (no blank
// flash when going from the village to the Nest and back) while a fresh read runs.
import { useAsync, type Async } from "./hooks";
import { loadMine, type Row } from "./myCreatures";
import { readFirstGameOpen } from "./chain";
import { battleFlow } from "./battleFlow";

const last = new Map<string, Row[]>();
const lastFirst = new Map<string, boolean>();

/** Forget the last list (after a battle, a hatch or a retirement): the next screen waits for a fresh read. */
export function invalidateMine() {
  last.clear();
  lastFirst.clear();
}
// a new battle of this browser makes the remembered list stale
let seenBattle = battleFlow.get().record?.battleId;
battleFlow.subscribe(() => {
  const id = battleFlow.get().record?.battleId;
  if (id !== seenBattle) {
    seenBattle = id;
    invalidateMine();
  }
});

export function useMine(account: string | undefined): Async<Row[]> {
  const a = useAsync(async () => {
    if (!account) return [] as Row[];
    const rows = await loadMine(account);
    last.set(account.toLowerCase(), rows);
    return rows;
  }, [account]);
  return { ...a, data: a.data ?? (account ? last.get(account.toLowerCase()) : undefined) };
}

/** Whether the wallet can still start its first game (true without a wallet: a newcomer is shown the first game). */
export function useFirstGameOpen(account: string | undefined): Async<boolean> & { known: boolean } {
  const a = useAsync(async () => {
    if (!account) return { account, open: true };
    const open = await readFirstGameOpen(account as `0x${string}`);
    lastFirst.set(account.toLowerCase(), open);
    return { account, open };
  }, [account]);
  // the answer of THIS account only (useAsync keeps the previous account's answer while a new read runs or fails)
  const fresh = a.data && a.data.account === account ? a.data.open : undefined;
  const cached = account ? lastFirst.get(account.toLowerCase()) : true;
  const data = fresh ?? cached;
  return { ...a, data, known: data !== undefined };
}
