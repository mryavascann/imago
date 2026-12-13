// "Decrypt my nature": a real decryption attempt with the owner's permit. Nobody may decrypt a hidden nature, not
// even its owner, so the expected answer is the relayer's real "not entitled" error. That refusal is the game.
import { useState } from "react";
import { tryDecryptNature, type NatureAttempt } from "../../game/decrypt";
import { describeError } from "../../lib/time";
import { useWalletReady } from "./bits";
import { DrawnIcon } from "./drawn";

/** The refusal explained, in one sentence (NotEntitledNotice, and the first game's nature step). */
export function NotEntitledLine() {
  return (
    <p>
      <strong>Not entitled.</strong> This is the real permission error: nobody can decrypt this creature's nature, not even you. Read it from the signs of your
      battles, then evolve it with your best guess.
    </p>
  );
}

/** The answer to "Decrypt my nature": the relayer's real refusal, explained. */
export function NotEntitledNotice({ message }: { message?: string }) {
  return (
    <div className="nature-result ok">
      <NotEntitledLine />
      {message && <small className="muted">Relayer answer: {message}</small>}
    </div>
  );
}

/**
 * `onAsk` and `onAnswer` only tell a surrounding step what happened, and `showAnswer={false}` leaves the answer to it
 * (the first game's nature step, Tutorial.tsx, shows it shorter); the attempt itself is the same everywhere.
 */
export function NatureButton({
  creatureId,
  owner,
  onAsk,
  onAnswer,
  showAnswer = true,
}: {
  creatureId: number;
  owner: string;
  onAsk?: () => void;
  onAnswer?: (attempt: NatureAttempt) => void;
  showAnswer?: boolean;
}) {
  const { wallet, ready } = useWalletReady();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<NatureAttempt | null>(null);
  const isOwner = !!wallet && wallet.account.toLowerCase() === owner.toLowerCase();
  if (!isOwner) return null;
  return (
    <div className="nature">
      <button
        className="nature-btn game-btn"
        disabled={!ready || busy}
        onClick={async () => {
          setBusy(true);
          setResult(null);
          onAsk?.();
          let r: NatureAttempt;
          try {
            r = await tryDecryptNature(wallet!, creatureId);
          } catch (err) {
            r = { outcome: "error", message: describeError(err) };
          }
          setResult(r);
          setBusy(false);
          onAnswer?.(r);
        }}
      >
        <DrawnIcon name="icon-lock-closed" />
        <span>{busy ? "Asking the relayer…" : "Decrypt my nature"}</span>
      </button>
      {showAnswer && result?.outcome === "not-entitled" && <NotEntitledNotice message={result.message} />}
      {showAnswer && result?.outcome === "error" && (
        <div className="nature-result">
          <p className="error-text">The attempt did not reach the relayer's answer: {result.message}</p>
        </div>
      )}
      {showAnswer && result?.outcome === "decrypted" && <p className="error-text">Unexpected: the nature decrypted ({result.values?.join(", ")}). Please report this.</p>}
    </div>
  );
}
