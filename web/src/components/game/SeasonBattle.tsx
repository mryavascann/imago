// The ranked season on the pre-battle screen of a career that counts for the player's ticket: the warning of the
// season's last ten minutes, and the lock of the Battle action while an ended season's ticket waits to be counted
// (a battle then would be late play: it could only lower the ticket). Nothing at all without a season vault.
import { useEffect, useRef, type ReactNode } from "react";
import { SEASON } from "../../game/season/config";
import { countLock, countsInOpenSeason, lastCallText, lockText } from "../../game/season/model";
import { useOwnCount } from "../../game/season/useOwnCount";
import { StatusBar } from "../StatusBar";
import { ErrorBox, Waiting, useWalletReady } from "./bits";

export type SeasonBattle = {
  /** "Season ends in 4 min: battles after that do not count", in the season's last ten minutes. */
  warning: string | null;
  /** While locked: the sentence (with the count's progress) and the button in place of the Battle action. */
  lock: { text: ReactNode; button: ReactNode } | null;
};

/**
 * `onUnlocked` runs when the lock lifts after a count: counting may have settled the career's last battle, so the
 * screen reads the creature again (its next battle must not carry that settlement a second time).
 */
export function useSeasonBattle(creatureId: number, isOwner: boolean, onUnlocked?: () => void): SeasonBattle {
  const { wallet, ready } = useWalletReady();
  const own = useOwnCount(SEASON, isOwner ? wallet : null, ready);
  const warning = own.open && countsInOpenSeason(creatureId, own.open) ? lastCallText(own.open.end - own.now) : null;
  const waiting = own.toCount.find((s) => countLock(creatureId, { ended: true, ticket: s.ticket, creatures: s.creatures }));
  const wasLocked = useRef(false);
  const unlocked = useRef(onUnlocked);
  unlocked.current = onUnlocked;
  useEffect(() => {
    if (wasLocked.current && !waiting) unlocked.current?.();
    wasLocked.current = !!waiting;
  }, [waiting]);
  if (!waiting) return { warning, lock: null };
  const retry = () => void own.count(waiting.season);
  return {
    warning: null,
    lock: {
      text: (
        <>
          <p className="sg-blocker">{lockText(waiting.season)}.</p>
          {own.line && <Waiting text={own.line.text} since={own.line.since} />}
          {own.tx.status && <StatusBar title={`Season ${waiting.season}`} status={own.tx.status} first="awaiting-signature" withDecrypt={false} />}
          {!!own.tx.error && !own.busy && <ErrorBox error={own.tx.error} onRetry={retry} />}
          {!!own.error && !own.tx.error && !own.busy && <ErrorBox error={own.error} onRetry={retry} />}
        </>
      ),
      button: (
        <button className="primary big sg-seal" disabled={!ready || own.busy} onClick={retry}>
          {own.busy ? "Counting…" : "Count it now"}
        </button>
      ),
    },
  };
}
