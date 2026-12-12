// Small shared pieces of the game screens. Styling lives in styles.css (game section) via class names only.
import { useEffect, type ReactNode } from "react";
import { FAUCET_URL } from "../../config";
import { copyNote } from "../../chain/logSnapshot";
import { creatureEntry, type CreatureRef, type Look } from "../../art/manifest";
import { DEPLOYMENT_ERROR } from "../../game/deployment";
import { chainCatchingUp } from "../../game/chain";
import { describeError } from "../../lib/time";
import { explainError, type Explained } from "../../game/errors";
import { GameNav } from "./GameNav";
import { useElapsed } from "../../game/hooks";
import { useStore } from "../../lib/store";
import { playError } from "../../sound";
import { connectedWallet, switchToSepolia, walletStore, isSepolia } from "../../wallet/wallet";
import { Still, Sprite, useManifest } from "../Sprite";

const isExplained = (e: unknown): e is Explained => !!e && typeof e === "object" && "actions" in e && "message" in e;

/** An error with the next step(s) the player can take. */
export function ErrorBox({ error, onRetry, onRematch, retryLabel = "Try again" }: { error: unknown; onRetry?: () => void; onRematch?: () => void; retryLabel?: string }) {
  const ex = isExplained(error) ? error : explainError(error);
  // an error that appears sounds once (several boxes at once still make one sound: playError is throttled)
  useEffect(() => playError(), [ex.message]);
  const detail = ex.final ? null : isExplained(error) ? error.code ?? null : describeError(error);
  return (
    <div className="notice error game-error" role="alert">
      <p>{ex.message}</p>
      {detail && detail !== ex.message && (
        <details className="error-detail">
          <summary>Technical detail</summary>
          <code className="mono">{detail}</code>
        </details>
      )}
      <div className="row">
        {onRetry && !ex.final && (ex.actions.includes("retry") || !ex.actions.includes("rematch")) && <button onClick={onRetry}>{retryLabel}</button>}
        {ex.actions.includes("rematch") && onRematch && <button onClick={onRematch}>Pick a new rival</button>}
        {ex.actions.includes("switch-network") && <button onClick={() => void switchToSepolia()}>Switch to Sepolia</button>}
        {ex.actions.includes("get-eth") && (
          <a href={FAUCET_URL} target="_blank" rel="noreferrer">
            Get test ETH
          </a>
        )}
        {ex.actions.includes("reload") && <button onClick={() => window.location.reload()}>Reload</button>}
        {ex.actions.includes("connect") && <span className="muted">Use “Connect wallet” at the top right.</span>}
      </div>
    </div>
  );
}

/** Wraps a game screen: shows a clear message instead when the contract address is not known. */
export function DeploymentGate({ children }: { children: ReactNode }) {
  if (!DEPLOYMENT_ERROR) return <>{children}</>;
  return (
    <section className="page">
      <h1>Imago</h1>
      <div className="notice error" role="alert">
        <p>
          <strong>The game contract is not available in this build.</strong> {DEPLOYMENT_ERROR}
        </p>
        <p className="muted">Deploy the game, then rebuild (or restart the dev server) so deployments/sepolia.json is picked up.</p>
      </div>
    </section>
  );
}

/** A named wait: what is happening and for how long. Never a bare spinner. */
export function Waiting({ text, since, reading = false }: { text: string; since?: number; /** A chain read: says so when the RPC node is behind our own last transaction. */ reading?: boolean }) {
  const secs = useElapsed(since);
  const catchingUp = useStore(chainCatchingUp);
  return (
    <p className="waiting" aria-live="polite">
      <span className="pulse" aria-hidden="true" />
      <span className="waiting-text">
        {reading && catchingUp ? "Waiting for the chain to catch up with your last transaction…" : text}
        {since !== undefined && secs > 0 && <span className="muted"> · {secs}{"\u00a0"}s</span>}
      </span>
    </p>
  );
}

/** Display name of a creature drawing (from the manifest). */
export function useArtName(ref: CreatureRef): string {
  const { manifest } = useManifest();
  if (!manifest) return ref.kind === "hatchling" ? "Hunchling" : "…";
  try {
    return creatureEntry(manifest, ref).displayName;
  } catch {
    return "Unknown";
  }
}

export function CreatureStill({ refx, look, size = 140, mirror }: { refx: CreatureRef; look: Look; size?: number; mirror?: boolean }) {
  return <Still creature={refx} look={look} size={size} mirror={mirror} className="creature-art" />;
}

export { Sprite };

/** Shown on wallet-only actions when no wallet (or the wrong network) is connected. */
export function useWalletReady() {
  const ws = useStore(walletStore);
  const w = connectedWallet(ws);
  return { wallet: w, ready: !!w && isSepolia(ws), wrongNetwork: !!w && !isSepolia(ws), ws };
}

export function WalletHint({ action }: { action: string }) {
  const { wallet, wrongNetwork } = useWalletReady();
  if (!wallet) return <p className="notice">Connect a wallet (top right) to {action}.</p>;
  if (wrongNetwork)
    return (
      <p className="notice">
        Your wallet is not on Sepolia. <button onClick={() => void switchToSepolia()}>Switch to Sepolia</button>
      </p>
    );
  return null;
}

/** Game navigation without a next step (error and loading screens). */
export function BackToNest() {
  return <GameNav />;
}

/** The screen's events came (in part) from the site's saved copy, not from the history nodes (chain/logSnapshot.ts). */
export function CopyNote({ toBlock }: { toBlock: number }) {
  return (
    <p className="notice" data-testid="log-copy-note">
      {copyNote(toBlock)}
    </p>
  );
}
