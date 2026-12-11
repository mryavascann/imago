// "Decrypt my nature": a real decryption attempt with the owner's permit. Nobody may decrypt a hidden nature, not
// even its owner, so the expected answer is the relayer's real "not entitled" error. That refusal is the game.
import { useState } from "react";
import { tryDecryptNature, type NatureAttempt } from "../../game/decrypt";
import { describeError } from "../../lib/time";
import { useWalletReady } from "./bits";
import { DrawnIcon } from "./drawn";

/** The answer to "Decrypt my nature": the relayer's real refusal, explained. */
export function NotEntitledNotice({ message }: { message?: string }) {
  return (
    <div className="nature-result ok">
      <p>
        <strong>Not entitled.</strong> This is the real permission error: nobody can decrypt this creature's nature, not even you. Read it from the signs of
        your battles, then evolve it with your best guess.
      </p>
      {message && <small className="muted">Relayer answer: {message}</small>}
    </div>
  );
}

export function NatureButton({ creatureId, owner }: { creatureId: number; owner: string }) {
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
          try {
            setResult(await tryDecryptNature(wallet!, creatureId));
          } catch (err) {
            setResult({ outcome: "error", message: describeError(err) });
          } finally {
            setBusy(false);
          }
        }}
      >
        <DrawnIcon name="icon-lock-closed" />
        <span>{busy ? "Asking the relayer…" : "Decrypt my nature"}</span>
      </button>
      {result?.outcome === "not-entitled" && <NotEntitledNotice message={result.message} />}
      {result?.outcome === "error" && (
        <div className="nature-result">
          <p className="error-text">The attempt did not reach the relayer's answer: {result.message}</p>
        </div>
      )}
      {result?.outcome === "decrypted" && <p className="error-text">Unexpected: the nature decrypted ({result.values?.join(", ")}). Please report this.</p>}
    </div>
  );
}
