// Small shared pieces of the game screens. Styling lives in styles.css (game section) via class names only.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { FAUCET_URL } from "../../config";
import { creatureEntry, type CreatureRef, type Look } from "../../art/manifest";
import { DEPLOYMENT_ERROR } from "../../game/deployment";
import { explainError, type Explained } from "../../game/errors";
import { MAX_HEARTS } from "../../game/model/career";
import type { BarLevel } from "@imago/rules";
import { useElapsed } from "../../game/hooks";
import { useStore } from "../../lib/store";
import { connectedWallet, switchToSepolia, walletStore, isSepolia } from "../../wallet/wallet";
import { Still, Sprite, useManifest } from "../Sprite";

const isExplained = (e: unknown): e is Explained => !!e && typeof e === "object" && "actions" in e && "message" in e;

/** An error with the next step(s) the player can take. */
export function ErrorBox({ error, onRetry, onRematch, retryLabel = "Try again" }: { error: unknown; onRetry?: () => void; onRematch?: () => void; retryLabel?: string }) {
  const ex = isExplained(error) ? error : explainError(error);
  return (
    <div className="notice error game-error" role="alert">
      <p>{ex.message}</p>
      <div className="row">
        {ex.actions.includes("retry") && onRetry && <button onClick={onRetry}>{retryLabel}</button>}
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
export function Waiting({ text, since }: { text: string; since?: number }) {
  const secs = useElapsed(since);
  return (
    <p className="waiting" aria-live="polite">
      <span className="pulse" aria-hidden="true" /> {text}
      {since !== undefined && secs > 0 && <span className="muted"> · {secs} s</span>}
    </p>
  );
}

export function Hearts({ hearts, max = MAX_HEARTS }: { hearts: number; max?: number }) {
  return (
    <span className="hearts" aria-label={`${hearts} of ${max} hearts`} title={`${hearts} of ${max} hearts`}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={i < hearts ? "heart full" : "heart empty"}>
          {i < hearts ? "♥" : "♡"}
        </span>
      ))}
    </span>
  );
}

const BAR_TEXT: Record<BarLevel, string> = {
  aboveHalf: "above half",
  halfToQuarter: "half to a quarter",
  belowQuarter: "below a quarter",
  fainted: "fainted",
};
const BAR_FILL: Record<BarLevel, number> = { aboveHalf: 100, halfToQuarter: 50, belowQuarter: 25, fainted: 0 };

/** Own HP bar: four states only (the exact HP is never shown). */
export function HpBar({ level }: { level: BarLevel }) {
  return (
    <div className={`hpbar ${level}`} role="meter" aria-label={`HP ${BAR_TEXT[level]}`} aria-valuenow={BAR_FILL[level]} aria-valuemin={0} aria-valuemax={100}>
      <div className="hpbar-fill" style={{ width: `${BAR_FILL[level]}%` }} />
      <span className="hpbar-text">HP {BAR_TEXT[level]}</span>
    </div>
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

export function BackToNest() {
  return (
    <p>
      <Link to="/">← Back to the Nest</Link>
    </p>
  );
}
